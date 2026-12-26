/* global caches, document, getComputedStyle, window, location */
// Kjør eksplisitt fra prosjektroten. Se PWA.md.
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { startPreview } from './session.mjs';

const report = { csp: [], paint: [], caches: {}, errors: [], servers: [] };
const nonces = new Set();
const output = process.argv[3];
const mobile = { width: 390, height: 844 };
const wide = { width: 1440, height: 900 };

// Hver prosess har egen konfigurasjon, midlertidig mappe, klokke og createApp().
async function serve() {
  const session = await startPreview({ root: process.argv[3], port: Number(process.argv[4]), dataset: 'live' });
  const done = once(process, 'disconnect');
  process.send({ base: session.base, now: session.now });
  await done;
  await session.close();
  const { ai, outside, blockedSockets } = session.served.calls;
  assert.equal(ai + outside.length + blockedSockets, 0);
}

async function server(root, port = 0) {
  const child = fork(new URL(import.meta.url), ['serve', root, String(port)]);
  const end = once(child, 'exit');
  const [session] = await Promise.race([once(child, 'message'), end]);
  assert.ok(session?.base, 'Oppstart feilet');
  const calls = { browserBlocked: 0 };
  return {
    ...session, served: { calls },
    async close() {
      if (child.connected) child.disconnect();
      const [code] = await end;
      assert.equal(code, 0);
      assert.equal(calls.browserBlocked, 0);
      report.servers.push({ port: new URL(session.base).port, outside: 0, ai: 0 });
    },
  };
}

async function profile(browser, session, viewport, options = {}) {
  const { newContext } = await import('./browser.mjs');
  const context = await newContext(browser, session, {
    nativePerformance: true, viewport, isMobile: viewport === mobile, hasTouch: viewport === mobile, ...options,
  });
  context.setDefaultTimeout(12000);
  context.on('page', page => page.on('pageerror', error => report.errors.push(error.message)));
  context.on('console', message => {
    if (message.type() === 'error' || /content.security.policy|refused to execute|Service worker ikke registrert/i.test(message.text())) {
      report.errors.push(message.text());
    }
  });
  return context;
}

async function verify(page, response, offline = false) {
  assert.equal(response.status(), 200);
  const csp = await response.headerValue('content-security-policy');
  const nonce = /script-src 'self' 'nonce-([^']+)'/.exec(csp)?.[1];
  assert.ok(nonce);
  if (!offline) {
    assert.ok(!nonces.has(nonce), 'Gjenbrukt CSP-nonce');
    nonces.add(nonce);
  }
  const data = await page.evaluate(() => {
    const scripts = [...document.scripts];
    const code = scripts.filter(s => s.type !== 'application/json');
    return {
      count: code.length, nonce: code[0].nonce, theme: code[0].textContent.includes('fpl-theme'),
      js: code[1].getAttribute('src'), css: document.querySelector('link[rel=stylesheet]').getAttribute('href'),
      version: document.querySelector('meta[name=fpl-asset-version]').content,
      json: scripts.filter(s => s.type === 'application/json' && JSON.parse(s.textContent)).length,
    };
  });
  assert.equal(data.count, 2);
  assert.ok(data.theme && nonce === data.nonce);
  assert.equal(data.js, '/app.js?v=' + data.version);
  assert.equal(data.css, '/style.css?v=' + data.version);
  const path = new URL(page.url()).pathname;
  if (path === '/live' && !offline) assert.ok(data.json);
  report.csp.push({ path, offline, scripts: data.count, json: data.json, version: data.version });
  return data.version;
}

async function theme(page, mode, color) {
  await page.waitForFunction(([m, c]) => {
    const root = document.documentElement;
    return root.dataset.theme === c && document.querySelector('#theme-toggle')?.dataset.mode === m &&
      document.querySelector('meta[name=theme-color]').content === getComputedStyle(root).getPropertyValue('--bg').trim();
  }, [mode, color]);
}

