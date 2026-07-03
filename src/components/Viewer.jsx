import { useCallback, useEffect, useRef, useState } from 'react';
import { renderPageToCanvas, getPageSize } from '../lib/pdfEngine';
import {
  drawStrokePath,
  strokeHitTest,
  newStrokeId,
  defaultStrokeWidth,
  HIGHLIGHT_OPACITY,
} from '../lib/strokes';

const MAX_CANVAS_SIDE = 4096;
const MIN_ZOOM = 1;
const MAX_ZOOM = 8;

export default function Viewer({
  pdf,
  pageIndex,
  pageCount,
  strokes,
  tool,
  color,
  onAddStroke,
  onEraseStrokes,
  onNext,
  onPrev,
  hasNext,
  hasPrev,
  deleting,
}) {
  const containerRef = useRef(null);
  const pageCanvasRef = useRef(null);
  const overlayRef = useRef(null);

  const [containerSize, setContainerSize] = useState({ w: 0, h: 0 });
  const [pageSize, setPageSize] = useState(null); // {w,h} in PDF points
  const [zoom, setZoomState] = useState(1);
  const [pan, setPanState] = useState({ x: 0, y: 0 });
  const [rendering, setRendering] = useState(false);

  const zoomRef = useRef(1);
  const panRef = useRef({ x: 0, y: 0 });
  const fitScaleRef = useRef(1);
  const pageSizeRef = useRef(null);
  const strokesRef = useRef(strokes);
  const liveStrokeRef = useRef(null);
  const pointersRef = useRef(new Map());
  const gestureRef = useRef(null);
  const rafRef = useRef(0);
  const lastTapRef = useRef(0);
  const propsRef = useRef({});

  strokesRef.current = strokes;
  propsRef.current = { tool, color, onAddStroke, onEraseStrokes, onNext, onPrev, pageIndex };

  const setZoom = useCallback((z) => {
    zoomRef.current = z;
    setZoomState(z);
  }, []);

  const clampPan = useCallback((p, z) => {
    const ps = pageSizeRef.current;
    if (!ps) return { x: 0, y: 0 };
    const dispW = ps.w * fitScaleRef.current * z;
    const dispH = ps.h * fitScaleRef.current * z;
    const el = containerRef.current;
    const maxX = Math.max(0, (dispW - (el?.clientWidth ?? 0)) / 2 + 32);
    const maxY = Math.max(0, (dispH - (el?.clientHeight ?? 0)) / 2 + 32);
    return {
      x: Math.max(-maxX, Math.min(maxX, p.x)),
      y: Math.max(-maxY, Math.min(maxY, p.y)),
    };
  }, []);

  const setPan = useCallback(
    (p, z = zoomRef.current) => {
      const clamped = clampPan(p, z);
      panRef.current = clamped;
      setPanState(clamped);
    },
    [clampPan]
  );

  // Container size tracking.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const r = entries[0].contentRect;
      setContainerSize({ w: r.width, h: r.height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Page metrics; reset pan (keep zoom) on page change.
  useEffect(() => {
    let alive = true;
    setPageSize(null);
    getPageSize(pdf, pageIndex).then((size) => {
      if (!alive) return;
      pageSizeRef.current = size;
      setPageSize(size);
      panRef.current = { x: 0, y: 0 };
      setPanState({ x: 0, y: 0 });
    });
    return () => {
      alive = false;
    };
  }, [pdf, pageIndex]);

  const fitScale =
    pageSize && containerSize.w > 0
      ? Math.min(containerSize.w / pageSize.w, containerSize.h / pageSize.h) * 0.96
      : 1;
  fitScaleRef.current = fitScale;

  const displayedW = pageSize ? pageSize.w * fitScale * zoom : 0;
  const displayedH = pageSize ? pageSize.h * fitScale * zoom : 0;

  // Quantize the render zoom so pinching doesn't re-render every frame.
  const renderZoom = Math.ceil(Math.min(zoom, 4) * 2) / 2;

  // Render the PDF page (debounced, cancellable, blitted to avoid flicker).
  useEffect(() => {
    if (!pdf || !pageSize || displayedW < 2) return undefined;
    let cancelled = false;
    let job = null;
    const dpr = window.devicePixelRatio || 1;
    const scale = Math.min(
      fitScale * renderZoom * dpr,
      MAX_CANVAS_SIDE / pageSize.w,
      MAX_CANVAS_SIDE / pageSize.h
    );
    const spinnerTimer = setTimeout(() => !cancelled && setRendering(true), 300);
    const timer = setTimeout(async () => {
      job = renderPageToCanvas(pdf, pageIndex, scale);
      try {
        const rendered = await job.promise;
        if (cancelled || !rendered) return;
        const target = pageCanvasRef.current;
        if (!target) return;
        target.width = rendered.width;
        target.height = rendered.height;
        target.getContext('2d').drawImage(rendered, 0, 0);
      } catch {
        /* cancelled render */
      } finally {
        if (!cancelled) {
          clearTimeout(spinnerTimer);
          setRendering(false);
        }
      }
    }, 60);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      clearTimeout(spinnerTimer);
      job?.cancel();
    };
  }, [pdf, pageIndex, pageSize, fitScale, renderZoom]);

  // Overlay redraw (all strokes + live stroke).
  const drawOverlay = useCallback(() => {
    const canvas = overlayRef.current;
    const ps = pageSizeRef.current;
    if (!canvas || !ps) return;
    const dpr = window.devicePixelRatio || 1;
    const z = Math.min(zoomRef.current, 4);
    const scale = Math.min(
      fitScaleRef.current * z * dpr,
      MAX_CANVAS_SIDE / ps.w,
      MAX_CANVAS_SIDE / ps.h
    );
    const W = Math.max(1, Math.floor(ps.w * scale));
    const H = Math.max(1, Math.floor(ps.h * scale));
    if (canvas.width !== W) canvas.width = W;
    if (canvas.height !== H) canvas.height = H;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, W, H);
    for (const s of strokesRef.current ?? []) drawStrokePath(ctx, s, W, H, ps.w);
    if (liveStrokeRef.current) drawStrokePath(ctx, liveStrokeRef.current, W, H, ps.w);
  }, []);

  const requestRedraw = useCallback(() => {
    if (rafRef.current) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = 0;
      drawOverlay();
    });
  }, [drawOverlay]);

  useEffect(() => {
    drawOverlay();
  }, [strokes, pageSize, displayedW, displayedH, drawOverlay]);

  useEffect(() => () => cancelAnimationFrame(rafRef.current), []);

  // --- Pointer input ---------------------------------------------------

  const normPoint = useCallback((e) => {
    const rect = overlayRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0) return [0, 0];
    return [
      Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
      Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)),
    ];
  }, []);

  const eraseAt = useCallback((e, gesture) => {
    const ps = pageSizeRef.current;
    if (!ps) return;
    const [nx, ny] = normPoint(e);
    const hits = (strokesRef.current ?? [])
      .filter((s) => !gesture.erased.has(s.id) && strokeHitTest(s, nx, ny, ps.w, ps.h))
      .map((s) => s.id);
    if (hits.length) {
      hits.forEach((id) => gesture.erased.add(id));
      propsRef.current.onEraseStrokes(propsRef.current.pageIndex, hits, gesture.sessionId);
    }
  }, [normPoint]);

  const onPointerDown = useCallback(
    (e) => {
      const pointers = pointersRef.current;
      // Palm rejection: ignore touches while a pen is down.
      if (e.pointerType === 'touch' && [...pointers.values()].some((p) => p.type === 'pen')) {
        return;
      }
      containerRef.current.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, type: e.pointerType });

      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        liveStrokeRef.current = null;
        gestureRef.current = {
          mode: 'pinch',
          startDist: Math.hypot(a.x - b.x, a.y - b.y) || 1,
          startZoom: zoomRef.current,
          startPan: panRef.current,
          startMid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
        };
        requestRedraw();
        return;
      }
      if (pointers.size > 2) return;

      const { tool: activeTool, color: activeColor } = propsRef.current;
      const drawsWithThis = e.pointerType === 'pen' || e.pointerType === 'mouse';
      const ps = pageSizeRef.current;

      if (activeTool === 'highlight' && drawsWithThis && ps) {
        gestureRef.current = { mode: 'draw' };
        liveStrokeRef.current = {
          id: newStrokeId(),
          color: activeColor,
          width: defaultStrokeWidth(ps.h),
          opacity: HIGHLIGHT_OPACITY,
          points: [normPoint(e)],
        };
        requestRedraw();
      } else if (activeTool === 'erase' && drawsWithThis && ps) {
        const g = { mode: 'erase', sessionId: newStrokeId(), erased: new Set() };
        gestureRef.current = g;
        eraseAt(e, g);
      } else {
        const zoomed = zoomRef.current > 1.02;
        gestureRef.current = {
          mode: zoomed ? 'pan' : e.pointerType === 'touch' ? 'swipe' : 'pan',
          startX: e.clientX,
          startY: e.clientY,
          panStart: panRef.current,
          t0: performance.now(),
          dx: 0,
          dy: 0,
        };
      }
    },
    [normPoint, eraseAt, requestRedraw]
  );

  const onPointerMove = useCallback(
    (e) => {
      const pointers = pointersRef.current;
      if (!pointers.has(e.pointerId)) return;
      pointers.set(e.pointerId, { ...pointers.get(e.pointerId), x: e.clientX, y: e.clientY });
      const g = gestureRef.current;
      if (!g) return;

      if (g.mode === 'pinch') {
        if (pointers.size < 2) return;
        const [a, b] = [...pointers.values()];
        const dist = Math.hypot(a.x - b.x, a.y - b.y) || 1;
        const z = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, (g.startZoom * dist) / g.startDist));
        const rect = containerRef.current.getBoundingClientRect();
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        const mid = { x: (a.x + b.x) / 2 - cx, y: (a.y + b.y) / 2 - cy };
        const startMid = { x: g.startMid.x - cx, y: g.startMid.y - cy };
        const k = z / g.startZoom;
        setZoom(z);
        setPan(
          { x: mid.x - (startMid.x - g.startPan.x) * k, y: mid.y - (startMid.y - g.startPan.y) * k },
          z
        );
      } else if (g.mode === 'draw' && liveStrokeRef.current) {
        const ps = pageSizeRef.current;
        const events = e.getCoalescedEvents?.() ?? [e];
        const pts = liveStrokeRef.current.points;
        for (const ev of events) {
          const p = normPoint(ev);
          const last = pts[pts.length - 1];
          const distPts = ps
            ? Math.hypot((p[0] - last[0]) * ps.w, (p[1] - last[1]) * ps.h)
            : 1;
          if (distPts > 1.2) pts.push(p);
        }
        requestRedraw();
      } else if (g.mode === 'erase') {
        eraseAt(e, g);
      } else if (g.mode === 'pan') {
        setPan({ x: g.panStart.x + e.clientX - g.startX, y: g.panStart.y + e.clientY - g.startY });
      } else if (g.mode === 'swipe') {
        g.dx = e.clientX - g.startX;
        g.dy = e.clientY - g.startY;
      }
    },
    [normPoint, eraseAt, requestRedraw, setPan, setZoom]
  );

  const endPointer = useCallback(
    (e) => {
      const pointers = pointersRef.current;
      if (!pointers.has(e.pointerId)) return;
      pointers.delete(e.pointerId);
      try {
        containerRef.current.releasePointerCapture(e.pointerId);
      } catch {
        /* not captured */
      }
      const g = gestureRef.current;
      if (!g) return;

      if (g.mode === 'draw') {
        const s = liveStrokeRef.current;
        liveStrokeRef.current = null;
        gestureRef.current = null;
        if (s && s.points.length > 0) {
          propsRef.current.onAddStroke(propsRef.current.pageIndex, s);
        }
        requestRedraw();
      } else if (g.mode === 'pinch') {
        if (pointers.size < 2) gestureRef.current = null;
      } else if (g.mode === 'swipe') {
        const dt = performance.now() - g.t0;
        const dx = g.dx ?? 0;
        const dy = g.dy ?? 0;
        gestureRef.current = null;
        if (Math.abs(dx) > 60 && Math.abs(dy) < 60 && dt < 600) {
          if (dx < 0) propsRef.current.onNext();
          else propsRef.current.onPrev();
        } else if (Math.abs(dx) < 8 && Math.abs(dy) < 8 && dt < 250) {
          // Double-tap resets zoom.
          const now = performance.now();
          if (now - lastTapRef.current < 300) {
            setZoom(1);
            setPan({ x: 0, y: 0 }, 1);
          }
          lastTapRef.current = now;
        }
      } else {
        gestureRef.current = null;
      }
    },
    [requestRedraw, setPan, setZoom]
  );

  // Wheel zoom toward the cursor (non-passive listener so we can preventDefault).
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return undefined;
    const onWheel = (e) => {
      e.preventDefault();
      const factor = Math.exp(-e.deltaY * 0.0016);
      const z = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoomRef.current * factor));
      const rect = el.getBoundingClientRect();
      const cRel = {
        x: e.clientX - (rect.left + rect.width / 2),
        y: e.clientY - (rect.top + rect.height / 2),
      };
      const k = z / zoomRef.current;
      const p0 = panRef.current;
      setZoom(z);
      setPan({ x: cRel.x - (cRel.x - p0.x) * k, y: cRel.y - (cRel.y - p0.y) * k }, z);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [setPan, setZoom]);

  const cursor =
    tool === 'highlight' ? 'crosshair' : tool === 'erase' ? 'cell' : zoom > 1.02 ? 'grab' : 'default';

  return (
    <div
      ref={containerRef}
      className="viewer"
      style={{ touchAction: 'none', cursor }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endPointer}
      onPointerCancel={endPointer}
      onDoubleClick={() => {
        setZoom(1);
        setPan({ x: 0, y: 0 }, 1);
      }}
    >
      <div
        className={`page-wrap${deleting ? ' page-deleting' : ''}`}
        style={{
          width: displayedW,
          height: displayedH,
          transform: `translate(${pan.x}px, ${pan.y}px)`,
        }}
      >
        <canvas ref={pageCanvasRef} className="page-canvas" />
        <canvas ref={overlayRef} className="overlay-canvas" />
      </div>

      {rendering && <div className="spinner" aria-label="Rendering page" />}

      {hasPrev && (
        <button className="nav-arrow nav-prev" aria-label="Previous slide" onClick={onPrev}>
          ‹
        </button>
      )}
      {hasNext && (
        <button className="nav-arrow nav-next" aria-label="Next slide" onClick={onNext}>
          ›
        </button>
      )}

      <div className="page-indicator">
        Slide {pageIndex + 1} / {pageCount}
        {zoom > 1.02 ? ` · ${Math.round(zoom * 100)}%` : ''}
      </div>
    </div>
  );
}
