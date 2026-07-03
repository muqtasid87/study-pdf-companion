import Thumb from './Thumb';

export default function Sidebar({ pdf, docHash, pageCount, deleted, current, onSelect, open, onClose }) {
  const remaining = [];
  for (let i = 0; i < pageCount; i++) {
    if (!deleted.has(i)) remaining.push(i);
  }
  return (
    <>
      <aside className={`sidebar${open ? ' open' : ''}`}>
        <div className="panel-header">
          {remaining.length} of {pageCount} remaining
        </div>
        <div className="thumb-list">
          {remaining.map((i) => (
            <Thumb
              key={i}
              pdf={pdf}
              docHash={docHash}
              pageIndex={i}
              selected={i === current}
              onClick={() => onSelect(i)}
            />
          ))}
        </div>
      </aside>
      {open && <div className="drawer-backdrop sidebar-backdrop" onClick={onClose} />}
    </>
  );
}