async function slowTheme(browser, session, viewport, blocked) {
  // Hold app.js og font tilbake til teksten faktisk er malt med reservefont.
  // Ingen service worker her, ellers kan allerede lagrede filer omgå forsinkelsen.
  const context = await profile(browser, session, viewport, { serviceWorkers: 'block' });
  if (blocked) await context.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('Privat', 'SecurityError'); } });
  });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  async function paint(mode, color, first = false) {
    const pending = new Set();
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const match = url => url.origin === session.base && ['/app.js', '/fonts/archivo-var.woff2'].includes(url.pathname);
    await page.route(match, async route => {
      pending.add(route.request().resourceType());
      await gate;
      await route.continue();
    });
    try {
      const options = { waitUntil: 'commit' };
      const response = first ? await page.goto(session.base, options) : await page.reload(options);
      await page.waitForFunction(() => performance.getEntriesByName('first-contentful-paint').length > 0);
      const result = await page.evaluate(() => ({
        theme: document.documentElement.dataset.theme,
        color: document.querySelector('meta[name=theme-color]').content,
        background: getComputedStyle(document.body).backgroundColor,
        heading: document.querySelector('h1').getBoundingClientRect().height,
        loading: document.fonts.status, fcp: performance.getEntriesByName('first-contentful-paint')[0].startTime,
      }));
      assert.deepEqual([...pending].sort(), ['font', 'script']);
      assert.equal(result.theme, color);
      assert.equal(result.color, color === 'dark' ? '#091f20' : '#f4f9f7');
      assert.equal(result.background, color === 'dark' ? 'rgb(9, 31, 32)' : 'rgb(244, 249, 247)');
      assert.ok(result.heading > 0 && result.loading === 'loading');
      report.paint.push({ width: viewport.width, blocked, first, mode, ...result });
      const image = await cdp.send('Page.captureScreenshot');
      const file = 'paint-' + viewport.width + '-' + (blocked ? 'private-' : '') + (first ? 'first-' : '') + mode + '-' + color + '.png';
      writeFileSync(join(output, file), Buffer.from(image.data, 'base64'));
      release();
      await page.waitForLoadState('load');
      await page.evaluate(() => document.fonts.ready);
      assert.ok(await page.evaluate(() => [...document.fonts].some(face => face.family === 'Archivo' && face.status === 'loaded')));
      await verify(page, response);
      await theme(page, mode, color);
    } finally {
      release();
      await page.unroute(match);
    }
  }
  try {
    const toggle = page.locator('#theme-toggle');
    await paint('auto', 'dark', true);
    await page.emulateMedia({ colorScheme: 'light' });
    await theme(page, 'auto', 'light');
    await toggle.click();
    await page.emulateMedia({ colorScheme: 'dark' });
    await theme(page, 'light', 'light');
    await paint(blocked ? 'auto' : 'light', blocked ? 'dark' : 'light');
    if (blocked) await toggle.click();
    await toggle.click();
    await page.emulateMedia({ colorScheme: 'light' });
    await theme(page, 'dark', 'dark');
    await paint(blocked ? 'auto' : 'dark', blocked ? 'light' : 'dark');
    if (!blocked) {
      await toggle.click();
      await theme(page, 'auto', 'light');
      assert.equal(await page.evaluate(() => localStorage.getItem('fpl-theme')), null);
      await paint('auto', 'light');
    }
  } finally {
    await context.close();
  }
}

async function controlled(page, version) {
  await page.waitForFunction(v => {
    const sw = navigator.serviceWorker.controller;
    return sw?.state === 'activated' && sw.scriptURL === location.origin + '/sw.js?v=' + v;
  }, version);
}

