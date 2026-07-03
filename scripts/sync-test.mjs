// Tests cross-device sync: device A (context 1) studies + exports,
// device B (fresh incognito context) imports + re-picks the PDF.
import puppeteer from 'puppeteer-core';

const APP = 'http://localhost:4173/';
const SAMPLE = '/home/muqtasid/Desktop/pdf_reader/sample/sample-lecture.pdf';
const DL = process.env.PWD;

const results = [];
function check(name, ok, extra = '') {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? ` — ${extra}` : ''}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  headless: 'new',
  args: ['--no-sandbox', '--window-size=1400,900'],
});

try {
  // ---- Device A: study, then export progress ----
  const pageA = await browser.newPage();
  await pageA.setViewport({ width: 1400, height: 900 });
  await pageA.goto(APP, { waitUntil: 'networkidle0' });
  await (await pageA.$('.dropzone input[type=file]')).uploadFile(SAMPLE);
  await pageA.waitForSelector('.modal .field input');
  const fields = await pageA.$$('.modal .field input');
  await fields[0].type('Advanced ML');
  await pageA.click('.modal .primary-btn');
  await pageA.waitForSelector('.page-canvas');
  await sleep(800);

  // Delete two slides, draw one highlight.
  await pageA.keyboard.press('Delete');
  await sleep(400);
  await pageA.keyboard.press('Delete');
  await sleep(400);
  await pageA.keyboard.press('h');
  const rect = await pageA.$eval('.overlay-canvas', (el) => {
    const r = el.getBoundingClientRect();
    return { x: r.left, y: r.top, w: r.width, h: r.height };
  });
  await pageA.mouse.move(rect.x + rect.w * 0.3, rect.y + rect.h * 0.3);
  await pageA.mouse.down();
  await pageA.mouse.move(rect.x + rect.w * 0.6, rect.y + rect.h * 0.3, { steps: 8 });
  await pageA.mouse.up();
  await sleep(700); // let the debounced persistence flush
  const headerA = await pageA.$eval('.sidebar .panel-header', (el) => el.textContent.trim());
  check('device A has studied state', headerA.includes('10 of 12'), headerA);

  const cdp = await pageA.createCDPSession();
  await cdp.send('Browser.setDownloadBehavior', {
    behavior: 'allow',
    downloadPath: DL,
    eventsEnabled: true,
  });
  let syncFileName = null;
  const dlDone = new Promise((resolve) => {
    cdp.on('Browser.downloadWillBegin', (e) => (syncFileName = e.suggestedFilename));
    cdp.on('Browser.downloadProgress', (e) => e.state === 'completed' && resolve(e));
    setTimeout(() => resolve(null), 10000);
  });
  await pageA.click('[title="Home (recent documents)"]');
  await pageA.waitForSelector('.sync-row');
  await pageA.click('.sync-row button'); // first button = export
  const dl = await dlDone;
  check('export downloads sync file', !!dl && !!syncFileName, syncFileName ?? 'timeout');

  // ---- Device B: fresh profile, import, re-pick PDF ----
  const ctxB = await browser.createBrowserContext();
  const pageB = await ctxB.newPage();
  await pageB.setViewport({ width: 1400, height: 900 });
  await pageB.goto(APP, { waitUntil: 'networkidle0' });
  const before = await pageB.$$('.doc-card');
  check('device B starts empty', before.length === 0);

  const importInput = await pageB.$('.sync-row input[type=file]');
  await importInput.uploadFile(`${DL}/${syncFileName}`);
  await sleep(800);
  const toast = await pageB.$eval('.toast', (el) => el.textContent).catch(() => '');
  check('import reports 1 lecture added', toast.includes('1 added'), toast);

  const card = await pageB.waitForSelector('.doc-card');
  const cardMeta = await pageB.$eval('.doc-card .doc-meta', (el) => el.textContent);
  check(
    'imported doc shows progress + needs re-pick',
    cardMeta.includes('10 of 12') && cardMeta.includes('re-pick'),
    cardMeta.trim()
  );

  // Open it: app prompts for the file; feed it the same PDF (hash must match).
  await card.click();
  await sleep(400);
  const repick = await pageB.$('input[type=file][accept*="pdf"]');
  await repick.uploadFile(SAMPLE);
  await pageB.waitForSelector('.page-canvas', { timeout: 10000 });
  await sleep(1000);
  const headerB = await pageB.$eval('.sidebar .panel-header', (el) => el.textContent.trim());
  check('device B restores deletions via hash match', headerB.includes('10 of 12'), headerB);

  // The highlight was on slide 1 (the first slide studied) — navigate there.
  await pageB.$$eval('.sidebar .thumb', (els) => els[0].click());
  await sleep(900);
  const inkB = await pageB.evaluate(() => {
    const c = document.querySelector('.overlay-canvas');
    if (!c) return false;
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    for (let i = 3; i < d.length; i += 4) if (d[i] > 0) return true;
    return false;
  });
  check('device B restores highlight strokes', inkB);

  // Re-import the same file: everything should be "kept" (not older-overwrites).
  await pageB.click('[title="Home (recent documents)"]');
  await pageB.waitForSelector('.sync-row input[type=file]');
  await (await pageB.$('.sync-row input[type=file]')).uploadFile(`${DL}/${syncFileName}`);
  await sleep(800);
  const toast2 = await pageB.$eval('.toast', (el) => el.textContent).catch(() => '');
  check('re-import keeps newer local state', toast2.includes('1 kept'), toast2);
} finally {
  await browser.close();
}

const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} checks passed`);
process.exit(passed === results.length ? 0 : 1);
