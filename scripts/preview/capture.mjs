/* global document, NodeFilter, innerWidth, innerHeight, getComputedStyle */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';
import { chromium, newContext } from './browser.mjs';
import { startPreview } from './session.mjs';

const paths = ['/', '/lag', '/spillere', '/overganger', '/liga', '/innsikt', '/brief', '/live', '/nyheter'];
function visibleContent() {
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const visible = [];
  while (walker.nextNode()) {
    const node = walker.currentNode;
    const text = node.textContent.replace(/\s+/g, ' ').trim();
    if (!text || !node.parentElement.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    let left = 0, right = innerWidth, top = 0, bottom = innerHeight;
    for (let el = node.parentElement; el; el = el.parentElement) {
      const style = getComputedStyle(el);
      const box = el.getBoundingClientRect();
      if (style.overflowX !== 'visible') {
        left = Math.max(left, box.left);
        right = Math.min(right, box.right);
      }
      if (style.overflowY !== 'visible') {
        top = Math.max(top, box.top);
        bottom = Math.min(bottom, box.bottom);
      }
    }
    if ([...range.getClientRects()].some((r) =>
      Math.min(right, r.right) - Math.max(left, r.left) > 2 &&
      Math.min(bottom, r.bottom) - Math.max(top, r.top) > 4)) visible.push(text);
  }
  return { visible, scrollWidth: document.documentElement.scrollWidth,
    scrollHeight: document.documentElement.scrollHeight, theme: document.documentElement.dataset.theme };
}

async function capture(output, root, dataset = 'frist') {
  assert.ok(output, 'Velg en egen uversjonert bildemappe');
  const dir = resolve(output);
  mkdirSync(dir, { recursive: true });
  const session = await startPreview({ dataset, root });
  const index = [];
  let browser;
  try {
    browser = await chromium.launch();
    for (const [width, height, colorScheme] of [
      [390, 844, 'dark'], [1440, 900, 'dark'], [320, 700, 'dark'], [1920, 1080, 'dark'],
      [390, 844, 'light'], [1440, 900, 'light'],
    ]) {
      const context = await newContext(browser, session, { viewport: { width, height }, colorScheme });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      for (const path of paths) {
        if (width === 320 && !['/spillere', '/lag', '/overganger', '/live'].includes(path)) continue;
        if (width === 1920 && path !== '/spillere') continue;
        const response = await page.goto(session.base + path);
        assert.equal(response.status(), 200, path);
        await page.evaluate(() => document.fonts.ready);
        const image = (path.slice(1) || 'hjem') + '-' + width + '-' + colorScheme + '.png';
        await page.screenshot({ path: join(dir, image), animations: 'disabled' });
        const detail = await page.evaluate(visibleContent);
        assert.equal(detail.theme, colorScheme);
        index.push({ path, width, height, image, ...detail });
      }
      assert.deepEqual(errors, []);
      await context.close();
    }
    const calls = session.served.calls;
    const metrics = { engine: browser.version(), dataset, now: session.now, index,
      ai: calls.ai, outside: calls.outside.length, blocked: calls.browserBlocked, sockets: calls.blockedSockets };
    writeFileSync(join(dir, 'visning.json'), JSON.stringify(metrics, null, 2));
    const html = index.map(({ path, width, height, theme, image }) =>
      `<a href="${image}">${path} · ${width} × ${height} · ${theme}<img loading="lazy" src="${image}" alt=""></a>`
    ).join('\n');
    writeFileSync(join(dir, 'index.html'), `<!doctype html><html lang="nb"><meta charset="UTF-8">
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <title>Lokale skjermprøver</title><style>body{background:#15171a;display:grid;gap:24px;
      grid-template-columns:repeat(auto-fit,minmax(min(300px,100%),1fr));font:16px system-ui}
      a{color:white}img{display:block;margin-top:8px;width:100%}</style>${html}</html>`);
    assert.equal(calls.ai + calls.outside.length + calls.browserBlocked + calls.blockedSockets, 0);
    console.log(index.length, 'bilder, ingen uventede kall');
  } finally {
    try { await browser?.close(); } finally { await session.close(); }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await capture(...process.argv.slice(2));
}