async function offline(context, session, name) {
  const page = await context.newPage();
  const target = session.base + '/brief?test=' + name;
  await context.setOffline(true);
  const response = await page.goto(target);
  assert.ok(response.fromServiceWorker());
  const version = await verify(page, response, true);
  await controlled(page, version);
  const cachedCsp = await page.evaluate(async v => {
    const fallback = await caches.match('/offline', { cacheName: 'fpl-' + v });
    return fallback?.headers.get('content-security-policy');
  }, version);
  assert.ok(cachedCsp && cachedCsp === await response.headerValue('content-security-policy'));
  assert.equal(await page.locator('h1').innerText(), 'Du er frakoblet');
  assert.equal(await page.locator('.banner,.sources,table').count(), 0);
  assert.doesNotMatch(await page.locator('body').innerText(), /Appen startet|Spiller \d+/);
  const retry = page.locator('[data-retry]');
  assert.equal(await retry.getAttribute('href'), target);
  await page.evaluate(() => document.fonts.ready);
  assert.ok(await page.evaluate(() => [...document.fonts].some(face => face.family === 'Archivo' && face.status === 'loaded')));
  await page.screenshot({ path: join(output, name + '-offline.png') });
  await context.setOffline(false);
  const [again] = await Promise.all([page.waitForNavigation(), retry.click()]);
  assert.equal(page.url(), target);
  await verify(page, again);
  assert.ok(await page.locator('h1').isVisible());
  assert.equal(await retry.count(), 0);
  await page.screenshot({ path: join(output, name + '-online.png') });
  await page.close();
}

async function audit(page, root, version, name, old = false) {
  const result = await page.evaluate(async ({ version, old }) => {
    const manifest = document.querySelector('link[rel=manifest]').getAttribute('href');
    const icons = (await (await fetch(manifest)).json()).icons.map(icon => icon.src);
    const required = [
      '/app.js?v=' + version, '/style.css?v=' + version, manifest, ...icons,
      document.querySelector('link[rel=apple-touch-icon]').getAttribute('href'),
      document.querySelector('link[as=font]').getAttribute('href'),
      '/img/clubs/t3.png?v=2627', '/img/clubs/shirt_3.png?v=2627',
    ];
    const tests = old ? [] : [
      '/lag?v=1', '/?v=' + version, '/live?v=1', '/offline?v=1', '/style.css?v=feil',
      '/app.js?v=' + version + '&id=42', '/manifest.webmanifest?v=1', '/style.css',
      ...['/health', '/kalender.ics', '/api/live.json', '/api/brief.json', '/sw.js']
        .flatMap(p => [p, p + '?v=' + version, p + '?a=1&v=1']),
    ];
    for (const path of [...tests, ...required]) {
      const res = await fetch(path);
      if (res.status !== 200) throw Error(path + ' ' + res.status);
      if (path.startsWith('/sw.js') && !res.headers.get('cache-control').includes('no-store')) throw Error(path);
      await res.arrayBuffer();
    }
    return { required, tests };
  }, { version, old });
  await page.waitForFunction(async list => {
    const stored = await Promise.all(list.map(path => caches.match(path)));
    return stored.every(Boolean);
  }, result.required);
  const cache = await page.evaluate(async () => {
    const entries = [];
    const names = await caches.keys();
    for (const key of names) {
      const store = await caches.open(key);
      for (const req of await store.keys()) {
        const response = await store.match(req);
        const bytes = await response.arrayBuffer();
        const digest = await crypto.subtle.digest('SHA-256', bytes);
        entries.push({
          path: req.url.slice(location.origin.length), type: response.headers.get('content-type'),
          immutable: response.headers.get('cache-control')?.includes('immutable'),
          digest: [...new Uint8Array(digest)].map(n => n.toString(16).padStart(2, '0')).join(''),
        });
      }
    }
    return { names, entries };
  });
  report.caches[name] = { ...cache, ...result };
  assert.deepEqual(cache.names.filter(n => n.startsWith('fpl-')), ['fpl-' + version]);
  const paths = cache.entries.map(e => e.path);
  for (const path of ['/offline', ...result.required]) assert.ok(paths.includes(path), path);
  assert.deepEqual(cache.entries.filter(e => e.type.startsWith('text/html')).map(e => e.path), ['/offline']);
  for (const entry of cache.entries) {
    if (entry.path === '/offline') continue;
    assert.ok(entry.immutable && !result.tests.includes(entry.path), entry.path);
    const [path, query] = entry.path.split('?');
    assert.ok(result.required.includes(entry.path) || /^\/img\/clubs\/\w+\.png\?v=2627$/.test(entry.path), entry.path);
    if ((path.startsWith('/img/') && !path.startsWith('/img/clubs/')) || path === '/manifest.webmanifest') {
      assert.equal(query, old ? 'v=1' : 'v=3');
    }
    const expected = createHash('sha256').update(readFileSync(join(root, 'public', path))).digest('hex');
    assert.equal(entry.digest, expected, entry.path);
  }
}

