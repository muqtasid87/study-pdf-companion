import { useEffect, useRef, useState } from 'react';
import { getThumb, getCachedThumb } from '../lib/thumbs';

export default function Thumb({ pdf, docHash, pageIndex, selected, onClick, className = '' }) {
  const [src, setSrc] = useState(() => getCachedThumb(docHash, pageIndex));
  const ref = useRef(null);

  useEffect(() => {
    if (src) return undefined;
    const el = ref.current;
    if (!el) return undefined;
    let alive = true;
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          io.disconnect();
          getThumb(pdf, docHash, pageIndex).then((url) => alive && setSrc(url));
        }
      },
      { rootMargin: '300px' }
    );
    io.observe(el);
    return () => {
      alive = false;
      io.disconnect();
    };
  }, [pdf, docHash, pageIndex, src]);

  return (
    <button
      ref={ref}
      className={`thumb ${className}${selected ? ' thumb-selected' : ''}`}
      onClick={onClick}
      aria-label={`Page ${pageIndex + 1}`}
    >
      {src ? <img src={src} alt="" draggable={false} /> : <div className="thumb-placeholder" />}
      <span className="thumb-num">{pageIndex + 1}</span>
    </button>
  );
}
