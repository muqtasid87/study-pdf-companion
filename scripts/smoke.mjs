// End-to-end smoke test of Study PDF Companion via headless Chrome.
import puppeteer from 'puppeteer-core';

const APP = 'http://localhost:4173/';
const SAMPLE = '/home/muqtasid/Desktop/pdf_reader/sample/sample-lecture.pdf';
const SHOT_DIR = process.env.SHOT_DIR ?? '.';

const results = [];
function check(name, ok, extra = '') {
  results.push({ name, ok, extra });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? ` — ${extra}` : ''}`);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  headless: 'new',
  args: ['--no-sandbox', '--window-size=1400,900'],
});

try {
  const context = browser.defaultBrowserContext();
  await context.overridePermissions(APP, ['clipboard-read', 'clipboard-write', 'clipboard-sanitized-write']);
  const page = await browser.newPage();
  await page.setViewport({ width: 1400, height: 900 });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));

  await page.goto(APP, { waitUntil: 'networkidle0' });
  check('home screen loads', !!(await page.$('.dropzone')));

  // Open sample PDF via the hidden file input inside the dropzone.
  const input = await page.$('.dropzone input[type=file]');
  await input.uploadFile(SAMPLE);

  // Setup modal should appear for a new document.
  await page.waitForSelector('.modal', { timeout: 10000 });
  check('setup modal appears', true);
  const fields = await page.$$('.modal .field input');
  for (const [i, val] of [[0, 'Advanced ML'], [1, 'Lecture 3 — Kernels']]) {
    await fields[i].click();
    await page.keyboard.down('Control');
    await page.keyboard.press('a');
    await page.keyboard.up('Control');
    await page.keyboard.press('Backspace');
    await fields[i].type(val);
  }
  await page.click('.modal .primary-btn');
  await page.waitForSelector('.page-canvas', { timeout: 10000 });
  await sleep(1200);

  // Canvas actually rendered content?
  const canvasHasInk = await page.evaluate(() => {
    const c = document.querySelector('.page-canvas');
    if (!c || c.width < 10) return false;
    const d = c.getContext('2d').getImageData(0, 0, c.width, Math.min(c.height, 200)).data;
    let dark = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] < 200) dark++;
    return dark > 500;
  });
  check('page renders visible content', canvasHasInk);

  const indicator = () => page.$eval('.page-indicator', (el) => el.textContent);
  check('starts on slide 1', (await indicator()).includes('Slide 1 / 12'), await indicator());

  // Keyboard navigation.
  await page.keyboard.press('ArrowRight');
  await sleep(400);
  check('ArrowRight advances', (await indicator()).includes('Slide 2 / 12'), await indicator());
  await page.keyboard.press(' ');
  await sleep(400);
  check('Space advances', (await indicator()).includes('Slide 3 / 12'), await indicator());
  await page.keyboard.press('ArrowLeft');
  await sleep(400);
  check('ArrowLeft goes back', (await indicator()).includes('Slide 2 / 12'), await indicator());

  // Sidebar count.
  const header = () => page.$eval('.sidebar .panel-header', (el) => el.textContent.trim());
  check('sidebar shows 12 of 12', (await header()).includes('12 of 12'), await header());

  // Delete current slide (slide 2) -> tray auto-opens, advance to slide 3.
  await page.keyboard.press('Delete');
  await sleep(600);
  check('delete removes page from remaining', (await header()).includes('11 of 12'), await header());
  check('delete advances to next slide', (await indicator()).includes('Slide 3 / 12'), await indicator());
  check('tray auto-opens on first delete', !!(await page.$('.tray.open')));
  const trayCount = await page.$$eval('.tray .tray-thumb', (els) => els.length);
  check('deleted page shows in tray', trayCount === 1, `tray has ${trayCount}`);

  // Undo restores the page and returns to it.
  await page.keyboard.down('Control');
  await page.keyboard.press('z');
  await page.keyboard.up('Control');
  await sleep(500);
  check('undo restores deleted page', (await header()).includes('12 of 12'), await header());
  check('undo returns to restored slide', (await indicator()).includes('Slide 2 / 12'), await indicator());

  // Redo re-deletes.
  await page.keyboard.down('Control');
  await page.keyboard.down('Shift');
  await page.keyboard.press('z');
  await page.keyboard.up('Shift');
  await page.keyboard.up('Control');
  await sleep(500);
  check('redo re-deletes page', (await header()).includes('11 of 12'), await header());

  // Highlighter: toggle with H, draw a stroke with the mouse.
  await page.keyboard.press('h');
  await sleep(200);
  const rect = await page.$eval('.overlay-canvas', (el) => {
    const r = el.getBoundingClientRect();
    return { x: r.left, y: r.top, w: r.width, h: r.height };
  });
  await page.mouse.move(rect.x + rect.w * 0.2, rect.y + rect.h * 0.4);
  await page.mouse.down();
  for (let i = 0; i <= 10; i++) {
    await page.mouse.move(rect.x + rect.w * (0.2 + 0.05 * i), rect.y + rect.h * 0.4, { steps: 2 });
  }
  await page.mouse.up();
  await sleep(400);
  const overlayHasInk = await page.evaluate(() => {
    const c = document.querySelector('.overlay-canvas');
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    for (let i = 3; i < d.length; i += 4) if (d[i] > 0) return true;
    return false;
  });
  check('highlight stroke drawn on overlay', overlayHasInk);

  // Undo removes the stroke.
  await page.keyboard.down('Control');
  await page.keyboard.press('z');
  await page.keyboard.up('Control');
  await sleep(400);
  const overlayEmpty = await page.evaluate(() => {
    const c = document.querySelector('.overlay-canvas');
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    for (let i = 3; i < d.length; i += 4) if (d[i] > 0) return false;
    return true;
  });
  check('undo removes stroke', overlayEmpty);
  // Redo it back for persistence testing.
  await page.keyboard.down('Control');
  await page.keyboard.press('y');
  await page.keyboard.up('Control');
  await sleep(300);
  await page.keyboard.press('h'); // highlighter off

  // Copy slide for AI (C) — clipboard should hold an image + text.
  await page.keyboard.press('c');
  await sleep(1500);
  const clip = await page.evaluate(async () => {
    try {
      const items = await navigator.clipboard.read();
      return items.flatMap((i) => i.types);
    } catch (e) {
      return ['ERR:' + e.message];
    }
  });
  check(
    'copy-for-AI puts image+text on clipboard',
    clip.includes('image/png') && clip.includes('text/plain'),
    JSON.stringify(clip)
  );
  const clipText = await page.evaluate(async () => {
    try {
      return await navigator.clipboard.readText();
    } catch {
      return '';
    }
  });
  check(
    'clipboard text has caption + slide text',
    clipText.includes('Advanced ML') && clipText.includes('slide 3 of 12') && clipText.includes('Feature Maps'),
    clipText.slice(0, 90).replace(/\n/g, ' | ')
  );

  // Session prompt copy.
  await page.click('[title*="session prompt"]');
  await sleep(600);
  const promptText = await page.evaluate(() => navigator.clipboard.readText());
  check(
    'session prompt interpolates names',
    promptText.includes('"Lecture 3 — Kernels"') && promptText.includes('"Advanced ML"'),
    promptText.slice(0, 80)
  );

  // Export: capture the download.
  const cdp = await page.createCDPSession();
  await cdp.send('Browser.setDownloadBehavior', {
    behavior: 'allow',
    downloadPath: process.env.SHOT_DIR ?? '.',
    eventsEnabled: true,
  });
  const downloadDone = new Promise((resolve) => {
    cdp.on('Browser.downloadProgress', (e) => e.state === 'completed' && resolve(e));
    setTimeout(() => resolve(null), 15000);
  });
  await page.click('[title*="Export"]');
  const dl = await downloadDone;
  check('export downloads a PDF', !!dl, dl ? 'download completed' : 'timed out');

  // Restore from tray by clicking the thumbnail.
  const trayThumb = await page.$('.tray .tray-thumb');
  if (trayThumb) {
    await trayThumb.click();
    await sleep(500);
    check('tray click restores page', (await header()).includes('12 of 12'), await header());
  } else {
    check('tray click restores page', false, 'no tray thumb found');
  }

  await page.screenshot({ path: `${SHOT_DIR}/app-viewer.png` });

  // Persistence: reload, reopen from recents (file was cached), state intact.
  await page.reload({ waitUntil: 'networkidle0' });
  await page.waitForSelector('.doc-card', { timeout: 8000 });
  const cardMeta = await page.$eval('.doc-card .doc-meta', (el) => el.textContent);
  check('recent doc listed with stored copy', cardMeta.includes('stored'), cardMeta.trim());
  await page.click('.doc-card');
  await page.waitForSelector('.page-canvas', { timeout: 10000 });
  await sleep(1200);
  const header2 = await page.$eval('.sidebar .panel-header', (el) => el.textContent.trim());
  check('reopen restores page states', header2.includes('12 of 12'), header2);
  // Tray-restore of page 2 navigated there, so last-viewed should be slide 2.
  const indicatorReopen = await page.$eval('.page-indicator', (el) => el.textContent);
  check('reopen restores last viewed page', indicatorReopen.includes('Slide 2 / 12'), indicatorReopen);
  // The stroke lives on slide 3 — navigate to it before checking the overlay.
  await page.keyboard.press('ArrowRight');
  await sleep(800);
  const strokeRestored = await page.evaluate(() => {
    const c = document.querySelector('.overlay-canvas');
    if (!c) return false;
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    for (let i = 3; i < d.length; i += 4) if (d[i] > 0) return true;
    return false;
  });
  check('reopen restores highlight strokes', strokeRestored);

  await page.screenshot({ path: `${SHOT_DIR}/app-reopened.png` });

  check('no page JS errors', errors.length === 0, errors.slice(0, 3).join(' ;; '));
} finally {
  await browser.close();
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length ? 1 : 0);
