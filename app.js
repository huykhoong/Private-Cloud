const API_URL = "api.php";
const PAGE_SIZE = 30;
const MAGIC = "private-cloud-v1";
const encoder = new TextEncoder();
const decoder = new TextDecoder();

let cryptoKey = null;
let salt = null;
let cursor = null;
let hasMore = true;
let unlockedItems = [];

const $ = (id) => document.getElementById(id);
const unlockView = $("unlockView");
const appView = $("appView");
const unlockForm = $("unlockForm");
const passphraseInput = $("passphrase");
const unlockHint = $("unlockHint");
const timeline = $("timeline");
const composeForm = $("composeForm");
const noteInput = $("noteInput");
const fileInput = $("fileInput");
const loadMoreBtn = $("loadMoreBtn");
const searchInput = $("searchInput");
const statusText = $("statusText");

function b64(bytes) {
  let bin = "";
  bytes.forEach((byte) => {
    bin += String.fromCharCode(byte);
  });
  return btoa(bin);
}

function unb64(text) {
  const bin = atob(text);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

function randomBytes(length) {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return bytes;
}

async function api(action, payload = {}) {
  const res = await fetch(`${API_URL}?action=${encodeURIComponent(action)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.ok) {
    throw new Error(data?.error || "Could not reach the server.");
  }
  return data;
}

async function deriveKey(passphrase, saltBytes) {
  const baseKey = await crypto.subtle.importKey(
    "raw",
    encoder.encode(passphrase),
    "PBKDF2",
    false,
    ["deriveKey"]
  );
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: saltBytes, iterations: 310000, hash: "SHA-256" },
    baseKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

async function encryptObject(value) {
  const iv = randomBytes(12);
  const plain = encoder.encode(JSON.stringify(value));
  const cipher = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, cryptoKey, plain);
  return { iv: b64(iv), data: b64(new Uint8Array(cipher)) };
}

async function decryptObject(payload) {
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: unb64(payload.iv) },
    cryptoKey,
    unb64(payload.data)
  );
  return JSON.parse(decoder.decode(plain));
}

async function initializeVault(passphrase, info) {
  salt = info.salt ? unb64(info.salt) : randomBytes(16);
  cryptoKey = await deriveKey(passphrase, salt);

  if (!info.initialized) {
    const check = await encryptObject({ magic: MAGIC, createdAt: new Date().toISOString() });
    await api("init", { salt: b64(salt), check });
    return;
  }

  const check = await decryptObject(info.check);
  if (check.magic !== MAGIC) {
    throw new Error("Wrong key.");
  }
}

function linkify(text) {
  const escaped = text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
  return escaped.replace(/https?:\/\/[^\s<]+/g, (url) => {
    const safe = url.replaceAll('"', "%22");
    return `<a href="${safe}" target="_blank" rel="noopener noreferrer">${url}</a>`;
  });
}

function extractLinks(text) {
  return [...text.matchAll(/https?:\/\/[^\s<>"')]+/g)].map((match) => match[0]);
}

function prettyHost(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

async function buildLinkPreviews(note) {
  const uniqueLinks = [...new Set(extractLinks(note))].slice(0, 4);
  const previews = [];

  for (const url of uniqueLinks) {
    try {
      const data = await api("metadata", { url });
      previews.push({
        url,
        title: data.title || prettyHost(url),
        description: data.description || "",
        favicon: data.favicon || "",
        site: data.site || prettyHost(url),
      });
    } catch {
      previews.push({ url, title: prettyHost(url), description: "", favicon: "", site: prettyHost(url) });
    }
  }

  return previews;
}

function ensureFileUrl(file) {
  if (!file.previewUrl) {
    file.previewUrl = URL.createObjectURL(new Blob([unb64(file.content)], { type: file.type }));
  }
  return file.previewUrl;
}

function renderLinkPreview(preview) {
  const card = document.createElement("a");
  card.className = "link-preview";
  card.href = preview.url;
  card.target = "_blank";
  card.rel = "noopener noreferrer";

  const favicon = document.createElement("div");
  favicon.className = "favicon";
  if (preview.favicon) {
    const img = document.createElement("img");
    img.src = preview.favicon;
    img.alt = "";
    favicon.append(img);
  } else {
    favicon.textContent = prettyHost(preview.url).slice(0, 1).toUpperCase();
  }

  const text = document.createElement("div");
  text.className = "link-preview-text";
  const title = document.createElement("strong");
  title.textContent = preview.title || prettyHost(preview.url);
  const site = document.createElement("span");
  site.textContent = preview.site || prettyHost(preview.url);
  text.append(title, site);
  if (preview.description) {
    const description = document.createElement("p");
    description.textContent = preview.description;
    text.append(description);
  }

  card.append(favicon, text);
  return card;
}

function renderAttachment(file) {
  const row = document.createElement("div");
  row.className = "attachment";

  if ((file.type || "").startsWith("image/")) {
    const img = document.createElement("img");
    img.className = "media-thumb";
    img.src = ensureFileUrl(file);
    img.alt = file.name;
    row.append(img);
  } else if ((file.type || "").startsWith("video/")) {
    const video = document.createElement("video");
    video.className = "media-thumb";
    video.src = ensureFileUrl(file);
    video.controls = true;
    video.preload = "metadata";
    row.append(video);
  } else {
    const icon = document.createElement("div");
    icon.className = "file-icon";
    icon.textContent = file.name.split(".").pop()?.slice(0, 3).toUpperCase() || "FILE";
    row.append(icon);
  }

  const info = document.createElement("div");
  info.className = "attachment-info";
  const name = document.createElement("strong");
  name.textContent = file.name;
  const size = document.createElement("span");
  size.textContent = `${Math.ceil(file.size / 1024)} KB`;
  info.append(name, size);

  const button = document.createElement("button");
  button.type = "button";
  button.textContent = "Download";
  button.addEventListener("click", () => downloadFile(file));

  row.append(info, button);
  return row;
}

function renderItems() {
  const query = searchInput.value.trim().toLowerCase();
  const visible = query
    ? unlockedItems.filter((item) => {
        const haystack = [
          item.note,
          ...(item.files || []).map((file) => file.name),
          ...(item.links || []).map((link) => `${link.title} ${link.url} ${link.site}`),
        ]
          .join(" ")
          .toLowerCase();
        return haystack.includes(query);
      })
    : unlockedItems;

  timeline.innerHTML = "";

  if (!visible.length) {
    const empty = document.createElement("div");
    empty.className = "empty";
    empty.textContent = query ? "No matching content found." : "Your timeline is empty.";
    timeline.append(empty);
    return;
  }

  const template = $("itemTemplate");
  visible.forEach((item) => {
    const node = template.content.firstElementChild.cloneNode(true);
    node.querySelector(".item-meta").textContent = new Intl.DateTimeFormat("en-US", {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(item.createdAt));
    node.querySelector(".item-body").innerHTML = item.note ? linkify(item.note) : "<em>Attachment</em>";

    const linkArea = document.createElement("div");
    linkArea.className = "link-previews";
    (item.links || []).forEach((preview) => {
      linkArea.append(renderLinkPreview(preview));
    });
    if (linkArea.children.length) {
      node.insertBefore(linkArea, node.querySelector(".attachments"));
    }

    const attachments = node.querySelector(".attachments");
    (item.files || []).forEach((file) => {
      attachments.append(renderAttachment(file));
    });

    timeline.append(node);
  });
}

async function loadItems(reset = false) {
  if (reset) {
    cursor = null;
    hasMore = true;
    unlockedItems = [];
  }
  if (!hasMore) return;

  loadMoreBtn.disabled = true;
  loadMoreBtn.textContent = "Loading...";
  const data = await api("list", { before: cursor, limit: PAGE_SIZE });

  for (const row of data.items) {
    try {
      const plain = await decryptObject(row.payload);
      unlockedItems.push({ serverId: row.id, ...plain });
    } catch {
      unlockedItems.push({
        serverId: row.id,
        createdAt: row.created_at,
        note: "[Could not decrypt this item]",
        files: [],
      });
    }
  }

  cursor = data.nextBefore;
  hasMore = data.hasMore;
  loadMoreBtn.disabled = !hasMore;
  loadMoreBtn.textContent = hasMore ? "Load more" : "All loaded";
  statusText.textContent = `${unlockedItems.length} item${unlockedItems.length === 1 ? "" : "s"} unlocked`;
  renderItems();
}

async function fileToEncryptedRecord(file) {
  const buffer = await file.arrayBuffer();
  return {
    name: file.name,
    type: file.type || "application/octet-stream",
    size: file.size,
    content: b64(new Uint8Array(buffer)),
  };
}

function downloadFile(file) {
  const url = URL.createObjectURL(new Blob([unb64(file.content)], { type: file.type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = file.name;
  link.click();
  URL.revokeObjectURL(url);
}

unlockForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  unlockHint.textContent = "Opening vault...";
  try {
    const info = await api("status");
    await initializeVault(passphraseInput.value, info);
    passphraseInput.value = "";
    unlockView.classList.add("hidden");
    appView.classList.remove("hidden");
    await loadItems(true);
  } catch (error) {
    cryptoKey = null;
    unlockHint.textContent = error.message.includes("decrypt") ? "Wrong key, or the vault check data is damaged." : error.message;
  }
});

composeForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const note = noteInput.value.trim();
  const files = [...fileInput.files];
  if (!note && !files.length) return;

  const button = composeForm.querySelector("button[type='submit']");
  button.disabled = true;
  button.textContent = "Saving...";

  try {
    const createdAt = new Date().toISOString();
    const encryptedFiles = [];
    for (const file of files) {
      encryptedFiles.push(await fileToEncryptedRecord(file));
    }
    const links = await buildLinkPreviews(note);
    const payload = await encryptObject({ createdAt, note, files: encryptedFiles, links });
    await api("create", { payload });
    noteInput.value = "";
    fileInput.value = "";
    await loadItems(true);
  } finally {
    button.disabled = false;
    button.textContent = "Save";
  }
});

loadMoreBtn.addEventListener("click", () => loadItems(false));
searchInput.addEventListener("input", renderItems);

$("lockBtn").addEventListener("click", () => {
  cryptoKey = null;
  salt = null;
  unlockedItems = [];
  appView.classList.add("hidden");
  unlockView.classList.remove("hidden");
  unlockHint.textContent = "Locked. Enter your key to open the vault again.";
});

$("exportBtn").addEventListener("click", async () => {
  const data = await api("export");
  const blob = new Blob([JSON.stringify(data.export, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `private-cloud-backup-${new Date().toISOString().slice(0, 10)}.json`;
  link.click();
  URL.revokeObjectURL(url);
});
