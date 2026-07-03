import { openDB } from 'idb';

let dbp = null;

function db() {
  if (!dbp) {
    dbp = openDB('study-pdf-companion', 1, {
      upgrade(d) {
        d.createObjectStore('documents', { keyPath: 'hash' });
        const pageStates = d.createObjectStore('pageStates', { keyPath: ['docHash', 'pageIndex'] });
        pageStates.createIndex('byDoc', 'docHash');
        const strokes = d.createObjectStore('strokes', { keyPath: 'id' });
        strokes.createIndex('byDoc', 'docHash');
        d.createObjectStore('settings');
        d.createObjectStore('files');
      },
    });
  }
  return dbp;
}

export async function getDocument(hash) {
  return (await db()).get('documents', hash);
}

export async function putDocument(meta) {
  return (await db()).put('documents', meta);
}

export async function listDocuments() {
  const all = await (await db()).getAll('documents');
  return all.sort((a, b) => (b.lastOpened ?? 0) - (a.lastOpened ?? 0));
}

export async function deleteDocument(hash) {
  const d = await db();
  const tx = d.transaction(['documents', 'pageStates', 'strokes', 'files'], 'readwrite');
  tx.objectStore('documents').delete(hash);
  tx.objectStore('files').delete(hash);
  for (const store of ['pageStates', 'strokes']) {
    const idx = tx.objectStore(store).index('byDoc');
    let cur = await idx.openCursor(IDBKeyRange.only(hash));
    while (cur) {
      cur.delete();
      cur = await cur.continue();
    }
  }
  await tx.done;
}

export async function loadDocState(hash) {
  const d = await db();
  const pageStates = await d.getAllFromIndex('pageStates', 'byDoc', hash);
  const strokeRows = await d.getAllFromIndex('strokes', 'byDoc', hash);
  const deleted = pageStates.filter((p) => p.deleted).map((p) => p.pageIndex);
  const strokesByPage = {};
  for (const row of strokeRows) {
    (strokesByPage[row.pageIndex] ??= []).push(row.stroke);
  }
  return { deleted, strokesByPage };
}

export async function saveDocState(hash, deletedIndices, strokesByPage) {
  const d = await db();
  const tx = d.transaction(['pageStates', 'strokes'], 'readwrite');
  for (const store of ['pageStates', 'strokes']) {
    const idx = tx.objectStore(store).index('byDoc');
    let cur = await idx.openCursor(IDBKeyRange.only(hash));
    while (cur) {
      cur.delete();
      cur = await cur.continue();
    }
  }
  const now = Date.now();
  for (const pageIndex of deletedIndices) {
    tx.objectStore('pageStates').put({ docHash: hash, pageIndex, deleted: true, deletedAt: now });
  }
  for (const [pageIndex, strokes] of Object.entries(strokesByPage)) {
    for (const stroke of strokes) {
      tx.objectStore('strokes').put({
        id: `${hash}:${stroke.id}`,
        docHash: hash,
        pageIndex: Number(pageIndex),
        stroke,
      });
    }
  }
  await tx.done;
}

export async function getSettings() {
  return (await db()).get('settings', 'global');
}

export async function saveSettings(settings) {
  return (await db()).put('settings', settings, 'global');
}

export async function getCachedFile(hash) {
  return (await db()).get('files', hash);
}

export async function cacheFile(hash, buffer) {
  return (await db()).put('files', buffer, hash);
}

export async function hasCachedFile(hash) {
  return (await (await db()).getKey('files', hash)) !== undefined;
}

export async function removeCachedFile(hash) {
  return (await db()).delete('files', hash);
}
