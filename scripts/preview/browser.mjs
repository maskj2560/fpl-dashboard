import { createRequire } from 'node:module';
import { existsSync, readdirSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startPreview } from './session.mjs';

// Bruk eksisterende testverktøy, aldri automatisk nedlasting eller en innlogget profil.
const require = createRequire(import.meta.url);
const local = process.env.LOCALAPPDATA;
function playwright() {
  if (process.env.FPL_PLAYWRIGHT) return require(process.env.FPL_PLAYWRIGHT);
  try { return require('playwright'); } catch (error) {
    const cache = local && join(local, 'npm-cache', '_npx');
    if (!cache || !existsSync(cache)) throw error;
    const paths = readdirSync(cache).map((id) => join(cache, id, 'node_modules', 'playwright'));
    const candidates = paths.filter((path) => existsSync(join(path, 'package.json')));
    if (candidates.length !== 1) throw error;
    return require(candidates[0]);
  }
}

function binary(headless) {
  if (process.env.FPL_CHROMIUM) return process.env.FPL_CHROMIUM;
  const directory = local && join(local, 'ms-playwright');
  if (!directory || !existsSync(directory)) return;
  const pattern = headless ? /^chromium_headless_shell-\d+$/ : /^chromium-\d+$/;
  const file = headless ? 'chrome-headless-shell-win64/chrome-headless-shell.exe' : 'chrome-win64/chrome.exe';
  return readdirSync(directory).filter((name) => pattern.test(name)).sort().reverse()
    .map((name) => join(directory, name, file)).find((name) => existsSync(name));
}

function isolatedOptions(options) {
  return {
    executablePath: binary(options.headless !== false),
    ...options,
    args: [...(options.args ?? []), '--disable-background-networking',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
      '--proxy-server=http://127.0.0.1:1', '--proxy-bypass-list=127.0.0.1'],
  };
}

export const chromium = {
  launch: (options = {}) => playwright().chromium.launch(isolatedOptions(options)),
};

// Start begge ressursene innenfor samme opprydding, også ved manglende Chromium.
export async function withBrowserPreview(options, visit) {
  const session = await startPreview(options);
  let browser;
  try {
    browser = await chromium.launch();
    await visit(browser, session);
  } finally {
    try { await browser?.close(); }
    finally { await session.close(); }
  }
  const { outside, blockedSockets, browserBlocked } = session.served.calls;
  if (outside.length || blockedSockets || browserBlocked) throw Error('Uventet nettverksforsøk under nettleserprøve');
}

// Bare denne prøven trenger en Chromium-profil med nettleserens egen sidezoom.
// Ingen sti tas imot fra brukeren. Lukk nettleseren og slett hele prøveprofilen.
export async function withZoom(session, scale, visit) {
  if (![1, 2, 4].includes(scale)) throw Error('Ugyldig zoom');
  const profile = mkdtempSync(join(tmpdir(), 'fpl-zoom-'));
  let context;
  try {
    mkdirSync(join(profile, 'Default'));
    const zoom = Math.log(scale) / Math.log(1.2);
    writeFileSync(join(profile, 'Default', 'Preferences'), JSON.stringify({
      partition: { default_zoom_level: { x: zoom } },
    }));
    context = await playwright().chromium.launchPersistentContext(profile, isolatedOptions({
      executablePath: binary(false), headless: true, viewport: null,
      args: ['--window-size=1280,900'], reducedMotion: 'reduce',
      timezoneId: 'Europe/Oslo', locale: 'nb-NO', colorScheme: 'dark',
    }));
    await restrictContext(context, session, false);
    await visit(context);
  } finally {
    try { await context?.close(); } finally {
      rmSync(profile, { recursive: true, force: true, maxRetries: 3 });
    }
  }
}

export async function newContext(browser, session, { nativePerformance = false, ...options } = {}) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 }, colorScheme: 'dark',
    timezoneId: 'Europe/Oslo', locale: 'nb-NO', ...options,
  });
  return restrictContext(context, session, nativePerformance);
}

async function restrictContext(context, session, nativePerformance) {
  await context.route((url) => url.origin !== session.base, (route) => {
    session.served.calls.browserBlocked++;
    console.error('Nettleserforsøk utenfor lokal opprinnelse blokkert.');
    return route.abort('blockedbyclient');
  });
  await context.routeWebSocket('**/*', (socket) => {
    session.served.calls.browserBlocked++;
    return socket.close();
  });
  if (nativePerformance) {
    await context.addInitScript((time) => {
      const original = Date;
      globalThis.Date = new Proxy(original, {
        apply: () => new original(time).toString(),
        construct: (target, args) => new target(...(args.length ? args : [time])),
        get: (target, key) => key === 'now' ? () => time : Reflect.get(target, key),
      });
    }, session.now);
  } else {
    await context.clock.setFixedTime(new Date(session.now));
  }
  return context;
}
