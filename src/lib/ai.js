import { extractPageText } from './pdfEngine';
import { drawStrokePath } from './strokes';

export function buildCaption(meta, pageIndex) {
  const course = meta.courseName?.trim() || 'Course';
  const lecture = meta.lectureTitle?.trim() || meta.fileName;
  return `${course} — ${lecture} — slide ${pageIndex + 1} of ${meta.pageCount}`;
}

export function buildSessionPrompt(template, meta) {
  return template
    .replaceAll('{courseName}', meta.courseName?.trim() || 'my course')
    .replaceAll('{lectureTitle}', meta.lectureTitle?.trim() || meta.fileName);
}

// Slide rendered at ~2x with highlights and a caption bar baked in beneath,
// so context survives even if only the image representation pastes.
export async function renderSlideImageBlob(pdf, pageIndex, strokes, caption) {
  const page = await pdf.getPage(pageIndex + 1);
  const vp1 = page.getViewport({ scale: 1 });
  const scale = Math.min(2, 2400 / vp1.width, 2400 / vp1.height);
  const viewport = page.getViewport({ scale });
  const W = Math.ceil(viewport.width);
  const H = Math.ceil(viewport.height);

  const pageCanvas = document.createElement('canvas');
  pageCanvas.width = W;
  pageCanvas.height = H;
  const pageCtx = pageCanvas.getContext('2d');
  await page.render({ canvasContext: pageCtx, viewport }).promise;
  for (const stroke of strokes ?? []) {
    drawStrokePath(pageCtx, stroke, W, H, vp1.width);
  }

  const barH = Math.max(36, Math.ceil(22 * scale));
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H + barH;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H + barH);
  ctx.drawImage(pageCanvas, 0, 0);
  ctx.fillStyle = '#15181e';
  ctx.fillRect(0, H, W, barH);
  ctx.fillStyle = '#ffffff';
  ctx.font = `500 ${Math.floor(barH * 0.45)}px system-ui, -apple-system, sans-serif`;
  ctx.textBaseline = 'middle';
  let text = caption;
  const maxW = W - 24;
  while (text.length > 8 && ctx.measureText(text).width > maxW) {
    text = text.slice(0, -2);
  }
  if (text !== caption) text += '…';
  ctx.fillText(text, 12, H + barH / 2);

  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('PNG encoding failed'))), 'image/png')
  );
}

export async function buildSlideText(pdf, pageIndex, caption, includePrev) {
  const current = await extractPageText(pdf, pageIndex);
  let text = caption + '\n';
  if (includePrev && pageIndex > 0) {
    const prev = await extractPageText(pdf, pageIndex - 1);
    if (prev) {
      text += `\n[Previous slide (${pageIndex}) text, for continuity:]\n${prev}\n`;
    }
  }
  if (current) {
    text += `\n[Slide text:]\n${current}`;
  } else {
    text += '\n(No extractable text — see the pasted image; the slide may be handwritten or scanned.)';
  }
  return text;
}

// Returns { ok: 'both' | 'image' | 'none', text, imgBlob? }.
export async function copySlideForAI({ pdf, pageIndex, strokes, meta, includePrev }) {
  const caption = buildCaption(meta, pageIndex);
  const imgBlob = await renderSlideImageBlob(pdf, pageIndex, strokes, caption);
  const text = await buildSlideText(pdf, pageIndex, caption, includePrev);
  const textBlob = new Blob([text], { type: 'text/plain' });
  try {
    await navigator.clipboard.write([
      new ClipboardItem({ 'image/png': imgBlob, 'text/plain': textBlob }),
    ]);
    return { ok: 'both', text };
  } catch {
    /* fall through: some browsers reject multi-type items */
  }
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': imgBlob })]);
    return { ok: 'image', text };
  } catch {
    return { ok: 'none', text, imgBlob };
  }
}

// One persistent side window per service. Clicking the button again focuses
// the existing window instead of spawning a new one (and never reloads an
// ongoing chat). True in-app embedding is impossible: claude.ai and
// gemini.google.com both send X-Frame-Options, which blocks iframes.
const aiWindows = {};

export function openAiPopup(url, name) {
  const existing = aiWindows[name];
  if (existing && !existing.closed) {
    existing.focus();
    return;
  }
  const w = Math.floor(window.screen.availWidth / 2);
  const h = window.screen.availHeight;
  const left = window.screen.availWidth - w;
  const features = `popup=yes,width=${w},height=${h},left=${left},top=0`;
  aiWindows[name] = window.open(url, name, features);
}
