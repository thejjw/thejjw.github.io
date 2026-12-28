// Store structured clones so attachments remain Blobs, not base64 in localStorage.
const sessions = new Map();
const activeKey = 'lfm3.active';
let db;

function readChats() {
  return new Promise((resolve, reject) => {
    const tx = db.transaction('chats');
    const request = tx.objectStore('chats').getAll();
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = () => reject(tx.error);
  });
}

function warn(error) {
  const note = document.getElementById('storage');
  note.classList.add('error');
  note.textContent =
    error?.constructor === Error
      ? error.message
      : 'Local storage unavailable or full. Export unsaved chats before closing this tab.';
  document.getElementById('requirements').textContent = note.textContent;
}

// Restore the selected thread without starting inference or reading the model cache.
export async function restore() {
  try {
    db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('lfm3-chat', 1);
      request.onupgradeneeded = () =>
        request.result.createObjectStore('chats', { keyPath: 'id' });
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    for (const chat of await readChats()) {
      chat.revision ??= chat.updated;
      sessions.set(chat.id, chat);
    }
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
  return {
    id: crypto.randomUUID(),
    updated: Date.now(),
    turns,
    draft: '',
    attachment: null,
  };
}

// List saved chats newest first without changing their order on selection.
export function chats() {
  return Array.from(sessions.values()).sort((a, b) => b.updated - a.updated);
}

function latest() {
  return chats()[0] || createChat();
}

// Compare and write in one transaction so another tab cannot slip in a save.
function writeChat(chat, deleting = false) {
  return new Promise((resolve, reject) => {
    const revision = deleting ? undefined : crypto.randomUUID();
    const tx = db.transaction('chats', 'readwrite');
    const store = tx.objectStore('chats');
    const read = store.get(chat.id);
    read.onsuccess = () => {
      const saved = read.result;
      if ((saved?.revision ?? saved?.updated) !== chat.revision) {
        tx.abort();
        return;
      }
      if (deleting) store.delete(chat.id);
      else store.put({ ...chat, revision });
    };
    tx.oncomplete = () => {
      chat.revision = revision;
      resolve();
    };
    tx.onabort = () =>
      reject(
        tx.error ||
          new Error(
            'Chat changed in another tab. Export your changes before reloading.',
          ),
      );
  });
}

// Persist only the changed conversation. Failed writes leave it exportable in this tab.
export async function save(chat) {
  chat.updated = Date.now();
  sessions.set(chat.id, chat);
  if (db) {
    try {
      await writeChat(chat);
    } catch (error) {
      warn(error);
    }
  }
}

// Remember navigation separately so switching doesn't reorder the sidebar.
export function select(chat) {
  try {
    localStorage.setItem(activeKey, sessions.has(chat.id) ? chat.id : '');
  } catch {
    warn();
  }
}

// Do not remove a saved thread from the UI if deletion fails on disk.
export async function remove(chat) {
  if (db) await writeChat(chat, true);
  sessions.delete(chat.id);
  return latest();
}
