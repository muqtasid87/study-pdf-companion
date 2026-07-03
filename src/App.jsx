import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import * as db from './lib/db';
import { sha256Hex } from './lib/hash';
import { loadPdf, friendlyPdfError } from './lib/pdfEngine';
import { docReducer, makeInitialState, nextRemaining } from './state/docReducer';
import { copySlideForAI, buildSessionPrompt, openAiPopup } from './lib/ai';
import { exportStudiedPdf, downloadBlob } from './lib/exportPdf';
import { buildSyncData, importSyncData } from './lib/syncFile';
import { connectSync, disableSync, getSyncStatus, isSyncEnabled, syncNow } from './lib/gistSync';
import { clearThumbsFor } from './lib/thumbs';
import HomeScreen from './components/HomeScreen';
import Toolbar, { HIGHLIGHT_COLORS } from './components/Toolbar';
import Sidebar from './components/Sidebar';
import DeletedTray from './components/DeletedTray';
import Viewer from './components/Viewer';
import Toast from './components/Toast';
import { DocSetupModal, SettingsModal, CopyFallbackModal } from './components/Modals';

export const DEFAULT_TEMPLATE = `I'm studying for my master's. The lecture is "{lectureTitle}" from the course "{courseName}". I'll paste slides from it one at a time. For each slide, explain everything on it step by step as if I'm seeing the material for the first time. Ask me if I want to go deeper. Slides may be handwritten — read the handwriting.`;

const DEFAULT_SETTINGS = {
  promptTemplate: DEFAULT_TEMPLATE,
  includePrevSlideText: true,
  defaultColor: HIGHLIGHT_COLORS[0],
  cacheFiles: true,
};

const CACHE_MAX_BYTES = 120 * 1024 * 1024;

function guessNames(fileName) {
  const base = fileName.replace(/\.pdf$/i, '').replace(/_+/g, ' ').trim();
  const parts = base.split(/\s+-\s+/);
  if (parts.length >= 2) {
    return { courseName: parts[0], lectureTitle: parts.slice(1).join(' - ') };
  }
  return { courseName: '', lectureTitle: base };
}

