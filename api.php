<?php
declare(strict_types=1);

header('Content-Type: application/json; charset=utf-8');
header('X-Content-Type-Options: nosniff');

$baseDir = __DIR__ . DIRECTORY_SEPARATOR . 'data';
$itemsDir = $baseDir . DIRECTORY_SEPARATOR . 'items';
$metaFile = $baseDir . DIRECTORY_SEPARATOR . 'meta.json';

if (!is_dir($itemsDir)) {
    mkdir($itemsDir, 0750, true);
}

function respond(array $payload, int $status = 200): void
{
    http_response_code($status);
    echo json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    exit;
}

function fail(string $message, int $status = 400): void
{
    respond(['ok' => false, 'error' => $message], $status);
}

function read_json_body(): array
{
    $raw = file_get_contents('php://input') ?: '{}';
    $data = json_decode($raw, true);
    if (!is_array($data)) {
        fail('Invalid JSON.');
    }
    return $data;
}

function read_json_file(string $path): ?array
{
    if (!is_file($path)) {
        return null;
    }
    $data = json_decode((string) file_get_contents($path), true);
    return is_array($data) ? $data : null;
}

function write_json_file(string $path, array $data): void
{
    $json = json_encode($data, JSON_PRETTY_PRINT | JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    if ($json === false || file_put_contents($path, $json, LOCK_EX) === false) {
        fail('Could not write data on this host.', 500);
    }
}

function valid_crypto_payload(mixed $payload): bool
{
    return is_array($payload)
        && isset($payload['iv'], $payload['data'])
        && is_string($payload['iv'])
        && is_string($payload['data'])
        && strlen($payload['iv']) < 256
        && strlen($payload['data']) < 25_000_000;
}

function item_files(string $itemsDir): array
{
    $files = glob($itemsDir . DIRECTORY_SEPARATOR . '*.json') ?: [];
    rsort($files, SORT_STRING);
    return $files;
}

function absolute_url(string $base, string $maybeRelative): string
{
    if (preg_match('/^https?:\/\//i', $maybeRelative)) {
        return $maybeRelative;
    }
    $parts = parse_url($base);
    if (!isset($parts['scheme'], $parts['host'])) {
        return '';
    }
    $root = $parts['scheme'] . '://' . $parts['host'] . (isset($parts['port']) ? ':' . $parts['port'] : '');
    if (str_starts_with($maybeRelative, '//')) {
        return $parts['scheme'] . ':' . $maybeRelative;
    }
    if (str_starts_with($maybeRelative, '/')) {
        return $root . $maybeRelative;
    }
    $path = isset($parts['path']) ? preg_replace('/\/[^\/]*$/', '/', $parts['path']) : '/';
    return $root . $path . $maybeRelative;
}

function safe_public_url(string $url): bool
{
    $parts = parse_url($url);
    if (!isset($parts['scheme'], $parts['host']) || !in_array(strtolower($parts['scheme']), ['http', 'https'], true)) {
        return false;
    }
    $host = $parts['host'];
    if (in_array(strtolower($host), ['localhost', '127.0.0.1', '::1'], true)) {
        return false;
    }
    $records = dns_get_record($host, DNS_A + DNS_AAAA);
    foreach ($records ?: [] as $record) {
        $ip = $record['ip'] ?? $record['ipv6'] ?? null;
        if ($ip !== null && filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE) === false) {
            return false;
        }
    }
    return true;
}

function meta_content(string $html, string $name): string
{
    $pattern = '/<meta\s+[^>]*(?:property|name)=["\']' . preg_quote($name, '/') . '["\'][^>]*content=["\']([^"\']*)["\'][^>]*>/i';
    if (preg_match($pattern, $html, $match)) {
        return html_entity_decode(trim($match[1]), ENT_QUOTES | ENT_HTML5, 'UTF-8');
    }
    $pattern = '/<meta\s+[^>]*content=["\']([^"\']*)["\'][^>]*(?:property|name)=["\']' . preg_quote($name, '/') . '["\'][^>]*>/i';
    if (preg_match($pattern, $html, $match)) {
        return html_entity_decode(trim($match[1]), ENT_QUOTES | ENT_HTML5, 'UTF-8');
    }
    return '';
}

function link_href(string $html, array $rels): string
{
    foreach ($rels as $rel) {
        $pattern = '/<link\s+[^>]*rel=["\'][^"\']*' . preg_quote($rel, '/') . '[^"\']*["\'][^>]*href=["\']([^"\']*)["\'][^>]*>/i';
        if (preg_match($pattern, $html, $match)) {
            return html_entity_decode(trim($match[1]), ENT_QUOTES | ENT_HTML5, 'UTF-8');
        }
    }
    return '';
}

