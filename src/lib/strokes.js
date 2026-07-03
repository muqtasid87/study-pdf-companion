export const HIGHLIGHT_OPACITY = 0.35;

export function newStrokeId() {
  return crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

// Default marker width in PDF points, proportional to page height.
export function defaultStrokeWidth(pageHeightPts) {
  return Math.max(10, Math.round(pageHeightPts * 0.028));
}

// Draw one stroke onto a canvas ctx. Stroke points are normalized 0..1;
// W/H are the canvas pixel dims, pageWidthPts the page width in PDF points
// (so stroke.width, stored in points, scales correctly at any resolution).
export function drawStrokePath(ctx, stroke, W, H, pageWidthPts) {
  const pts = stroke.points;
  if (!pts || pts.length === 0) return;
  ctx.save();
  ctx.strokeStyle = stroke.color;
  ctx.globalAlpha = stroke.opacity ?? HIGHLIGHT_OPACITY;
  ctx.globalCompositeOperation = 'multiply';
  ctx.lineWidth = Math.max(1, stroke.width * (W / pageWidthPts));
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(pts[0][0] * W, pts[0][1] * H);
  if (pts.length < 3) {
    const last = pts[pts.length - 1];
    ctx.lineTo(last[0] * W + 0.01, last[1] * H + 0.01);
  } else {
    // Midpoint quadratic smoothing.
    for (let i = 1; i < pts.length - 1; i++) {
      const mx = ((pts[i][0] + pts[i + 1][0]) / 2) * W;
      const my = ((pts[i][1] + pts[i + 1][1]) / 2) * H;
      ctx.quadraticCurveTo(pts[i][0] * W, pts[i][1] * H, mx, my);
    }
    const last = pts[pts.length - 1];
    ctx.lineTo(last[0] * W, last[1] * H);
  }
  ctx.stroke();
  ctx.restore();
}

function distToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  let t = lenSq === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  const cx = ax + t * dx;
  const cy = ay + t * dy;
  return Math.hypot(px - cx, py - cy);
}

// Hit test in page-point space: (nx, ny) normalized, page dims in points.
export function strokeHitTest(stroke, nx, ny, pageW, pageH, thresholdPts = 10) {
  const px = nx * pageW;
  const py = ny * pageH;
  const reach = thresholdPts + (stroke.width ?? 12) / 2;
  const pts = stroke.points;
  if (pts.length === 1) {
    return Math.hypot(px - pts[0][0] * pageW, py - pts[0][1] * pageH) <= reach;
  }
  for (let i = 0; i < pts.length - 1; i++) {
    const d = distToSegment(
      px, py,
      pts[i][0] * pageW, pts[i][1] * pageH,
      pts[i + 1][0] * pageW, pts[i + 1][1] * pageH
    );
    if (d <= reach) return true;
  }
  return false;
}
