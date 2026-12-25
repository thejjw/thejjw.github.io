// Store structured clones so attachments remain Blobs, not base64 in localStorage.
const sessions = new Map();
const activeKey = 'lfm3.active';
let db;

function transact(operation, mode = 'readonly') {
  return new Promise((resolve, reject) => {
    const tx = db.transaction('chats', mode);
    const request = operation(tx.objectStore('chats'));
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = () => reject(tx.error);
  });
}

function warn() {
  const note = document.getElementById('storage');
  note.classList.add('error');
  note.textContent = 'Local storage unavailable or full. Export unsaved chats before closing this tab.';
  document.getElementById('requirements').textContent = note.textContent;
}

// Restore the selected thread without starting inference or reading the model cache.
export async function restore() {
  try {
    db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('lfm3-chat', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('chats', { keyPath: 'id' });
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    for (const chat of await transact(store => store.getAll())) sessions.set(chat.id, chat);
    const id = localStorage.getItem(activeKey);
    if (id === '') return createChat();
    return sessions.get(id) || latest();
  } catch {
    warn();
    return latest();
  }
}

// Empty threads are ephemeral until a draft or completed turn exists.
export function createChat(turns = []) {
  return { id: crypto.randomUUID(), updated: Date.now(), turns, draft: '', attachment: null };
}

// List saved chats newest first without changing their order on selection.
export function chats() {
  return Array.from(sessions.values()).sort((a, b) => b.updated - a.updated);
}

function latest() {
  return chats()[0] || createChat();
}

// Persist only the changed conversation. Failed writes leave it exportable in this tab.
export async function save(chat) {
  chat.updated = Date.now();
  sessions.set(chat.id, chat);
  if (db) {
    try { await transact(store => store.put(chat), 'readwrite'); }
    catch { warn(); }
  }
}

// Remember navigation separately so switching doesn't reorder the sidebar.
export function select(chat) {
  try { localStorage.setItem(activeKey, sessions.has(chat.id) ? chat.id : ''); }
  catch { warn(); }
}

// Do not remove a saved thread from the UI if deletion fails on disk.
export async function remove(chat) {
  if (db) await transact(store => store.delete(chat.id), 'readwrite');
  sessions.delete(chat.id);
  return latest();
}
