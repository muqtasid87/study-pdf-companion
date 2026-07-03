// Thumbnail cache + serialized render queue so dozens of sidebar thumbs
// don't render concurrently and spike memory.
const cache = new Map(); // `${docHash}:${pageIndex}` -> dataURL
let queue = Promise.resolve();

export function getCachedThumb(docHash, pageIndex) {
  return cache.get(`${docHash}:${pageIndex}`) ?? null;
}

export function getThumb(pdf, docHash, pageIndex, width = 150) {
  const key = `${docHash}:${pageIndex}`;
  if (cache.has(key)) return Promise.resolve(cache.get(key));
  const run = queue.then(async () => {
    if (cache.has(key)) return cache.get(key);
    const page = await pdf.getPage(pageIndex + 1);
    const vp1 = page.getViewport({ scale: 1 });
    const scale = (width * 1.5) / vp1.width;
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
    const url = canvas.toDataURL('image/jpeg', 0.7);
    cache.set(key, url);
    return url;
  });
  queue = run.catch(() => {});
  return run;
}

export function clearThumbsFor(docHash) {
  for (const key of [...cache.keys()]) {
    if (key.startsWith(`${docHash}:`)) cache.delete(key);
  }
}
