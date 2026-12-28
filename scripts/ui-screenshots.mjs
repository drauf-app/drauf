#!/usr/bin/env node
// UI screenshots at iPhone size, light and dark, for checking web changes in a
// real browser (jsdom tests cannot see missing or broken CSS).
//
//   pnpm build                                   # server dist + web dist
//   node scripts/ui-screenshots.mjs capture <name>
//   node scripts/ui-screenshots.mjs compare <nameA> <nameB>
//
// `capture` starts the built server on a throwaway database with demo data,
// drives headless Chrome through four screens and writes PNGs to
// screenshots/<name>/. It also reports requests to other hosts, CSP
// violations and console errors. `compare` diffs two captures pixel by
// pixel and prints the region of every difference.
//
// Chrome: set CHROME_PATH if it is not found automatically.
import { execFileSync, spawn } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const OUT = join(ROOT, 'screenshots');
const PORT = Number(process.env.SCREENSHOT_PORT ?? 3100);
const DEBUG_PORT = PORT + 1;
const BASE = `http://127.0.0.1:${PORT}`;
const SECRET = 'screenshots-only-secret-0123456789abcdef';
const PASSWORD = 'screenshots-password-1';
const SCREENS = [
  '1-list',
  '2-store-menu',
  '3-editor',
  '4-drawer',
  '5-actions-menu',
  '6-members',
  '7-tiles',
  '8-suggestions',
  '9-menu',
  '10-lists',
  '11-plan',
  '12-plan-editor',
  '13-stores',
  '14-store-dialog',
  '15-icon-picker',
  '16-catalog',
  '17-import',
  '18-stats',
  '19-settings',
  '20-profile',
  '21-list-print',
  '22-plan-print',
  '23-login',
];
const SCHEMES = ['light', 'dark'];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ];
  const found = candidates.find((path) => path !== undefined && existsSync(path));
  if (found === undefined) throw new Error('Chrome not found; set CHROME_PATH');
  return found;
}

// Never leave a server or Chrome behind, also when a step fails.
const children = new Set();
const killAll = () => {
  for (const child of children) child.kill();
};
process.on('exit', killAll);
for (const event of ['uncaughtException', 'unhandledRejection']) {
  process.on(event, (err) => {
    console.error(err);
    killAll();
    process.exit(1);
  });
}

function track(child) {
  children.add(child);
  child.on('exit', () => children.delete(child));
  return child;
}

async function waitFor(fn, what, timeoutMs = 15_000) {
  const start = Date.now();
  for (;;) {
    try {
      const value = await fn();
      if (value) return value;
    } catch {}
    if (Date.now() - start > timeoutMs) throw new Error(`timeout waiting for ${what}`);
    await sleep(150);
  }
}

