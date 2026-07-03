import { useRef, useState } from 'react';

export default function HomeScreen({
  docs,
  onOpenFile,
  onOpenRecent,
  onDeleteDoc,
  onExportSync,
  onImportSync,
  syncStatus,
  onSyncNow,
  onOpenSettings,
}) {
  const fileRef = useRef(null);
  const importRef = useRef(null);
  const [dragging, setDragging] = useState(false);

  const handleDrop = (e) => {
    e.preventDefault();
    setDragging(false);
    const file = [...(e.dataTransfer?.files ?? [])].find((f) =>
      f.name.toLowerCase().endsWith('.pdf') || f.type === 'application/pdf'
    );
    if (file) onOpenFile(file);
  };

  return (
    <div className="home">
      <h1>Study PDF Companion</h1>
      <p className="home-sub">
        View a slide, highlight what matters, delete it when covered. One key copies the slide +
        context for Claude or Gemini. Everything stays on this device.
      </p>

      <div
        className={`dropzone${dragging ? ' dragging' : ''}`}
        onClick={() => fileRef.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={handleDrop}
      >
        <span className="dropzone-icon">📄</span>
        <span>Drop a lecture PDF here, or tap to choose</span>
        <input
          ref={fileRef}
          type="file"
          accept="application/pdf,.pdf"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) onOpenFile(f);
            e.target.value = '';
          }}
        />
      </div>

      <div className="sync-row">
        {syncStatus?.enabled && (
          <span className={`sync-status${syncStatus.lastError ? ' sync-status-error' : ''}`}>
            {syncStatus.lastError
              ? '⚠ sync error'
              : syncStatus.lastSync
                ? `synced ${new Date(syncStatus.lastSync).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
                : 'sync on'}
          </span>
        )}
        {syncStatus?.enabled && (
          <button className="text-btn" title="Pull + push sync state now" onClick={onSyncNow}>
            ⟳ Sync now
          </button>
        )}
        {docs.length > 0 && (
          <button
            className="text-btn"
            title="Download one small file with all progress, highlights and settings"
            onClick={onExportSync}
          >
            ⬆ Export progress
          </button>
        )}
        <button
          className="text-btn"
          title="Merge a progress file exported on another device"
          onClick={() => importRef.current?.click()}
        >
          ⬇ Import progress
        </button>
        <input
          ref={importRef}
          type="file"
          accept="application/json,.json"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) onImportSync(f);
            e.target.value = '';
          }}
        />
        <button
          className="text-btn"
          title="Settings (incl. auto-sync setup)"
          onClick={onOpenSettings}
        >
          ⚙
        </button>
      </div>

      {docs.length > 0 && (
        <>
          <h2 className="home-recent-title">Recent documents</h2>
          <div className="doc-list">
            {docs.map((d) => {
              const done = d.deletedCount ?? 0;
              const pct = d.pageCount ? Math.round((done / d.pageCount) * 100) : 0;
              return (
                <div key={d.hash} className="doc-card" onClick={() => onOpenRecent(d)}>
                  <div className="doc-card-main">
                    <div className="doc-name">{d.lectureTitle || d.fileName}</div>
                    <div className="doc-meta">
                      {d.courseName && <span>{d.courseName} · </span>}
                      {d.pageCount - done} of {d.pageCount} pages left
                      {d.fileCached ? ' · stored' : ' · re-pick file to open'}
                    </div>
                    <div className="progress">
                      <div className="progress-fill" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                  <button
                    className="text-btn doc-delete"
                    title="Remove from list (deletes saved highlights/progress)"
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteDoc(d);
                    }}
                  >
                    ✕
                  </button>
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