export default function App() {
  const [settings, setSettings] = useState(DEFAULT_SETTINGS);
  const [docMeta, setDocMeta] = useState(null);
  const [pdf, setPdf] = useState(null);
  const [state, dispatch] = useReducer(docReducer, undefined, makeInitialState);
  const [tool, setTool] = useState('none');
  const [color, setColor] = useState(DEFAULT_SETTINGS.defaultColor);
  const [modal, setModal] = useState(null); // {type: 'setup'|'settings'|'fallback', ...}
  const [toast, setToast] = useState(null);
  const [sidebarOpen, setSidebarOpen] = useState(window.innerWidth > 900);
  const [trayOpen, setTrayOpen] = useState(false);
  const [homeDocs, setHomeDocs] = useState([]);
  const [cached, setCached] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const [syncStatus, setSyncStatus] = useState(getSyncStatus());

  const bytesRef = useRef(null);
  const dirtyRef = useRef(false);
  const toastTimerRef = useRef(null);
  const deletingRef = useRef(false);
  const prevDeletedCountRef = useRef(0);
  const docMetaRef = useRef(null);
  docMetaRef.current = docMeta;

  const remainingCount = state.pageCount - state.deleted.size;

  const showToast = useCallback((message, action = null) => {
    clearTimeout(toastTimerRef.current);
    setToast({ message, action });
    toastTimerRef.current = setTimeout(() => setToast(null), action ? 6000 : 3000);
  }, []);

  const refreshHomeDocs = useCallback(async () => {
    setHomeDocs(await db.listDocuments());
  }, []);

  const reloadSettings = useCallback(async () => {
    const saved = await db.getSettings();
    if (saved) {
      setSettings({ ...DEFAULT_SETTINGS, ...saved });
      if (saved.defaultColor) setColor(saved.defaultColor);
    }
  }, []);

  // Pull-merge-push against the sync gist. Quiet failures for background
  // runs; explicit user actions surface errors via toast.
  const runSync = useCallback(
    async ({ announceErrors = false } = {}) => {
      if (!isSyncEnabled()) return null;
      try {
        const open = docMetaRef.current;
        const res = await syncNow({ skipHashes: open ? [open.hash] : [] });
        if (res?.settingsApplied) await reloadSettings();
        if (!docMetaRef.current) await refreshHomeDocs();
        if (res && (res.updated || res.added)) {
          showToast(`Synced from your other device: ${res.updated} updated, ${res.added} added.`);
        }
        return res;
      } catch (err) {
        if (announceErrors) showToast(`Sync failed: ${err.message}`);
        return null;
      } finally {
        setSyncStatus(getSyncStatus());
      }
    },
    [refreshHomeDocs, reloadSettings, showToast]
  );
  const runSyncRef = useRef(runSync);
  runSyncRef.current = runSync;

  // Initial load: settings + recent docs, then a background sync pull.
  useEffect(() => {
    (async () => {
      await reloadSettings();
      await refreshHomeDocs();
      runSyncRef.current();
    })();
  }, [refreshHomeDocs, reloadSettings]);

  // Best-effort push when the tab is hidden/closed.
  useEffect(() => {
    const h = () => {
      if (isSyncEnabled()) runSyncRef.current();
    };
    window.addEventListener('pagehide', h);
    return () => window.removeEventListener('pagehide', h);
  }, []);

  // ---- Opening documents ------------------------------------------------

  const openBytes = useCallback(
    async (buffer, fileName, expectedHash = null) => {
      let pdfDoc;
      try {
        // pdf.js detaches the buffer it receives — pass a copy.
        pdfDoc = await loadPdf(buffer.slice(0));
      } catch (err) {
        showToast(friendlyPdfError(err));
        return;
      }
      const hash = await sha256Hex(buffer);
      if (expectedHash && expectedHash !== hash) {
        showToast('Heads up: this file differs from the one in your list — opened as its own document.');
      }
      bytesRef.current = buffer;
      clearThumbsFor(hash);

      const existing = await db.getDocument(hash);
      if (existing) {
        const meta = { ...existing, fileName, lastOpened: Date.now() };
        const saved = await db.loadDocState(hash);
        setDocMeta(meta);
        setCached(!!meta.fileCached && (await db.hasCachedFile(hash)));
        dispatch({
          type: 'INIT',
          pageCount: meta.pageCount,
          deleted: saved.deleted,
          strokesByPage: saved.strokesByPage,
          current: meta.lastViewedPage ?? 0,
        });
        prevDeletedCountRef.current = saved.deleted.length;
        await db.putDocument(meta);
      } else {
        const meta = {
          hash,
          fileName,
          ...guessNames(fileName),
          pageCount: pdfDoc.numPages,
          lastViewedPage: 0,
          deletedCount: 0,
          fileCached: false,
          lastOpened: Date.now(),
        };
        setDocMeta(meta);
        setCached(false);
        dispatch({ type: 'INIT', pageCount: meta.pageCount, deleted: [], strokesByPage: {} });
        prevDeletedCountRef.current = 0;
        await db.putDocument(meta);
        setModal({ type: 'setup' });
      }
      setPdf(pdfDoc);
      setTool('none');
      setTrayOpen(false);
    },
    [showToast]
  );

  const openFile = useCallback(
    async (file, expectedHash = null) => {
      const buffer = await file.arrayBuffer();
      await openBytes(buffer, file.name, expectedHash);
    },
    [openBytes]
  );

  const pendingHashRef = useRef(null);
  const repickRef = useRef(null);

  const openRecent = useCallback(
    async (docEntry) => {
      if (docEntry.fileCached) {
        const buffer = await db.getCachedFile(docEntry.hash);
        if (buffer) {
          await openBytes(buffer, docEntry.fileName);
          return;
        }
      }
      // Not cached (or evicted): ask for the file again and verify by hash.
      pendingHashRef.current = docEntry.hash;
      repickRef.current?.click();
    },
    [openBytes]
  );

  const goHome = useCallback(async () => {
    setPdf(null);
    setDocMeta(null);
    setModal(null);
    setTrayOpen(false);
    await refreshHomeDocs();
    runSyncRef.current();
  }, [refreshHomeDocs]);

  // ---- Persistence --------------------------------------------------------

  useEffect(() => {
    if (!docMeta || !pdf) return undefined;
    dirtyRef.current = true;
    const t = setTimeout(async () => {
      await db.saveDocState(docMeta.hash, [...state.deleted], state.strokesByPage);
      await db.putDocument({
        ...docMeta,
        lastViewedPage: state.current,
        deletedCount: state.deleted.size,
        lastOpened: Date.now(),
      });
      dirtyRef.current = false;
    }, 400);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.deleted, state.strokesByPage, state.current, docMeta, pdf]);

  useEffect(() => {
    const h = (e) => {
      if (docMeta && !cached && dirtyRef.current) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [docMeta, cached]);

  // Debounced sync push while studying (deletes/strokes settle for 5s).
  useEffect(() => {
    if (!docMeta || !isSyncEnabled()) return undefined;
    const t = setTimeout(() => runSyncRef.current(), 5000);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.deleted, state.strokesByPage]);

  // Auto-open the tray on the first delete of a session.
  useEffect(() => {
    if (prevDeletedCountRef.current === 0 && state.deleted.size > 0) {
      setTrayOpen(true);
    }
    prevDeletedCountRef.current = state.deleted.size;
  }, [state.deleted]);

  // ---- Actions ------------------------------------------------------------

  const deleteCurrent = useCallback(() => {
    if (!docMeta || remainingCount === 0 || deletingRef.current) return;
    if (remainingCount === 1) {
      if (!window.confirm('Delete the last remaining slide? That completes the lecture 🎉')) return;
    }
    deletingRef.current = true;
    setDeleting(true);
    setTimeout(() => {
      dispatch({ type: 'DELETE_PAGE' });
      setDeleting(false);
      deletingRef.current = false;
    }, 160);
  }, [docMeta, remainingCount]);

  const handleCopySlide = useCallback(async () => {
    if (!pdf || !docMeta) return;
    try {
      const res = await copySlideForAI({
        pdf,
        pageIndex: state.current,
        strokes: state.strokesByPage[state.current] ?? [],
        meta: docMeta,
        includePrev: settings.includePrevSlideText,
      });
      if (res.ok === 'both') {
        showToast('Slide copied — paste into your AI chat.');
      } else if (res.ok === 'image') {
        showToast('Slide image copied (text part failed).', {
          label: 'Copy text',
          run: () => navigator.clipboard.writeText(res.text).catch(() => {}),
        });
      } else {
        setModal({ type: 'fallback', text: res.text, imgBlob: res.imgBlob });
      }
    } catch (err) {
      showToast(`Copy failed: ${err.message}`);
    }
  }, [pdf, docMeta, state.current, state.strokesByPage, settings.includePrevSlideText, showToast]);

  const handleCopyPrompt = useCallback(async () => {
    if (!docMeta) return;
    const prompt = buildSessionPrompt(settings.promptTemplate, docMeta);
    try {
      await navigator.clipboard.writeText(prompt);
      showToast('Session prompt copied — paste it to start a new AI chat.');
    } catch {
      setModal({ type: 'fallback', text: prompt, imgBlob: null });
    }
  }, [docMeta, settings.promptTemplate, showToast]);

  const handleExport = useCallback(async () => {
    if (!pdf || !docMeta || !bytesRef.current) return;
    try {
      showToast('Building PDF…');
      const blob = await exportStudiedPdf({
        bytes: bytesRef.current,
        pdf,
        deleted: state.deleted,
        strokesByPage: state.strokesByPage,
      });
      downloadBlob(blob, `${docMeta.fileName.replace(/\.pdf$/i, '')}-studied.pdf`);
      showToast('Exported: remaining pages with highlights burned in.');
    } catch (err) {
      showToast(`Export failed: ${err.message}`);
    }
  }, [pdf, docMeta, state.deleted, state.strokesByPage, showToast]);

  const handleExportSync = useCallback(async () => {
    const data = await buildSyncData();
    const blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
    downloadBlob(blob, `study-companion-sync-${new Date().toISOString().slice(0, 10)}.json`);
    showToast('Progress file exported — import it on your other device.');
  }, [showToast]);

  const handleImportSync = useCallback(
    async (file) => {
      try {
        const res = await importSyncData(JSON.parse(await file.text()));
        if (res.settingsApplied) {
          const saved = await db.getSettings();
          setSettings({ ...DEFAULT_SETTINGS, ...saved });
          if (saved?.defaultColor) setColor(saved.defaultColor);
        }
        await refreshHomeDocs();
        const parts = [`${res.updated} lecture${res.updated === 1 ? '' : 's'} updated`, `${res.added} added`];
        if (res.kept) parts.push(`${res.kept} kept (newer on this device)`);
        showToast(`Imported: ${parts.join(', ')}.`);
      } catch (err) {
        showToast(`Import failed: ${err.message}`);
      }
    },
    [refreshHomeDocs, showToast]
  );

  const handleConnectSync = useCallback(
    async (token) => {
      const res = await connectSync(token); // throws with a readable message on bad tokens
      setSyncStatus(getSyncStatus());
      if (res?.settingsApplied) await reloadSettings();
      await refreshHomeDocs();
      const pulled = (res?.updated ?? 0) + (res?.added ?? 0);
      showToast(pulled ? `Sync connected — pulled ${pulled} lecture${pulled === 1 ? '' : 's'}.` : 'Sync connected.');
    },
    [refreshHomeDocs, reloadSettings, showToast]
  );

  const handleDisconnectSync = useCallback(() => {
    disableSync();
    setSyncStatus(getSyncStatus());
    showToast('Sync disconnected on this device. The gist on GitHub is untouched.');
  }, [showToast]);

  // ---- Keyboard shortcuts ---------------------------------------------------

  useEffect(() => {
    const onKey = (e) => {
      if (!pdf || modal) return;
      const t = e.target;
      if (
        t instanceof HTMLElement &&
        (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)
      ) {
        return;
      }
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        dispatch({ type: 'UNDO' });
      } else if ((mod && e.key.toLowerCase() === 'z' && e.shiftKey) || (mod && e.key.toLowerCase() === 'y')) {
        e.preventDefault();
        dispatch({ type: 'REDO' });
      } else if (e.key === 'ArrowRight' || e.key === ' ') {
        e.preventDefault();
        dispatch({ type: 'NAVIGATE', dir: +1 });
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        dispatch({ type: 'NAVIGATE', dir: -1 });
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        deleteCurrent();
      } else if (e.key.toLowerCase() === 'h' && !mod) {
        setTool((cur) => (cur === 'highlight' ? 'none' : 'highlight'));
      } else if (e.key.toLowerCase() === 'e' && !mod) {
        setTool((cur) => (cur === 'erase' ? 'none' : 'erase'));
      } else if (e.key.toLowerCase() === 'c' && !mod) {
        handleCopySlide();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pdf, modal, deleteCurrent, handleCopySlide]);

  // ---- Render ---------------------------------------------------------------

  const settingsModal = modal?.type === 'settings' && (
    <SettingsModal
      settings={settings}
      meta={docMeta}
      defaultTemplate={DEFAULT_TEMPLATE}
      onClose={() => setModal(null)}
      syncStatus={syncStatus}
      onConnectSync={handleConnectSync}
      onDisconnectSync={handleDisconnectSync}
      onSyncNow={() => runSync({ announceErrors: true })}
      onSave={async (nextSettings, docNames) => {
        const stamped = { ...nextSettings, updatedAt: Date.now() };
        setSettings(stamped);
        await db.saveSettings(stamped);
        if (docNames) {
          const meta = { ...docMeta, ...docNames };
          setDocMeta(meta);
          await db.putDocument(meta);
        }
        setModal(null);
      }}
    />
  );

  if (!pdf || !docMeta) {
    return (
      <>
        <HomeScreen
          docs={homeDocs}
          onOpenFile={openFile}
          onOpenRecent={openRecent}
          onExportSync={handleExportSync}
          onImportSync={handleImportSync}
          syncStatus={syncStatus}
          onSyncNow={() => runSync({ announceErrors: true })}
          onOpenSettings={() => setModal({ type: 'settings' })}
          onDeleteDoc={async (d) => {
            if (window.confirm(`Remove "${d.lectureTitle || d.fileName}" and its saved progress?`)) {
              await db.deleteDocument(d.hash);
              await refreshHomeDocs();
            }
          }}
        />
        <input
          ref={repickRef}
          type="file"
          accept="application/pdf,.pdf"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            const expected = pendingHashRef.current;
            pendingHashRef.current = null;
            if (f) openFile(f, expected);
            e.target.value = '';
          }}
        />
        {settingsModal}
        <Toast toast={toast} onAction={(t) => t.action?.run()} />
      </>
    );
  }

  const hasNext = nextRemaining(state.deleted, state.pageCount, state.current, +1) !== -1;
  const hasPrev = nextRemaining(state.deleted, state.pageCount, state.current, -1) !== -1;

  return (
    <div className="app">
      <Toolbar
        tool={tool}
        setTool={setTool}
        color={color}
        setColor={(c) => {
          setColor(c);
          const next = { ...settings, defaultColor: c, updatedAt: Date.now() };
          setSettings(next);
          db.saveSettings(next);
        }}
        canUndo={state.undoStack.length > 0}
        canRedo={state.redoStack.length > 0}
        deletedCount={state.deleted.size}
        onHome={goHome}
        onOpenFile={openFile}
        onUndo={() => dispatch({ type: 'UNDO' })}
        onRedo={() => dispatch({ type: 'REDO' })}
        onDelete={deleteCurrent}
        onCopySlide={handleCopySlide}
        onCopyPrompt={handleCopyPrompt}
        onOpenClaude={() => openAiPopup('https://claude.ai/new', 'study-claude')}
        onOpenGemini={() => openAiPopup('https://gemini.google.com/app', 'study-gemini')}
        onExport={handleExport}
        onSettings={() => setModal({ type: 'settings' })}
        onToggleSidebar={() => setSidebarOpen((v) => !v)}
        onToggleTray={() => setTrayOpen((v) => !v)}
      />

      <div className="main">
        <Sidebar
          pdf={pdf}
          docHash={docMeta.hash}
          pageCount={state.pageCount}
          deleted={state.deleted}
          current={state.current}
          open={sidebarOpen}
          onClose={() => setSidebarOpen(false)}
          onSelect={(i) => {
            dispatch({ type: 'SET_CURRENT', pageIndex: i });
            if (window.innerWidth <= 900) setSidebarOpen(false);
          }}
        />

        {remainingCount > 0 ? (
          <Viewer
            pdf={pdf}
            pageIndex={state.current}
            pageCount={state.pageCount}
            strokes={state.strokesByPage[state.current] ?? []}
            tool={tool}
            color={color}
            deleting={deleting}
            hasNext={hasNext}
            hasPrev={hasPrev}
            onNext={() => dispatch({ type: 'NAVIGATE', dir: +1 })}
            onPrev={() => dispatch({ type: 'NAVIGATE', dir: -1 })}
            onAddStroke={(pageIndex, stroke) => dispatch({ type: 'ADD_STROKE', pageIndex, stroke })}
            onEraseStrokes={(pageIndex, strokeIds, sessionId) =>
              dispatch({ type: 'ERASE_STROKES', pageIndex, strokeIds, sessionId })
            }
          />
        ) : (
          <div className="viewer done-state">
            <div className="done-card">
              <div className="done-emoji">🎉</div>
              <h2>Lecture done!</h2>
              <p>You've worked through all {state.pageCount} slides.</p>
              <div className="done-actions">
                <button className="primary-btn" onClick={() => dispatch({ type: 'RESTORE_ALL' })}>
                  Restore all
                </button>
                <button className="primary-btn ghost" onClick={goHome}>
                  Back to home
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      <DeletedTray
        pdf={pdf}
        docHash={docMeta.hash}
        deleted={state.deleted}
        open={trayOpen}
        onClose={() => setTrayOpen(false)}
        onRestore={(i) => dispatch({ type: 'RESTORE_PAGE', pageIndex: i })}
        onRestoreAll={() => dispatch({ type: 'RESTORE_ALL' })}
      />

      {modal?.type === 'setup' && (
        <DocSetupModal
          meta={docMeta}
          canCache={settings.cacheFiles && bytesRef.current?.byteLength < CACHE_MAX_BYTES}
          onSave={async ({ courseName, lectureTitle, cache }) => {
            let meta = { ...docMeta, courseName, lectureTitle };
            if (cache && bytesRef.current) {
              try {
                await db.cacheFile(meta.hash, bytesRef.current);
                meta = { ...meta, fileCached: true };
                setCached(true);
              } catch {
                showToast("Couldn't store the file (browser storage limit?) — progress still saves.");
              }
            }
            setDocMeta(meta);
            await db.putDocument(meta);
            setModal(null);
          }}
        />
      )}

      {settingsModal}

      {modal?.type === 'fallback' && (
        <CopyFallbackModal text={modal.text} imgBlob={modal.imgBlob} onClose={() => setModal(null)} />
      )}

      <Toast toast={toast} onAction={(t) => t.action?.run()} />
    </div>
  );
}
