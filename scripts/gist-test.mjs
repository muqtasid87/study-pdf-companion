// Tests gist auto-sync with a mocked GitHub API: device A connects,
// studies (auto-push), device B connects and receives the state.
import puppeteer from 'puppeteer-core';

const APP = 'http://localhost:4173/';
const SAMPLE = '/home/muqtasid/Desktop/pdf_reader/sample/sample-lecture.pdf';
const TOKEN = 'ghp_mock_token_123';

const results = [];
function check(name, ok, extra = '') {
  results.push(ok);
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? ` — ${extra}` : ''}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// In-memory GitHub gists API shared by both "devices".
const gists = new Map();
let nextId = 1;
const apiCalls = [];

function gistJson(g) {
  return JSON.stringify({
    id: g.id,
    description: g.description,
    files: Object.fromEntries(
      Object.entries(g.files).map(([name, content]) => [
        name,
        { filename: name, content, truncated: false, raw_url: `https://mock/${g.id}/${name}` },
      ])
    ),
  });
}

async function intercept(page) {
  await page.setRequestInterception(true);
  page.on('request', (req) => {
    const url = req.url();
    if (!url.startsWith('https://api.github.com')) return req.continue();
    const auth = req.headers()['authorization'] ?? '';
    const method = req.method();
    const path = new URL(url).pathname;
    apiCalls.push(`${method} ${path}`);
    const respond = (status, body) =>
      req.respond({
        status,
        contentType: 'application/json',
        headers: { 'access-control-allow-origin': '*' },
        body: typeof body === 'string' ? body : JSON.stringify(body),
      });
    if (method === 'OPTIONS') {
      return req.respond({
        status: 204,
        headers: {
          'access-control-allow-origin': '*',
          'access-control-allow-methods': 'GET,POST,PATCH',
          'access-control-allow-headers': 'authorization,content-type,accept,x-github-api-version',
        },
      });
    }
    if (auth !== `Bearer ${TOKEN}`) return respond(401, { message: 'Bad credentials' });
    if (method === 'GET' && path === '/gists') {
      return respond(200, `[${[...gists.values()].map(gistJson).join(',')}]`);
    }
    const idMatch = path.match(/^\/gists\/(\w+)$/);
    if (method === 'GET' && idMatch) {
      const g = gists.get(idMatch[1]);
      return g ? respond(200, gistJson(g)) : respond(404, { message: 'Not Found' });
    }
    if (method === 'POST' && path === '/gists') {
      const body = JSON.parse(req.postData());
      const g = {
        id: `g${nextId++}`,
        description: body.description,
        files: Object.fromEntries(Object.entries(body.files).map(([n, f]) => [n, f.content])),
      };
      gists.set(g.id, g);
      return respond(201, gistJson(g));
    }
    if (method === 'PATCH' && idMatch) {
      const g = gists.get(idMatch[1]);
      if (!g) return respond(404, { message: 'Not Found' });
      const body = JSON.parse(req.postData());
      for (const [n, f] of Object.entries(body.files ?? {})) g.files[n] = f.content;
      return respond(200, gistJson(g));
    }
    return respond(404, { message: 'Not Found' });
  });
}

async function connectInSettings(page, token) {
  await page.click('.sync-row button[title*="Settings"]');
  await page.waitForSelector('.modal input[type=password]');
  await page.type('.modal input[type=password]', token);
  await page.$$eval('.modal .primary-btn', (btns) =>
    btns.find((b) => b.textContent.includes('Connect')).click()
  );
  await sleep(1200);
}

const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  headless: 'new',
  args: ['--no-sandbox', '--window-size=1400,900'],
});

try {
  // ---- Device A ----
  const ctxA = await browser.createBrowserContext();
  const pageA = await ctxA.newPage();
  await pageA.setViewport({ width: 1400, height: 900 });
  await intercept(pageA);
  await pageA.goto(APP, { waitUntil: 'networkidle0' });

  // Bad token first: must fail with a readable error.
  await connectInSettings(pageA, 'wrong-token');
  const err = await pageA.$eval('.sync-error', (el) => el.textContent).catch(() => '');
  check('bad token shows readable error', err.includes('rejected the token'), err);

  await pageA.click('.modal input[type=password]');
  await pageA.keyboard.down('Control');
  await pageA.keyboard.press('a');
  await pageA.keyboard.up('Control');
  await pageA.keyboard.press('Backspace');
  await pageA.type('.modal input[type=password]', TOKEN);
  await pageA.$$eval('.modal .primary-btn', (btns) =>
    btns.find((b) => b.textContent.includes('Connect')).click()
  );
  await sleep(1500);
  check('connect creates the sync gist', gists.size === 1, `${gists.size} gist(s)`);
  await pageA.keyboard.press('Escape');

  // Study a lecture: the 5s-debounced auto-push should update the gist.
  await (await pageA.$('.dropzone input[type=file]')).uploadFile(SAMPLE);
  await pageA.waitForSelector('.modal .field input');
  await pageA.click('.modal .primary-btn');
  await pageA.waitForSelector('.page-canvas');
  await sleep(500);
  await pageA.keyboard.press('Delete');
  await sleep(7000); // > 5s debounce
  const gistData = JSON.parse([...gists.values()][0].files['study-pdf-companion-sync.json']);
  const docInGist = gistData.documents?.[0];
  check(
    'auto-push uploads studied state',
    docInGist?.deleted?.length === 1,
    `deleted pages in gist: ${JSON.stringify(docInGist?.deleted)}`
  );

  // ---- Device B ----
  const ctxB = await browser.createBrowserContext();
  const pageB = await ctxB.newPage();
  await pageB.setViewport({ width: 1400, height: 900 });
  await intercept(pageB);
  await pageB.goto(APP, { waitUntil: 'networkidle0' });
  check('device B starts empty', (await pageB.$$('.doc-card')).length === 0);

  await connectInSettings(pageB, TOKEN);
  await pageB.keyboard.press('Escape');
  await sleep(800);
  const cards = await pageB.$$('.doc-card');
  check('device B receives lecture on connect', cards.length === 1);
  const cardMeta = await pageB.$eval('.doc-card .doc-meta', (el) => el.textContent).catch(() => '');
  check('device B shows synced progress', cardMeta.includes('11 of 12'), cardMeta.trim());

  const statusText = await pageB.$eval('.sync-status', (el) => el.textContent).catch(() => '');
  check('sync status shown on home', statusText.includes('synced'), statusText);

  // Device B deletes more via re-picked file; device A should get it on Sync now.
  await pageB.click('.doc-card');
  await sleep(400);
  const repick = await pageB.$('input[type=file][accept*="pdf"]');
  await repick.uploadFile(SAMPLE);
  await pageB.waitForSelector('.page-canvas');
  await sleep(600);
  await pageB.keyboard.press('Delete');
  await sleep(7000);

  // Device A: back to home + Sync now.
  await pageA.click('[title="Home (recent documents)"]');
  await pageA.waitForSelector('.sync-row');
  await sleep(300);
  await pageA.click('.sync-row button[title*="Pull + push"]');
  await sleep(1500);
  const metaA = await pageA.$eval('.doc-card .doc-meta', (el) => el.textContent);
  check('device A pulls device B changes', metaA.includes('10 of 12'), metaA.trim());

  check(
    'no plaintext token in synced payload',
    ![...gists.values()].some((g) => JSON.stringify(g.files).includes(TOKEN))
  );
} finally {
  await browser.close();
}

const passed = results.filter(Boolean).length;
console.log(`\n${passed}/${results.length} checks passed`);
process.exit(passed === results.length ? 0 : 1);
