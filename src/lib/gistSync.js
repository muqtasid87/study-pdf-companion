import { buildSyncData, importSyncData } from './syncFile';

// Automatic cross-device sync through a secret GitHub gist. The token is
// deliberately kept in localStorage (per device) and never included in the
// synced payload or the manual export file.
const TOKEN_KEY = 'spc-gist-token';
const GIST_ID_KEY = 'spc-gist-id';
const LAST_SYNC_KEY = 'spc-last-sync';
const GIST_FILE = 'study-pdf-companion-sync.json';
const GIST_DESC = 'Study PDF Companion sync data (auto-generated)';
const API = 'https://api.github.com';

let lastError = null;
let syncing = false;

export function isSyncEnabled() {
  return !!localStorage.getItem(TOKEN_KEY);
}

export function getSyncStatus() {
  const last = Number(localStorage.getItem(LAST_SYNC_KEY)) || null;
  return { enabled: isSyncEnabled(), lastSync: last, lastError };
}

export function disableSync() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(GIST_ID_KEY);
  localStorage.removeItem(LAST_SYNC_KEY);
  lastError = null;
}

function headers(token) {
  return {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  };
}

async function api(token, path, opts = {}) {
  let res;
  try {
    res = await fetch(`${API}${path}`, {
      ...opts,
      headers: { ...headers(token), ...(opts.headers ?? {}) },
    });
  } catch {
    throw new Error('Network error reaching GitHub — are you online?');
  }
  if (res.status === 401 || res.status === 403) {
    throw new Error('GitHub rejected the token — check it has the "gist" scope and has not expired.');
  }
  return res;
}

async function findOrCreateGist(token) {
  const cachedId = localStorage.getItem(GIST_ID_KEY);
  if (cachedId) {
    const res = await api(token, `/gists/${cachedId}`);
    if (res.ok) return res.json();
    localStorage.removeItem(GIST_ID_KEY);
  }
  const listRes = await api(token, '/gists?per_page=100');
  if (listRes.ok) {
    const gists = await listRes.json();
    const found = gists.find((g) => g.files?.[GIST_FILE]);
    if (found) {
      localStorage.setItem(GIST_ID_KEY, found.id);
      const res = await api(token, `/gists/${found.id}`);
      if (res.ok) return res.json();
    }
  }
  const initial = await buildSyncData();
  const createRes = await api(token, '/gists', {
    method: 'POST',
    body: JSON.stringify({
      description: GIST_DESC,
      public: false,
      files: { [GIST_FILE]: { content: JSON.stringify(initial) } },
    }),
  });
  if (!createRes.ok) throw new Error(`Couldn't create the sync gist (HTTP ${createRes.status}).`);
  const gist = await createRes.json();
  localStorage.setItem(GIST_ID_KEY, gist.id);
  return gist;
}

async function readGistData(token, gist) {
  const file = gist.files?.[GIST_FILE];
  if (!file) return null;
  let content = file.content;
  if (file.truncated && file.raw_url) {
    content = await (await fetch(file.raw_url)).text();
  }
  try {
    return JSON.parse(content);
  } catch {
    return null;
  }
}

// Validates the token by touching the gist, then stores it and runs a full sync.
export async function connectSync(token) {
  await findOrCreateGist(token);
  localStorage.setItem(TOKEN_KEY, token);
  return syncNow();
}

// Pull remote state, merge into IndexedDB (LWW per document via
// importSyncData), then push the merged result back. skipHashes excludes
// the currently open document so its in-memory state stays authoritative.
export async function syncNow({ skipHashes = [] } = {}) {
  if (!isSyncEnabled() || syncing) return null;
  syncing = true;
  try {
    const token = localStorage.getItem(TOKEN_KEY);
    const gist = await findOrCreateGist(token);
    const remote = await readGistData(token, gist);
    let summary = { updated: 0, added: 0, kept: 0, settingsApplied: false };
    if (remote) summary = await importSyncData(remote, { skipHashes });
    const merged = await buildSyncData();
    const core = (d) => JSON.stringify({ docs: d?.documents ?? [], settings: d?.settings ?? null });
    if (!remote || core(remote) !== core(merged)) {
      const patchRes = await api(token, `/gists/${gist.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ files: { [GIST_FILE]: { content: JSON.stringify(merged) } } }),
      });
      if (!patchRes.ok) throw new Error(`Sync upload failed (HTTP ${patchRes.status}).`);
    }
    localStorage.setItem(LAST_SYNC_KEY, String(Date.now()));
    lastError = null;
    return summary;
  } catch (err) {
    lastError = err.message;
    throw err;
  } finally {
    syncing = false;
  }
}
