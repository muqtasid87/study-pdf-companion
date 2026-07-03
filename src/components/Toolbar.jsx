import { useRef } from 'react';

export const HIGHLIGHT_COLORS = ['#ffe066', '#8ce99a', '#74c0fc', '#faa2c1'];

function TB({ label, title, onClick, active, disabled, className = '' }) {
  return (
    <button
      className={`tb-btn${active ? ' active' : ''} ${className}`}
      title={title}
      aria-label={title}
      disabled={disabled}
      onClick={(e) => {
        e.currentTarget.blur(); // keep Space/Enter from re-triggering the button
        onClick();
      }}
    >
      {label}
    </button>
  );
}

export default function Toolbar({
  tool,
  setTool,
  color,
  setColor,
  canUndo,
  canRedo,
  onHome,
  onOpenFile,
  onUndo,
  onRedo,
  onDelete,
  onCopySlide,
  onCopyPrompt,
  onOpenClaude,
  onOpenGemini,
  onExport,
  onSettings,
  onToggleSidebar,
  onToggleTray,
  deletedCount,
}) {
  const fileRef = useRef(null);
  return (
    <header className="toolbar">
      <TB label="☰" title="Toggle page list" onClick={onToggleSidebar} />
      <TB label="⌂" title="Home (recent documents)" onClick={onHome} />
      <TB label="📂" title="Open another PDF" onClick={() => fileRef.current?.click()} />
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

      <span className="tb-sep" />

      <TB
        label="🖍"
        title="Highlighter (H)"
        active={tool === 'highlight'}
        onClick={() => setTool(tool === 'highlight' ? 'none' : 'highlight')}
      />
      {HIGHLIGHT_COLORS.map((c) => (
        <button
          key={c}
          className={`swatch${color === c ? ' active' : ''}`}
          style={{ background: c }}
          title={`Highlight color ${c}`}
          aria-label={`Highlight color ${c}`}
          onClick={(e) => {
            e.currentTarget.blur();
            setColor(c);
            if (tool !== 'highlight') setTool('highlight');
          }}
        />
      ))}
      <TB
        label="🧽"
        title="Eraser (E) — removes whole strokes"
        active={tool === 'erase'}
        onClick={() => setTool(tool === 'erase' ? 'none' : 'erase')}
      />

      <span className="tb-sep" />

      <TB label="↩" title="Undo (Ctrl+Z)" onClick={onUndo} disabled={!canUndo} />
      <TB label="↪" title="Redo (Ctrl+Shift+Z)" onClick={onRedo} disabled={!canRedo} />
      <TB label="🗑" title="Delete this slide (Delete)" onClick={onDelete} className="tb-delete" />
      <TB
        label={`▤${deletedCount ? ` ${deletedCount}` : ''}`}
        title="Toggle deleted tray"
        onClick={onToggleTray}
      />

      <span className="tb-sep" />

      <TB label="📋" title="Copy slide for AI (C)" onClick={onCopySlide} className="tb-copy" />
      <TB label="📝" title="Copy session prompt (paste once per new chat)" onClick={onCopyPrompt} />
      <TB label="Claude" title="Open claude.ai side-by-side" onClick={onOpenClaude} className="tb-text" />
      <TB label="Gemini" title="Open Gemini side-by-side" onClick={onOpenGemini} className="tb-text" />

      <span className="tb-sep" />

      <TB label="⬇" title="Export remaining pages as PDF" onClick={onExport} />
      <TB label="⚙" title="Settings" onClick={onSettings} />
    </header>
  );
}
