import { PDFDocument, rgb, LineCapStyle } from 'pdf-lib';
import { HIGHLIGHT_OPACITY } from './strokes';

function hexToRgb(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex ?? '');
  if (!m) return rgb(1, 0.87, 0.25);
  const v = parseInt(m[1], 16);
  return rgb(((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255);
}

// Builds a new PDF with only the remaining pages (original order) and the
// highlight strokes burned in. Never touches the original bytes.
export async function exportStudiedPdf({ bytes, pdf, deleted, strokesByPage }) {
  const src = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const out = await PDFDocument.create();
  const remaining = [];
  for (let i = 0; i < src.getPageCount(); i++) {
    if (!deleted.has(i)) remaining.push(i);
  }
  if (remaining.length === 0) {
    throw new Error('No pages remaining to export.');
  }
  const copied = await out.copyPages(src, remaining);

  for (let k = 0; k < copied.length; k++) {
    const page = out.addPage(copied[k]);
    const origIndex = remaining[k];
    const strokes = strokesByPage[origIndex] ?? [];
    if (strokes.length === 0) continue;

    // Use the pdf.js viewport to convert normalized viewport coords to
    // absolute PDF user-space points (handles page rotation).
    const pjPage = await pdf.getPage(origIndex + 1);
    const vp = pjPage.getViewport({ scale: 1 });
    const mb = page.getMediaBox();
    const top = mb.y + mb.height;

    for (const stroke of strokes) {
      if (!stroke.points?.length) continue;
      let d = stroke.points
        .map(([nx, ny], i) => {
          const [px, py] = vp.convertToPdfPoint(nx * vp.width, ny * vp.height);
          return `${i === 0 ? 'M' : 'L'}${px.toFixed(2)},${(top - py).toFixed(2)}`;
        })
        .join(' ');
      if (stroke.points.length === 1) d += ' l0.01,0';
      page.drawSvgPath(d, {
        x: 0,
        y: top,
        borderColor: hexToRgb(stroke.color),
        borderWidth: stroke.width ?? 12,
        borderOpacity: stroke.opacity ?? HIGHLIGHT_OPACITY,
        borderLineCap: LineCapStyle.Round,
      });
    }
  }

  const outBytes = await out.save();
  return new Blob([outBytes], { type: 'application/pdf' });
}

export function downloadBlob(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
