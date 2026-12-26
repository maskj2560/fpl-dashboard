import { mkdtempSync, rmSync } from 'node:fs';
import { Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { once } from 'node:events';
import { serveWorld, TEAM_ID } from '../../test/fixtures/fpl-world.js';
import { previewWorld, NOW } from './world.mjs';

// pathToFileURL håndterer blant annet mellomrom og Windows-stier i Node 22 og 24.
export function isMain(url) {
  return Boolean(process.argv[1]) && pathToFileURL(process.argv[1]).href === url;
}

const feeds = [
  'https://feeds.bbci.co.uk/sport/football/rss.xml',
  'https://www.skysports.com/rss/12040',
];
let used = false;

function rss(index, dataset, now) {
  if (dataset === 'nede' || (dataset === 'delvis' && index === 1)) return new Response('', { status: 503 });
  const title = index ? 'Nordvik klar for helgens kamp' : 'Haugen stod over dagens trening';
  const date = new Date(now - (index + 1) * 3600000).toUTCString();
  const item = dataset === 'tom' ? '' : `<item><title>${title}</title>
    <link>https://example.invalid/artikkel/${index}</link>
    <description>Fiktiv melding fra klubbens pressekonferanse.</description>
    <pubDate>${date}</pubDate></item>`;
  return new Response(`<rss><channel><title>Testredaksjonen ${index + 1}</title>${item}</channel></rss>`);
}

function installClock(now) {
  const original = Date;
  globalThis.Date = new Proxy(original, {
    apply: () => new original(now()).toString(),
    construct: (target, args) => new target(...(args.length ? args : [now()])),
    get: (target, key) => key === 'now' ? now : Reflect.get(target, key),
  });
  return () => { globalThis.Date = original; };
}

export async function startPreview({
  dataset = 'standard', root = process.cwd(), port = 0, now = NOW,
} = {}) {
  if (used) throw Error('Bruk en ny prosess per forhåndsvisning. Konfigurasjonen fryses ved import.');
  const world = previewWorld(dataset, now);
  const dataDir = mkdtempSync(join(tmpdir(), 'fpl-preview-'));
  used = true;
  const settings = {
    DATA_DIR: dataDir, FPL_TEAM_ID: dataset === 'uten-lag' ? '' : String(TEAM_ID),
    TZ: 'Europe/Oslo', LEAGUE_IDS: '', NEWS_FEEDS: '', ANTHROPIC_API_KEY: '',
    DISCORD_WEBHOOK_URL: '', AI_MODEL: '', NODE_ENV: 'test', PORT: '0',
    BRIEF_HOURS_BEFORE_DEADLINE: '', DEADLINE_CHECK_HOURS_BEFORE: '',
  };
  const previous = Object.fromEntries(Object.keys(settings).map((key) => [key, process.env[key]]));
  const originalLoad = process.loadEnvFile;
  const originalFetch = globalThis.fetch;
  const originalConnect = Socket.prototype.connect;
  process.loadEnvFile = () => {};
  Object.assign(process.env, settings);
  const restoreClock = installClock(() => now);
  let base, server, cache, ai, closed;
  const served = serveWorld(world, { realFetch: () => { throw Error('Loopback utenfor visningen'); } });
  const { calls } = served;
  Object.assign(calls, { blockedSockets: 0, ai: 0, rss: [], browserBlocked: 0 });
  if (dataset === 'feil') served.fail('bootstrap-static/', 503);

  // Tillat kun testens egen HTTP-server. Stopp også direkte socket-kall som omgår fetch.
  Socket.prototype.connect = function (...args) {
    const options = Array.isArray(args[0]) ? args[0][0] : args[0];
    if (base && options.host === '127.0.0.1' && Number(options.port) === server.address()?.port) {
      return originalConnect.apply(this, args);
    }
    calls.blockedSockets++;
    throw Error('Utgående tilkobling blokkert i forhåndsvisningen');
  };
  globalThis.fetch = async (input, init) => {
    const url = new URL(input?.url ?? input);
    if (url.origin === base) return originalFetch(input, { ...init, redirect: 'error' });
    if (url.href.startsWith('https://fantasy.premierleague.com/api/')) return served.fetch(url.href, init);
    const index = feeds.indexOf(url.href);
    if (index >= 0) {
      const response = rss(index, dataset, now);
      calls.rss.push({ index, status: response.status });
      return response;
    }
    calls.outside.push('blokkert');
    console.error('Uventet ekstern forespørsel blokkert i testverdenen.');
    throw Error('Nettverk blokkert');
  };

  async function close() {
    if (closed) return;
    closed = true;
    try {
      if (server?.listening) {
        const done = once(server, 'close');
        server.close();
        server.closeAllConnections();
        await done;
      }
      await cache?._flush();
      await ai?._flush();
      cache?.clear();
      cache?._setNow(null);
      ai?._setClient(null);
      ai?._reset();
    } finally {
      Socket.prototype.connect = originalConnect;
      globalThis.fetch = originalFetch;
      process.loadEnvFile = originalLoad;
      restoreClock();
      for (const [key, value] of Object.entries(previous)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      rmSync(dataDir, { recursive: true, force: true });
    }
  }

  try {
    const load = (file) => import(pathToFileURL(resolve(root, 'src', file)).href);
    const config = (await load('config.js')).default;
    if (config.dataDir !== dataDir || config.anthropicApiKey || config.discordWebhookUrl) {
      throw Error('Uventet konfigurasjon. Start en ny prosess.');
    }
    cache = await load('services/cache.js');
    cache._setNow(() => now);
    ai = await load('services/ai.js');
    if (dataset === 'ai') {
      ai._setClient({ messages: { async create({ system }) {
        calls.ai++;
        const text = system.includes('JSON-liste') ? '[1]' : '- **Haugen** stod over trening.';
        return { model: 'lokal-test', content: [{ type: 'text', text }] };
      } } });
      await (await load('services/news.js')).refreshNewsSummary();
    }
    const { createApp } = await load('app.js');
    server = createApp().listen(port, '127.0.0.1');
    await once(server, 'listening');
    base = 'http://127.0.0.1:' + server.address().port;
    return {
      base, dataDir, world, served, cache, ai, close,
      get now() { return now; },
      advance(ms) { now += ms; return now; },
    };
  } catch (error) {
    await close();
    throw error;
  }
}