function fetch_metadata(string $url): array
{
    if (!safe_public_url($url)) {
        fail('Invalid or unsafe URL.');
    }
    $context = stream_context_create([
        'http' => [
            'method' => 'GET',
            'timeout' => 5,
            'header' => "User-Agent: PrivateCloudNotes/1.0\r\nAccept: text/html,*/*;q=0.8\r\n",
        ],
    ]);
    $html = @file_get_contents($url, false, $context, 0, 300000);
    if (!is_string($html) || $html === '') {
        fail('Could not read metadata from this URL.', 502);
    }
    $title = meta_content($html, 'og:title');
    if ($title === '' && preg_match('/<title[^>]*>(.*?)<\/title>/is', $html, $match)) {
        $title = html_entity_decode(trim(preg_replace('/\s+/', ' ', $match[1])), ENT_QUOTES | ENT_HTML5, 'UTF-8');
    }
    $description = meta_content($html, 'og:description') ?: meta_content($html, 'description');
    $favicon = meta_content($html, 'og:image') ?: link_href($html, ['icon', 'shortcut icon', 'apple-touch-icon']);
    if ($favicon !== '') {
        $favicon = absolute_url($url, $favicon);
    }
    $host = parse_url($url, PHP_URL_HOST) ?: $url;
    $limit = static function (string $text, int $length): string {
        return function_exists('mb_substr') ? mb_substr($text, 0, $length) : substr($text, 0, $length);
    };
    respond([
        'ok' => true,
        'title' => $limit($title ?: $host, 180),
        'description' => $limit($description, 260),
        'favicon' => $favicon,
        'site' => preg_replace('/^www\./', '', $host),
    ]);
}

$action = $_GET['action'] ?? '';

try {
    if ($action === 'status') {
        $meta = read_json_file($metaFile);
        respond([
            'ok' => true,
            'initialized' => $meta !== null,
            'salt' => $meta['salt'] ?? null,
            'check' => $meta['check'] ?? null,
        ]);
    }

    if ($action === 'init') {
        if (is_file($metaFile)) {
            fail('Vault has already been initialized.', 409);
        }
        $body = read_json_body();
        if (!isset($body['salt']) || !is_string($body['salt']) || !valid_crypto_payload($body['check'] ?? null)) {
            fail('Invalid initialization data.');
        }
        write_json_file($metaFile, [
            'version' => 1,
            'created_at' => gmdate('c'),
            'salt' => $body['salt'],
            'check' => $body['check'],
        ]);
        respond(['ok' => true]);
    }

    if ($action === 'create') {
        $meta = read_json_file($metaFile);
        if ($meta === null) {
            fail('Vault has not been initialized yet.', 409);
        }
        $body = read_json_body();
        if (!valid_crypto_payload($body['payload'] ?? null)) {
            fail('Invalid payload, or payload is too large.');
        }
        $id = gmdate('YmdHis') . '-' . bin2hex(random_bytes(5));
        write_json_file($itemsDir . DIRECTORY_SEPARATOR . $id . '.json', [
            'id' => $id,
            'created_at' => gmdate('c'),
            'payload' => $body['payload'],
        ]);
        respond(['ok' => true, 'id' => $id]);
    }

    if ($action === 'metadata') {
        $body = read_json_body();
        if (!isset($body['url']) || !is_string($body['url']) || strlen($body['url']) > 2000) {
            fail('Invalid URL.');
        }
        fetch_metadata($body['url']);
    }

    if ($action === 'list') {
        $body = read_json_body();
        $before = isset($body['before']) && is_string($body['before']) ? $body['before'] : null;
        $limit = isset($body['limit']) ? max(1, min(100, (int) $body['limit'])) : 30;
        $items = [];
        $skipping = $before !== null;

        foreach (item_files($itemsDir) as $file) {
            $id = basename($file, '.json');
            if ($skipping && strcmp($id, $before) >= 0) {
                continue;
            }
            $row = read_json_file($file);
            if ($row !== null) {
                $items[] = $row;
            }
            if (count($items) > $limit) {
                break;
            }
        }

        $hasMore = count($items) > $limit;
        if ($hasMore) {
            array_pop($items);
        }
        $last = end($items);
        respond([
            'ok' => true,
            'items' => $items,
            'hasMore' => $hasMore,
            'nextBefore' => $last['id'] ?? null,
        ]);
    }

    if ($action === 'export') {
        $meta = read_json_file($metaFile);
        $items = [];
        foreach (item_files($itemsDir) as $file) {
            $row = read_json_file($file);
            if ($row !== null) {
                $items[] = $row;
            }
        }
        respond([
            'ok' => true,
            'export' => [
                'app' => 'private-cloud',
                'version' => 1,
                'exported_at' => gmdate('c'),
                'meta' => $meta,
                'items' => $items,
            ],
        ]);
    }

    fail('Invalid action.', 404);
} catch (Throwable $error) {
    fail('Server error: ' . $error->getMessage(), 500);
}
