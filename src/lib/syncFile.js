import * as db from './db';

// Manual cross-device sync: export all study state (per-doc deletions,
// strokes, names, positions + global settings) as one small JSON file,
// and merge it back in on another device. PDFs themselves are not
// included — documents are keyed by content hash, so state re-attaches
// when the same file is opened on the other device.
export const SYNC_VERSION = 1;

export async function buildSyncData() {
  const docs = await db.listDocuments();
  const documents = [];
  for (const meta of docs) {
    const state = await db.loadDocState(meta.hash);
    documents.push({
      meta: { ...meta, fileCached: false },
      deleted: state.deleted,
      strokesByPage: state.strokesByPage,
    });
  }
  return {
    app: 'study-pdf-companion',
    version: SYNC_VERSION,
    exportedAt: Date.now(),
    settings: (await db.getSettings()) ?? null,
    documents,
  };
}

// Merge policy: per document, last-writer-wins by lastOpened; settings by
// updatedAt. Local cached-file flags are preserved (bytes never sync).
// skipHashes: documents to leave untouched (e.g. the one currently open).
export async function importSyncData(data, { skipHashes = [] } = {}) {
  if (!data || data.app !== 'study-pdf-companion') {
    throw new Error('Not a Study PDF Companion sync file.');
  }
  if (data.version !== SYNC_VERSION) {
    throw new Error(`Unsupported sync file version (${data.version}).`);
  }
  if (!Array.isArray(data.documents)) {
    throw new Error('Malformed sync file.');
  }
  const skip = new Set(skipHashes);
  let updated = 0;
  let added = 0;
  let kept = 0;
  for (const doc of data.documents) {
    const hash = doc?.meta?.hash;
    if (!hash || typeof doc.meta.pageCount !== 'number') continue;
    if (skip.has(hash)) {
      kept++;
      continue;
    }
    const local = await db.getDocument(hash);
    if (local && (local.lastOpened ?? 0) >= (doc.meta.lastOpened ?? 0)) {
      kept++;
      continue;
    }
    await db.putDocument({ ...doc.meta, fileCached: local?.fileCached ?? false });
    await db.saveDocState(hash, doc.deleted ?? [], doc.strokesByPage ?? {});
    if (local) updated++;
    else added++;
  }
  let settingsApplied = false;
  if (data.settings) {
    const local = await db.getSettings();
    if (!local || (data.settings.updatedAt ?? 0) > (local.updatedAt ?? 0)) {
      await db.saveSettings(data.settings);
      settingsApplied = true;
    }
  }
  return { updated, added, kept, settingsApplied };
}