// ---------- Chrome DevTools protocol ----------
async function startChrome(profileDir) {
  const chrome = track(
    spawn(
      findChrome(),
      [
        '--headless=new',
        `--user-data-dir=${profileDir}`,
        `--remote-debugging-port=${DEBUG_PORT}`,
        '--no-first-run',
        '--no-default-browser-check',
        '--hide-scrollbars',
        'about:blank',
      ],
      { stdio: 'ignore' },
    ),
  );
  const version = await waitFor(
    () => fetch(`http://127.0.0.1:${DEBUG_PORT}/json/version`).then((r) => r.json()),
    'chrome',
  );
  const ws = new WebSocket(version.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r, { once: true }));
  let nextId = 1;
  const pending = new Map();
  const listeners = new Set();
  ws.addEventListener('message', (event) => {
    const msg = JSON.parse(event.data);
    if (msg.id !== undefined && pending.has(msg.id)) {
      const { ok, fail } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) fail(new Error(JSON.stringify(msg.error)));
      else ok(msg.result);
    } else if (msg.method) {
      for (const listener of listeners) listener(msg);
    }
  });
  const send = (method, params = {}, sessionId) =>
    new Promise((ok, fail) => {
      const id = nextId++;
      pending.set(id, { ok, fail });
      ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  async function openPage() {
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const s = (method, params) => send(method, params, sessionId);
    const on = (fn) => {
      const listener = (msg) => msg.sessionId === sessionId && fn(msg);
      listeners.add(listener);
    };
    const evaluate = async (expression) => {
      const { result, exceptionDetails } = await s('Runtime.evaluate', {
        expression,
        awaitPromise: true,
        returnByValue: true,
      });
      if (exceptionDetails)
        throw new Error(exceptionDetails.exception?.description ?? 'eval failed');
      return result.value;
    };
    return { s, on, evaluate, close: () => send('Target.closeTarget', { targetId }) };
  }
  async function stop() {
    ws.close();
    const exited = new Promise((r) => chrome.once('exit', r));
    chrome.kill();
    await exited;
  }
  return { openPage, stop };
}

// ---------- capture ----------
function startServer(dataDir) {
  return track(
    spawn('node', ['dist/index.js'], {
      cwd: join(ROOT, 'apps/server'),
      env: {
        ...process.env,
        PORT: String(PORT),
        HOST: '127.0.0.1',
        AUTH_SECRET: SECRET,
        DATA_DIR: dataDir,
        WEB_DIR: join(ROOT, 'apps/web/dist'),
        LOG_LEVEL: 'warn',
      },
      stdio: 'ignore',
    }),
  );
}

async function api(token, method, path, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: {
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${await res.text()}`);
  return res.status === 204 ? undefined : res.json();
}

/** Demo household: two stores, one list with items bound to them. */
async function seed(dataDir) {
  const server = startServer(dataDir);
  await waitFor(() => fetch(`${BASE}/healthz`).then((r) => r.ok), 'server');
  execFileSync('node', ['dist/cli/create-user.js', '--admin', 'demo'], {
    cwd: join(ROOT, 'apps/server'),
    input: `${PASSWORD}\n`,
    env: { ...process.env, AUTH_SECRET: SECRET, DATA_DIR: dataDir },
  });
  const { accessToken: t, user: me } = await api(null, 'POST', '/api/auth/login', {
    username: 'demo',
    password: PASSWORD,
  });
  const market = await api(t, 'POST', '/api/stores', { name: 'Markt' });
  const organic = await api(t, 'POST', '/api/stores', { name: 'Bioladen' });
  const list = await api(t, 'POST', '/api/lists', { name: 'Wocheneinkauf' });
  await api(t, 'PATCH', `/api/lists/${list.id}`, { defaultStoreId: market.id });
  const add = (body) => api(t, 'POST', `/api/lists/${list.id}/entries`, body);
  const patch = (id, body) => api(t, 'PATCH', `/api/lists/${list.id}/entries/${id}`, body);
  await add({ name: 'Milch', quantity: 1, unit: 'l' });
  await add({ name: 'Äpfel', count: 6 });
  await add({ name: 'Nudeln', quantity: 500, unit: 'g', variant: 'Fusilli' });
  await add({ name: 'Brot' });
  await add({ name: 'Veganes Hack', storeId: market.id });
  await add({ name: 'Tofu', storeId: organic.id });
  await add({ name: 'Klopapier', count: 2, storeId: organic.id });
  // Store set once, nothing remembered: the editor offers "merken".
  const butter = await add({ name: 'Butter' });
  await patch(butter.id, { storeId: organic.id });
  // Remembered at the market; added again in the drawer screen.
  const flour = await add({ name: 'Mehl', quantity: 1, unit: 'kg' });
  await patch(flour.id, { storeId: market.id, rememberStore: true });
  await api(t, 'DELETE', `/api/lists/${list.id}/entries/${flour.id}`);
  // A second list for the overview, with its own icon and colour.
  await api(t, 'POST', '/api/lists', { name: 'Geschenke', icon: '🎁', color: '#db2777' });
  // Two meals this week (local dates, like the plan page).
  const day = (offset) => {
    const d = new Date();
    d.setDate(d.getDate() + offset);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  await api(t, 'POST', '/api/plan/entries', { date: day(0), text: 'Lasagne', cookId: me.id });
  await api(t, 'POST', '/api/plan/entries', { date: day(1), text: 'Gemüsecurry' });
  server.kill();
  await sleep(500);
  return list.id;
}

async function capture(name) {
  for (const required of ['apps/server/dist/index.js', 'apps/web/dist/index.html']) {
    if (!existsSync(join(ROOT, required))) throw new Error(`missing ${required}; run pnpm build`);
  }
  const outDir = join(OUT, name);
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });
  const work = mkdtempSync(join(tmpdir(), 'drauf-screenshots-'));
  const template = join(work, 'template');
  mkdirSync(template);
  const listId = await seed(template);
  const chrome = await startChrome(join(work, 'chrome'));
  const report = {};

  for (const scheme of SCHEMES) {
    const dataDir = join(work, `data-${scheme}`);
    cpSync(template, dataDir, { recursive: true });
    const server = startServer(dataDir);
    await waitFor(() => fetch(`${BASE}/healthz`).then((r) => r.ok), 'server');
    const page = await chrome.openPage();
    const { s, evaluate } = page;
    const external = [];
    const consoleIssues = [];
    page.on((msg) => {
      if (msg.method === 'Network.requestWillBeSent') {
        const url = msg.params.request.url;
        if (!/^(http:\/\/127\.0\.0\.1:\d+|data:|blob:)/.test(url)) external.push(url);
      }
      if (
        msg.method === 'Runtime.consoleAPICalled' &&
        ['error', 'warning'].includes(msg.params.type)
      ) {
        consoleIssues.push(msg.params.args.map((a) => a.value ?? a.description ?? '').join(' '));
      }
    });
    await s('Page.enable');
    await s('Runtime.enable');
    await s('Network.enable');
    // Pin what varies between runs: the avatar colour (from the random user
    // id) and the blinking text cursor.
    await s('Page.addScriptToEvaluateOnNewDocument', {
      source: `window.__csp = [];
        document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(e.violatedDirective + ' ' + e.blockedURI));
        document.addEventListener('DOMContentLoaded', () => {
          const style = document.createElement('style');
          style.textContent = '.avatar { background-color: hsl(150 45% 42%) !important; } * { caret-color: transparent !important; }';
          document.head.append(style);
        });`,
    });
    await s('Emulation.setDeviceMetricsOverride', {
      width: 390,
      height: 844,
      deviceScaleFactor: 2,
      mobile: true,
    });
    await s('Emulation.setEmulatedMedia', {
      features: [
        { name: 'prefers-color-scheme', value: scheme },
        { name: 'prefers-reduced-motion', value: 'reduce' },
      ],
    });

    const navigate = async (path) => {
      await s('Page.navigate', { url: BASE + path });
      await waitFor(() => evaluate('document.readyState === "complete"'), `load ${path}`);
    };
    const mouse = async (type, x, y) =>
      s('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
    const shot = async (screen) => {
      // Park the pointer so no hover state lands in the image.
      await mouse('mouseMoved', 1, 843);
      await sleep(500);
      const { data } = await s('Page.captureScreenshot', { format: 'png' });
      writeFileSync(join(outDir, `${scheme}-${screen}.png`), Buffer.from(data, 'base64'));
    };
    // Real pointer events at the element's centre (menus open on pointerdown).
    const clickAt = async (selectorExpr, what) => {
      const point = await waitFor(
        () =>
          evaluate(`(() => {
            const el = ${selectorExpr};
            if (!el) return null;
            el.scrollIntoView({ block: 'center' });
            const r = el.getBoundingClientRect();
            return r.width ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null;
          })()`),
        what,
      );
      for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
        await mouse(type, point.x, point.y);
      }
    };
    const byLabelPrefix = (prefix) =>
      `[...document.querySelectorAll('[aria-label]')].find((el) => el.getAttribute('aria-label').startsWith(${JSON.stringify(prefix)}))`;
    const byText = (text, root) =>
      `[...${root}.querySelectorAll('button, [role=menuitemradio], [role=option], label, span, a')].filter((el) => el.textContent.trim() === ${JSON.stringify(text)}).sort((a, b) => a.textContent.length - b.textContent.length).pop()`;
    const drawer = "(document.querySelector('[data-quick-add]') ?? document)";

    // Signed in like a returning visitor: the app restores its session from
    // the stored refresh token.
    await navigate('/login');
    await evaluate(`fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ username: 'demo', password: ${JSON.stringify(PASSWORD)} }),
      }).then((r) => r.json()).then((p) => localStorage.setItem('drauf.refresh-token', p.refreshToken))`);

    await navigate(`/lists/${listId}`);
    await waitFor(() => evaluate(`document.body.textContent.includes('Für andere Läden')`), 'list');
    await shot('1-list');

    await clickAt(byLabelPrefix('Laden:'), 'store menu trigger');
    await waitFor(() => evaluate(`!!document.querySelector('[role=menu]')`), 'store menu');
    await shot('2-store-menu');
    await s('Input.dispatchKeyEvent', {
      type: 'keyDown',
      key: 'Escape',
      code: 'Escape',
      windowsVirtualKeyCode: 27,
    });
    await s('Input.dispatchKeyEvent', {
      type: 'keyUp',
      key: 'Escape',
      code: 'Escape',
      windowsVirtualKeyCode: 27,
    });
    await sleep(300);

    await clickAt(byLabelPrefix('Bearbeiten: Butter'), 'edit Butter');
    await waitFor(
      () => evaluate(`document.body.textContent.includes('Für dieses Produkt merken')`),
      'editor',
    );
    await evaluate(
      `document.querySelector('form')?.scrollIntoView({ block: 'start' }); window.scrollBy(0, -60)`,
    );
    await shot('3-editor');

    await navigate(`/lists/${listId}`);
    await clickAt(`document.querySelector('[aria-label="Was brauchst du?"]')`, 'quick add');
    await s('Input.insertText', { text: 'Mehl' });
    await clickAt(
      `[...document.querySelectorAll('[role=option]')].find((el) => el.textContent.includes('Mehl'))`,
      'Mehl suggestion',
    );
    await clickAt(byText('Bioladen', drawer), 'store chip');
    await waitFor(
      () => evaluate(`document.body.textContent.includes('Nur dieses Mal')`),
      'one-off pill',
    );
    await shot('4-drawer');

    await navigate(`/lists/${listId}`);
    await clickAt(byLabelPrefix('Aktionen'), 'actions menu trigger');
    await waitFor(() => evaluate(`!!document.querySelector('[role=menu]')`), 'actions menu');
    await shot('5-actions-menu');
    await clickAt(
      `[...document.querySelectorAll('[role=menuitem]')].find((el) => el.textContent.trim() === 'Mitglieder')`,
      'members item',
    );
    await waitFor(() => evaluate(`!document.querySelector('[role=menu]')`), 'menu closed');
    await shot('6-members');

    await clickAt(byLabelPrefix('Als Kacheln'), 'tile view');
    await shot('7-tiles');
    // The view choice is stored; the next scheme starts in rows again.
    await evaluate(`localStorage.removeItem('drauf.list-view')`);

    await navigate(`/lists/${listId}`);
    await clickAt(`document.querySelector('[aria-label="Was brauchst du?"]')`, 'quick add');
    await s('Input.insertText', { text: 'Nu' });
    await waitFor(
      () => evaluate(`document.querySelectorAll('[role=option]').length > 1`),
      'suggestion tiles',
    );
    await shot('8-suggestions');

    await navigate(`/lists/${listId}`);
    await clickAt(`document.querySelector('[aria-label="Menü"]')`, 'page menu');
    await waitFor(() => evaluate(`!!document.querySelector('[role=menu]')`), 'header menu');
    await shot('9-menu');

    await navigate('/');
    await waitFor(() => evaluate(`document.body.textContent.includes('Geschenke')`), 'lists');
    await shot('10-lists');

    await navigate('/plan');
    await waitFor(() => evaluate(`document.body.textContent.includes('Lasagne')`), 'plan');
    await shot('11-plan');
    await clickAt(byText('Lasagne', 'document'), 'plan entry');
    await waitFor(() => evaluate(`!!document.querySelector('[role=dialog]')`), 'plan editor');
    await shot('12-plan-editor');

    await navigate('/stores');
    await waitFor(() => evaluate(`document.body.textContent.includes('Kategorien')`), 'stores');
    await shot('13-stores');
    await clickAt(byLabelPrefix('Bearbeiten: Markt'), 'edit store');
    await waitFor(() => evaluate(`!!document.querySelector('[role=dialog]')`), 'store dialog');
    await shot('14-store-dialog');

    await navigate('/stores');
    await waitFor(() => evaluate(`document.body.textContent.includes('Kategorien')`), 'stores');
    await evaluate(`${byLabelPrefix('Icon wählen:')}.scrollIntoView({ block: 'center' })`);
    await clickAt(byLabelPrefix('Icon wählen:'), 'category icon picker');
    await waitFor(
      () => evaluate(`!!document.querySelector('[aria-label="Icon suchen …"]')`),
      'icon grid',
    );
    await shot('15-icon-picker');

    // The remaining pages: loaded once a heading shows and "Lädt …" is gone.
    const pageShot = async (path, name) => {
      await navigate(path);
      await waitFor(
        () =>
          evaluate(
            `!!document.querySelector('h1, h2') && !document.body.textContent.includes('Lädt')`,
          ),
        name,
      );
      await sleep(400);
      await shot(name);
    };
    await pageShot('/settings/items', '16-catalog');
    await pageShot('/import', '17-import');
    await pageShot('/stats', '18-stats');
    await pageShot('/settings', '19-settings');
    await pageShot('/profile', '20-profile');
    await pageShot(`/lists/${listId}/print`, '21-list-print');
    await pageShot('/plan/print', '22-plan-print');
    // Signed out: the refresh token goes, the app lands on the login page.
    await evaluate(`localStorage.removeItem('drauf.refresh-token')`);
    await pageShot('/login', '23-login');

    report[scheme] = {
      externalRequests: external,
      cspViolations: await evaluate('window.__csp'),
      consoleErrorsAndWarnings: consoleIssues,
    };
    await page.close();
    server.kill();
    await sleep(500);
  }

  await chrome.stop();
  rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  writeFileSync(join(outDir, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
  const issues = Object.values(report).flatMap((r) => [
    ...r.externalRequests,
    ...r.cspViolations,
    ...r.consoleErrorsAndWarnings,
  ]);
  console.log(`screenshots/${name}: ${SCREENS.length * SCHEMES.length} screenshots`);
  console.log(
    issues.length === 0
      ? 'no external requests, CSP violations or console errors'
      : issues.join('\n'),
  );
  return issues.length === 0;
}

// ---------- compare ----------
async function compare(a, b) {
  const work = mkdtempSync(join(tmpdir(), 'drauf-compare-'));
  const chrome = await startChrome(join(work, 'chrome'));
  const page = await chrome.openPage();
  let differing = 0;
  for (const file of readdirSync(join(OUT, a)).filter((f) => f.endsWith('.png'))) {
    const left = join(OUT, a, file);
    const right = join(OUT, b, file);
    if (!existsSync(right)) {
      console.log(`missing   ${file} in ${b}`);
      differing += 1;
      continue;
    }
    const toUrl = (path) => `data:image/png;base64,${readFileSync(path).toString('base64')}`;
    const result = await page.evaluate(`(async () => {
      const load = (src) => new Promise((ok) => { const img = new Image(); img.onload = () => ok(img); img.src = src; });
      const [p, q] = await Promise.all([load(${JSON.stringify(toUrl(left))}), load(${JSON.stringify(toUrl(right))})]);
      if (p.width !== q.width || p.height !== q.height) return { sizeMismatch: true };
      const pixels = (img) => { const c = document.createElement('canvas'); c.width = img.width; c.height = img.height; const x = c.getContext('2d'); x.drawImage(img, 0, 0); return x.getImageData(0, 0, img.width, img.height).data; };
      const d1 = pixels(p), d2 = pixels(q);
      let count = 0, minX = Infinity, minY = Infinity, maxX = -1, maxY = -1;
      for (let i = 0; i < d1.length; i += 4) {
        if (Math.abs(d1[i] - d2[i]) + Math.abs(d1[i + 1] - d2[i + 1]) + Math.abs(d1[i + 2] - d2[i + 2]) > 12) {
          const n = i / 4, x = n % p.width, y = Math.floor(n / p.width);
          count++; minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
        }
      }
      return { count, box: count ? [minX / 2, minY / 2, maxX / 2, maxY / 2] : null };
    })()`);
    if (result.sizeMismatch) {
      console.log(`DIFFERS   ${file}: different size`);
      differing += 1;
    } else if (result.count === 0) {
      console.log(`identical ${file}`);
    } else {
      const [x1, y1, x2, y2] = result.box;
      console.log(
        `DIFFERS   ${file}: ${result.count} pixels in x ${x1}–${x2}, y ${y1}–${y2} (CSS px)`,
      );
      differing += 1;
    }
  }
  await page.close();
  await chrome.stop();
  rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  console.log(differing === 0 ? 'no visual differences' : `${differing} screenshot(s) differ`);
  return differing === 0;
}

const [command, first, second] = process.argv.slice(2);
let ok;
if (command === 'capture' && first) ok = await capture(first);
else if (command === 'compare' && first && second) ok = await compare(first, second);
else {
  console.error('usage: ui-screenshots.mjs capture <name> | compare <nameA> <nameB>');
  process.exit(2);
}
process.exit(ok ? 0 : 1);
