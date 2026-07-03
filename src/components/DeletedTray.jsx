import Thumb from './Thumb';

export default function DeletedTray({ pdf, docHash, deleted, onRestore, onRestoreAll, open, onClose }) {
  const pages = [...deleted].sort((a, b) => a - b);
  return (
    <>
      <div className={`tray${open ? ' open' : ''}`}>
        <div className="panel-header tray-header">
          <span>
            Deleted ({pages.length}) — tap a page to restore it
          </span>
          <span className="tray-actions">
            {pages.length > 0 && (
              <button className="text-btn" onClick={onRestoreAll}>
                Restore all
              </button>
            )}
            <button className="text-btn" onClick={onClose} aria-label="Close deleted tray">
              ✕
            </button>
          </span>
        </div>
        <div className="tray-list">
          {pages.length === 0 && <div className="tray-empty">Nothing deleted yet.</div>}
          {pages.map((i) => (
            <Thumb
              key={i}
              pdf={pdf}
              docHash={docHash}
              pageIndex={i}
              className="tray-thumb"
              onClick={() => onRestore(i)}
            />
          ))}
        </div>
      </div>
      {open && <div className="drawer-backdrop tray-backdrop" onClick={onClose} />}
    </>
  );
}