async function clean(browser, session, viewport) {
  const context = await profile(browser, session, viewport);
  try {
    const page = await context.newPage();
    await context.setOffline(true);
    await assert.rejects(page.goto(session.base), /INTERNET_DISCONNECTED|NETWORK_CHANGED|ERR_FAILED/);
    await context.setOffline(false);
    const version = await verify(page, await page.goto(session.base));
    await controlled(page, version);
    const name = 'clean-' + viewport.width;
    await offline(context, session, name);
    for (const path of ['/lag', '/spillere', '/overganger', '/liga', '/innsikt', '/live', '/nyheter']) {
      await verify(page, await page.goto(session.base + path));
    }
    await audit(page, process.cwd(), version, name);
  } finally {
    await context.close();
  }
}

async function run() {
  assert.ok(process.argv[2] && output, 'Bruk node scripts/preview/pwa.mjs GAMMEL_ROT BEVISMAPPE');
  const oldRoot = resolve(process.argv[2]);
  const root = process.cwd();
  assert.notEqual(oldRoot, root);
  mkdirSync(output, { recursive: true });
  const { chromium } = await import('./browser.mjs');
  const browser = await chromium.launch();
  report.chromium = browser.version();
  let session;
  try {
    session = await server(oldRoot);
    const base = session.base;
    const first = session;
    const oldSessions = [];
    for (const viewport of [mobile, wide]) {
      const context = await profile(browser, session, viewport);
      const page = await context.newPage();
      const suffix = '-' + viewport.width;
      const old = await verify(page, await page.goto(base));
      await controlled(page, old);
      await page.locator('#theme-toggle').click();
      await verify(page, await page.reload());
      await audit(page, oldRoot, old, 'old' + suffix, true);
      await page.evaluate(async () => {
        await caches.open('annen-app');
        await caches.open('fpl-utdatert');
      });
      await page.screenshot({ path: join(output, 'old' + suffix + '.png') });
      oldSessions.push({ context, page, old, suffix });
    }
    await session.close();
    session = await server(root, new URL(base).port);
    assert.equal(session.base, base);
    for (const { context, page, old, suffix } of oldSessions) {
      const next = await context.newPage();
      const version = await verify(next, await next.goto(base + '/live'));
      assert.notEqual(version, old);
      await controlled(next, version);
      await controlled(page, version);
      await theme(next, 'light', 'light');
      assert.equal(await page.locator('meta[name=fpl-asset-version]').getAttribute('content'), old);
      await offline(context, session, 'upgrade' + suffix);
      const [response] = await Promise.all([page.waitForNavigation(), page.locator('nav a[href="/lag"]:visible').first().click()]);
      assert.equal(await verify(page, response), version);
      await theme(page, 'light', 'light');
      await page.screenshot({ path: join(output, 'upgraded-tab' + suffix + '.png') });
      await audit(page, root, version, 'upgraded' + suffix);
      assert.ok(report.caches['upgraded' + suffix].names.includes('annen-app'));
      await context.close();
      console.log('Oppgradert', old, '→', version, 'på samme port og profil', suffix.slice(1));
    }
    for (const size of [mobile, wide]) {
      await clean(browser, session, size);
      for (const blocked of [false, true]) await slowTheme(browser, session, size, blocked);
      console.log('Frakobling, gjenoppretting og tidlig tema OK', size.width);
    }
    assert.equal(first.served.calls.browserBlocked, 0);
    assert.deepEqual(report.errors, []);
    report.ok = true;
    console.log('CSP', report.csp.length, 'første innhold', report.paint.length);
  } finally {
    try { await browser.close(); }
    finally {
      await session?.close();
      writeFileSync(join(output, 'pwa.json'), JSON.stringify(report, null, 2));
    }
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  if (process.send && process.argv[2] === 'serve') await serve();
  else await run();
}
