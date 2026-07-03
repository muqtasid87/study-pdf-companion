import { useEffect, useRef, useState } from 'react';

function Modal({ title, children, onClose }) {
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onClick={(e) => e.target === e.currentTarget && onClose?.()}>
      <div className="modal" role="dialog" aria-label={title}>
        <div className="modal-header">
          <h2>{title}</h2>
          {onClose && (
            <button className="text-btn" onClick={onClose} aria-label="Close">
              ✕
            </button>
          )}
        </div>
        {children}
      </div>
    </div>
  );
}

export function DocSetupModal({ meta, canCache, onSave }) {
  const [courseName, setCourseName] = useState(meta.courseName ?? '');
  const [lectureTitle, setLectureTitle] = useState(meta.lectureTitle ?? '');
  const [cache, setCache] = useState(canCache);
  return (
    <Modal title="New document">
      <p className="modal-hint">
        Used in the AI prompts and the copied slide caption. You can change these later in settings.
      </p>
      <label className="field">
        Course name
        <input
          value={courseName}
          onChange={(e) => setCourseName(e.target.value)}
          placeholder="e.g. Advanced Machine Learning"
          autoFocus
        />
      </label>
      <label className="field">
        Lecture title
        <input
          value={lectureTitle}
          onChange={(e) => setLectureTitle(e.target.value)}
          placeholder="e.g. Lecture 3 — Kernel Methods"
        />
      </label>
      {canCache && (
        <label className="check-field">
          <input type="checkbox" checked={cache} onChange={(e) => setCache(e.target.checked)} />
          Remember this file for quick reopen (stores a copy in your browser)
        </label>
      )}
      <div className="modal-actions">
        <button
          className="primary-btn"
          onClick={() => onSave({ courseName, lectureTitle, cache: canCache && cache })}
        >
          Start studying
        </button>
      </div>
    </Modal>
  );
}

export function SettingsModal({ settings, meta, defaultTemplate, onSave, onClose }) {
  const [template, setTemplate] = useState(settings.promptTemplate);
  const [includePrev, setIncludePrev] = useState(settings.includePrevSlideText);
  const [cacheFiles, setCacheFiles] = useState(settings.cacheFiles);
  const [courseName, setCourseName] = useState(meta?.courseName ?? '');
  const [lectureTitle, setLectureTitle] = useState(meta?.lectureTitle ?? '');
  return (
    <Modal title="Settings" onClose={onClose}>
      {meta && (
        <>
          <h3 className="modal-section">This document</h3>
          <label className="field">
            Course name
            <input value={courseName} onChange={(e) => setCourseName(e.target.value)} />
          </label>
          <label className="field">
            Lecture title
            <input value={lectureTitle} onChange={(e) => setLectureTitle(e.target.value)} />
          </label>
        </>
      )}
      <h3 className="modal-section">Session prompt template</h3>
      <p className="modal-hint">
        Copied by 📝 to start a new AI chat. Placeholders: {'{courseName}'} and {'{lectureTitle}'}.
      </p>
      <textarea rows={6} value={template} onChange={(e) => setTemplate(e.target.value)} />
      <button className="text-btn" onClick={() => setTemplate(defaultTemplate)}>
        Reset to default
      </button>
      <label className="check-field">
        <input
          type="checkbox"
          checked={includePrev}
          onChange={(e) => setIncludePrev(e.target.checked)}
        />
        Include previous slide's text when copying a slide (continuity)
      </label>
      <label className="check-field">
        <input
          type="checkbox"
          checked={cacheFiles}
          onChange={(e) => setCacheFiles(e.target.checked)}
        />
        Offer to store opened PDFs in the browser for quick reopen
      </label>
      <div className="modal-actions">
        <button
          className="primary-btn"
          onClick={() =>
            onSave(
              { ...settings, promptTemplate: template, includePrevSlideText: includePrev, cacheFiles },
              meta ? { courseName, lectureTitle } : null
            )
          }
        >
          Save
        </button>
      </div>
    </Modal>
  );
}

export function CopyFallbackModal({ text, imgBlob, onClose }) {
  const taRef = useRef(null);
  const [imgUrl, setImgUrl] = useState(null);
  useEffect(() => {
    if (!imgBlob) return undefined;
    const url = URL.createObjectURL(imgBlob);
    setImgUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [imgBlob]);
  return (
    <Modal title="Clipboard unavailable" onClose={onClose}>
      <p className="modal-hint">
        Your browser blocked clipboard access. Grab the slide manually instead:
      </p>
      {imgUrl && (
        <a className="primary-btn download-link" href={imgUrl} download="slide.png">
          Download slide image (PNG)
        </a>
      )}
      <textarea ref={taRef} rows={8} readOnly value={text} onFocus={(e) => e.target.select()} />
      <div className="modal-actions">
        <button
          className="primary-btn"
          onClick={() => {
            taRef.current?.focus();
            taRef.current?.select();
            document.execCommand('copy');
          }}
        >
          Select &amp; copy text
        </button>
      </div>
    </Modal>
  );
}
