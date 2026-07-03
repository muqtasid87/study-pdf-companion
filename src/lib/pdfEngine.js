import * as pdfjsLib from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;

// Note: pdf.js transfers the ArrayBuffer to its worker (detaching it), so
// callers must pass a copy if they need to keep the original bytes.
export async function loadPdf(data) {
  return pdfjsLib.getDocument({ data }).promise;
}

export function friendlyPdfError(err) {
  const name = err?.name ?? '';
  if (name === 'PasswordException') {
    return 'This PDF is password-protected. Please remove the password and try again.';
  }
  if (name === 'InvalidPDFException') {
    return "This file doesn't look like a valid PDF (it may be corrupt).";
  }
  return `Couldn't open the PDF: ${err?.message ?? 'unknown error'}`;
}

export async function getPageSize(pdf, pageIndex) {
  const page = await pdf.getPage(pageIndex + 1);
  const vp = page.getViewport({ scale: 1 });
  return { w: vp.width, h: vp.height };
}

// Renders a page into a fresh canvas at the given scale. Returns { canvas, cancel }.
export function renderPageToCanvas(pdf, pageIndex, scale) {
  let renderTask = null;
  let cancelled = false;
  const promise = (async () => {
    const page = await pdf.getPage(pageIndex + 1);
    if (cancelled) return null;
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.floor(viewport.height));
    const ctx = canvas.getContext('2d');
    renderTask = page.render({ canvasContext: ctx, viewport });
    await renderTask.promise;
    return canvas;
  })();
  return {
    promise,
    cancel() {
      cancelled = true;
      try {
        renderTask?.cancel();
      } catch {
        /* already finished */
      }
    },
  };
}

export async function extractPageText(pdf, pageIndex) {
  try {
    const page = await pdf.getPage(pageIndex + 1);
    const content = await page.getTextContent();
    let out = '';
    for (const item of content.items) {
      if (item.str) out += item.str;
      out += item.hasEOL ? '\n' : ' ';
    }
    return out
      .replace(/[ \t]+\n/g, '\n')
      .replace(/ {2,}/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  } catch {
    return '';
  }
}
