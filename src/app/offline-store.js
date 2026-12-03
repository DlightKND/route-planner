// Offline IndexedDB persistence layer for snapshots and ordered write queue.
// Extracted from src/app.js so storage mechanics stay isolated and testable.

export const SNAP_DB = 'dlight-snap';
export const SNAP_STORE = 'kv';
export const Q_STORE = 'queue';

let snapDbP = null;

export function isNetErr(e) {
  const m = String((e && e.message) || e || '').toLowerCase();
  return !m || m.includes('fetch') || m.includes('network') || m.includes('offline')
    || m.includes('timeout') || m.includes('соедин');
}

export function snapDb() {
  if (snapDbP) return snapDbP;
  snapDbP = new Promise((res, rej) => {
    let rq;
    try {
      rq = indexedDB.open(SNAP_DB, 2);
    } catch (e) {
      rej(e);
      return;
    }
    rq.onupgradeneeded = () => {
      const db = rq.result;
      if (!db.objectStoreNames.contains(SNAP_STORE)) {
        try { db.createObjectStore(SNAP_STORE); } catch (e) { console.warn('snap store upgrade:', e); }
      }
      if (!db.objectStoreNames.contains(Q_STORE)) {
        try { db.createObjectStore(Q_STORE, { keyPath: 'id', autoIncrement: true }); } catch (e) { console.warn('queue store upgrade:', e); }
      }
    };
    rq.onsuccess = () => res(rq.result);
    rq.onerror = () => rej(rq.error || new Error('indexeddb'));
  }).catch(e => {
    snapDbP = null;
    throw e;
  });
  return snapDbP;
}

export async function snapSet(key, val, at) {
  try {
    const db = await snapDb();
    await new Promise((res, rej) => {
      const t = db.transaction(SNAP_STORE, 'readwrite');
      t.objectStore(SNAP_STORE).put({ at: at || Date.now(), val }, key);
      t.oncomplete = res;
      t.onerror = () => rej(t.error);
    });
  } catch (e) {
    // Private browsing or quota limits: snapshot cache is non-critical.
    console.warn('snapSet skipped:', e?.message || e);
  }
}

export async function snapGet(key) {
  try {
    const db = await snapDb();
    return await new Promise((res, rej) => {
      const t = db.transaction(SNAP_STORE, 'readonly');
      const rq = t.objectStore(SNAP_STORE).get(key);
      rq.onsuccess = () => res(rq.result || null);
      rq.onerror = () => rej(rq.error);
    });
  } catch (e) {
    console.warn('snapGet failed:', e?.message || e);
    return null;
  }
}

export async function qAllStrict() {
  const db = await snapDb();
  return await new Promise((res, rej) => {
    const t = db.transaction(Q_STORE, 'readonly');
    const rq = t.objectStore(Q_STORE).getAll();
    rq.onsuccess = () => res(rq.result || []);
    rq.onerror = () => rej(rq.error);
  });
}

export async function qAll() {
  try {
    return await qAllStrict();
  } catch (e) {
    console.warn('qAll failed:', e?.message || e);
    return [];
  }
}

export async function qDrop(id) {
  const db = await snapDb();
  await new Promise((res, rej) => {
    const t = db.transaction(Q_STORE, 'readwrite');
    t.objectStore(Q_STORE).delete(id);
    t.oncomplete = res;
    t.onerror = () => rej(t.error);
  });
}

export async function qAddEntry(kind, payload) {
  const db = await snapDb();
  await new Promise((res, rej) => {
    const t = db.transaction(Q_STORE, 'readwrite');
    t.objectStore(Q_STORE).add({ kind, payload, at: Date.now() });
    t.oncomplete = res;
    t.onerror = () => rej(t.error);
  });
}

export async function qReplaceJobEntries(jobId, payload, replaceParts) {
  const db = await snapDb();
  return await new Promise((res, rej) => {
    const t = db.transaction(Q_STORE, 'readwrite');
    const store = t.objectStore(Q_STORE);
    const removed = [];
    const rq = store.getAll();
    rq.onsuccess = () => {
      for (const it of rq.result || []) {
        if (it.payload?.jobId !== jobId) continue;
        if (it.kind === 'job' || (replaceParts && it.kind === 'part')) {
          store.delete(it.id);
          removed.push(it.id);
        }
      }
      store.add({ kind: 'job', payload, at: Date.now() });
    };
    rq.onerror = () => rej(rq.error);
    t.oncomplete = () => res(removed);
    t.onerror = () => rej(t.error || new Error('Не удалось сохранить очередь'));
    t.onabort = () => rej(t.error || new Error('Не удалось сохранить очередь'));
  });
}

export async function qMarkBlocked(id, message) {
  const db = await snapDb();
  let exists = false;
  await new Promise((res, rej) => {
    const t = db.transaction(Q_STORE, 'readwrite');
    const store = t.objectStore(Q_STORE);
    store.get(id).onsuccess = e => {
      if (!e.target.result) return;
      exists = true;
      store.put({ ...e.target.result, blocked_error: message, blocked_at: Date.now() });
    };
    t.oncomplete = res;
    t.onerror = () => rej(t.error);
  });
  return exists;
}

export async function qClearBlocked(id) {
  const db = await snapDb();
  await new Promise((res, rej) => {
    const t = db.transaction(Q_STORE, 'readwrite');
    const store = t.objectStore(Q_STORE);
    const rq = store.get(id);
    rq.onsuccess = () => {
      if (rq.result) {
        delete rq.result.blocked_error;
        delete rq.result.blocked_at;
        store.put(rq.result);
      }
    };
    t.oncomplete = res;
    t.onerror = () => rej(t.error);
  });
}
