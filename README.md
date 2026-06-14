# Private Cloud Notes

Private Cloud Notes is a tiny encrypted timeline I built for my own notes, links, drafts, PDFs, spreadsheets, images, and other bits of personal context that do not really fit into a normal folder-based drive.

The idea is simple: open the page, type my key, and the timeline appears. It feels more like a private chat with myself than a file manager.

## Why I Made It

I wanted something that could run on a cheap shared PHP host without a database setup, a build step, or a heavy backend. I also did not want the server to know my real content.

So the app stores encrypted blobs on the host, while the browser does the encryption and decryption after I enter my key.

## Features

- Encrypted timeline for notes, links, drafts, and small files
- Client-side encryption using the Web Crypto API
- Password-style key input, with no reveal button
- Link previews with title, site name, and favicon when available
- Image and video previews after the item is decrypted
- Lazy loading for older timeline items
- Search across decrypted content in the browser
- JSON backup export
- Plain PHP backend, no framework required

## How It Works

On the first run, the browser creates a random salt and derives an AES key from the passphrase using PBKDF2-SHA256. It then encrypts a small check object and asks the PHP backend to store it.

After that, opening the app works like this:

1. I enter the same key in the browser.
2. The browser derives the encryption key again.
3. The app downloads the encrypted check object.
4. If it decrypts correctly, the timeline is unlocked.
5. Timeline items are downloaded as ciphertext and decrypted locally.

When I save a new item, the browser encrypts it before sending it to PHP. The server only stores ciphertext in JSON files under `data/`.

For links, the app asks the PHP backend to fetch page metadata first, so it can save a title, site name, and favicon with the encrypted item. The server can see the URL during that metadata request, but the note content and saved preview data are encrypted before being stored.

## Storage Model

Current version:

- Text, links, and small notes are stored directly inside an encrypted item JSON payload.
- Small files are stored inside the same encrypted payload.
- Images and videos get a local preview once the item is decrypted.

Planned large-file direction:

- Keep small text/link/note items directly in encrypted item JSON.
- Store files under around 8 MB either directly or as chunks.
- Store larger files as encrypted 2 MB chunks.
- Upload chunks one by one.
- Keep encrypted metadata and encrypted thumbnails in the timeline item.
- Rebuild downloads in the browser by fetching and decrypting chunks.

The current version is intentionally simple. Chunked encrypted files are the next logical step if this becomes more of a personal vault than a note timeline.

## Installation

1. Upload the files to a PHP 8+ shared host.
2. Make sure the `data` directory is writable by PHP.
3. Serve it over HTTPS.
4. Open `index.html`.
5. Enter a strong key on first use. That key becomes the only way to decrypt the vault.

If the host uses Apache, the included `.htaccess` files block direct access to stored JSON data.

## Security Notes

- The raw key is not sent to the server.
- The server stores encrypted payloads, not plaintext notes.
- If I forget the key, there is no recovery path.
- HTTPS is required in practice.
- If the server is compromised and the JavaScript is replaced with malicious code, the key could be stolen when typed. This is the main tradeoff of browser-based encryption.
- A normal login or hosting-level password can still be added as a second layer to reduce random access to the app, but it is not the main protection for the data.

## Limitations

- File attachments are currently best for small files.
- There is no edit/delete UI yet.
- Metadata fetching for links depends on the remote site allowing basic HTML requests.
- This is a personal project, not a polished cloud storage product.
