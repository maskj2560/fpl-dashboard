/* global document, innerHeight, getComputedStyle, requestAnimationFrame, window, Image */
// node scripts/preview/matrix.mjs <unversioned-output> [all|base|edges|zoom|states|tables|extras] [route]
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium, newContext } from './browser.mjs';
import { startPreview } from './session.mjs';
import { colors, dimensions, lastColumn } from './matrix-probes.mjs';

const paths = ['/', '/lag', '/spillere', '/overganger', '/liga', '/innsikt', '/brief', '/live', '/nyheter'];
const screens = [[390, 844], [1440, 900]];
const themes = ['dark', 'light'];
const groups = ['base', 'edges', 'zoom', 'tables', 'states', 'extras'];
const datasets = ['uten-lag', 'sesongslutt', 'live', 'avspark', 'nede', 'delvis', 'feil', 'stor'];
const edge = value => [value - 1, value, value + 1];
const slug = path => path.slice(1) || 'hjem';

async function ready(page) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  });
}

// Render labelled contact sheets locally in an empty page, using the captured pixels.
async function sheet(ctx, output, images, file, width, height, grayscale = false) {
  const page = await ctx.newPage();
  const data = await page.evaluate(async ({ cards, width, height, grayscale }) => {
    const canvas = document.createElement('canvas');
    const stride = width + 12;
    canvas.width = stride * 3;
    canvas.height = (height + 42) * Math.ceil(cards.length / 3);
    const draw = canvas.getContext('2d');
    draw.fillStyle = '#233132';
    draw.fillRect(0, 0, canvas.width, canvas.height);
    draw.fillStyle = 'white';
    draw.font = 'bold 16px Arial';
    for (const [index, item] of cards.entries()) {
      const image = new Image();
      image.src = 'data:image/png;base64,' + item.data;
      await image.decode();
      const x = (index % 3) * stride + 6, y = Math.floor(index / 3) * (height + 42);
      draw.fillText(item.label, x, y + 24, width);
      draw.filter = grayscale ? 'grayscale(100%)' : 'none';
      draw.drawImage(image, x, y + 34, width, height);
    }
    return canvas.toDataURL().split(',')[1];
  }, { width, height, grayscale, cards: images.map(({ label, image }) => ({
    label, data: readFileSync(join(output, image)).toString('base64'),
  })) });
  writeFileSync(join(output, file + '.png'), Buffer.from(data, 'base64'));
  await page.close();
}

async function run(dir, task, filter) {
  const dataset = datasets.includes(task) ? task : 'frist';
  const routes = filter ? paths.filter(route => route === filter) : paths;
  assert.ok(routes.length && (groups.includes(task) || datasets.includes(task)));
  const prefix = task + (filter ? '-' + slug(filter) : '');
  const report = { dataset, images: [], layouts: [], checks: [], colors: [], tables: [], errors: [] };
  const s = await startPreview({ dataset });
  let browser;
  const open = async (width = 390, height = 844, colorScheme = 'dark', scale = 1) => {
    const ctx = await newContext(browser, s, { viewport: { width, height }, colorScheme,
      hasTouch: width < 900, serviceWorkers: 'block', reducedMotion: 'reduce', deviceScaleFactor: scale });
    const page = await ctx.newPage();
    page.setDefaultTimeout(5000);
    page.on('pageerror', error => report.errors.push(error.message));
    return page;
  };
  async function visit(page, path, status = 200) {
    const res = await page.goto(s.base + path);
    assert.equal(res.status(), status, path + ' (' + res.status() + ')');
    await ready(page);
  }
  const layout = async (page, path, state, deep = true) => {
    const entry = { path, state, ...await page.evaluate(dimensions, deep) };
    if (path === '/spillere' && deep && entry.width >= 320 && entry.font === '16px') {
      const table = page.locator('#players-table:visible');
      if (await table.count()) {
        entry.statusClearance = await table.evaluate(el => {
          const box = el.parentElement;
          const edge = box.getBoundingClientRect().left + box.clientLeft + box.clientWidth;
          return +(edge - el.tHead.rows[0].cells[3].getBoundingClientRect().right).toFixed(1);
        });
        if (entry.statusClearance < -1) report.errors.push([path, state, entry.width, 'Status', entry.statusClearance]);
      }
    }
    report.layouts.push(entry);
    if (entry.scroll !== entry.client || entry.overflow?.some(issue =>
      issue === 'rang + pil' || issue.startsWith('player-sort '))) {
      report.errors.push([path, state, entry.width, entry.scroll, entry.overflow]);
    }
    return entry;
  };
  const shot = async (page, key, label = key) => {
    await ready(page);
    const image = key + '.png';
    await page.screenshot({ path: join(dir, image), animations: 'disabled' });
    report.images.push({ label, image });
  };
  async function audit(page, key) {
    const result = await page.evaluate(colors);
    report.colors.push({ key, ...result });
    for (const pair of result.pairs) {
      // Decorative row separators and SVG gridlines carry no data. Keep their values in the report.
      if (pair.fail && !/^(skillelinje|hjelpelinje) /.test(pair.pair)) report.errors.push([key, pair]);
    }
    if (page.viewportSize().width === 390) {
      for (const target of result.small) {
        if (/player-sort|player-pick|theme-toggle|live-why|planner-load|spillerkort-lukk/.test(target.key)) {
          report.errors.push([key, target]);
        }
      }
    }
  }
  try {
    browser = await chromium.launch();
    report.engine = browser.version();
    if (task === 'base') {
      for (const [width, height] of screens) for (const theme of themes) {
        const page = await open(width, height, theme);
        const cards = { topp: [], midt: [], slutt: [] };
        const cold = width === 390 && theme === 'dark';
        for (const path of routes) {
          await visit(page, path);
          const key = slug(path) + '-' + width + '-' + theme;
          const result = await layout(page, path, theme);
          assert.equal(result.theme, theme);
          if (path === '/') {
            result.cache = cold || filter ? 'kald' : 'varm';
            result.lead = await page.locator('h1').first().innerText();
          }
          await audit(page, key);
          for (const [index, part] of Object.keys(cards).entries()) {
            await page.evaluate(factor =>
              window.scrollTo(0, (document.documentElement.scrollHeight - innerHeight) * factor), index / 2);
            await shot(page, key + (index ? '-' + part : ''), path + ' · ' + width + ' × ' + height +
              ' · ' + (theme === 'dark' ? 'mørk' : 'lys') + ' · ' + part);
            cards[part].push(report.images.at(-1));
          }
        }
        if (!filter && cold) {
          await visit(page, '/');
          await shot(page, 'hjem-390-dark-varm');
          report.checks.push({ warmLead: await page.locator('h1').first().innerText() });
        }
        if (!filter) for (const [part, list] of Object.entries(cards)) {
          const file = 'ark-' + width + '-' + theme + '-' + part;
          const size = width === 390 ? [390, 844] : [720, 450];
          await sheet(page.context(), dir, list, file, ...size);
          if (part === 'topp') await sheet(page.context(), dir, list, file + '-graa', ...size, true);
        }
        await page.context().close();
      }
    }
    if (task === 'base' && !filter) {
      const links = report.images.map(({ label, image }) =>
        '<a href="' + image + '">' + label + '<img loading="lazy" alt="" src="' + image + '"></a>');
      const sheets = screens.flatMap(([width]) => themes.flatMap(theme =>
        ['topp', 'midt', 'slutt', 'topp-graa'].map(part => {
          const file = ['ark', width, theme, part].join('-') + '.png';
          return '<a href="' + file + '">' + width + ' · ' + theme + ' · ' + part + '</a>';
        })));
      writeFileSync(join(dir, 'index.html'), '<!doctype html><html lang="nb"><meta charset="utf-8">' +
        '<meta name="viewport" content="width=device-width,initial-scale=1"><title>FPL · Sluttbilder</title>' +
        '<style>body{background:#112829;color:#fff;font:16px system-ui;margin:2rem}main,nav{display:grid;gap:1rem;' +
        'grid-template-columns:repeat(auto-fit,minmax(min(100%,330px),1fr))}a{color:#b7ffde}img{width:100%;display:block;margin-top:.5rem}</style>' +
        '<h1>FPL · Sluttbilder</h1><p>Datasett frist. Første besøk ved 390 i mørkt tema, deretter med kjent tropp.</p>' +
        '<nav>' + sheets.join('') + '</nav><h2>Åpne et enkeltbilde</h2><main>' + links.join('') + '</main>');
    }
    if (task === 'edges') {
      const page = await open(320, 640);
      const css = readFileSync('public/style.css', 'utf8');
      const breaks = axis => [...new Set([...css.matchAll(new RegExp('(?:min|max)-' + axis + ': +([0-9]+)(r?em|px)\\)', 'g'))]
        .map(m => +m[1] * (m[2] === 'px' ? 1 : 16)))];
      // 1rem of padding on either side at narrow widths. Verify container geometry in the page.
      const containers = [...css.matchAll(/@container (\w+) \(width < (\d+)rem\)/g)].map(m => (+m[2] + 2) * 16 + (m[1] === 'players' ? 4 : 0));
      const widths = [...new Set([...breaks('width'), ...containers].flatMap(edge)
        .concat([320, 360, 390, 768, 844, 1024, 1440, 1920]))].sort((a,b) => a-b);
      report.boundaries = { widths: breaks('width'), heights: breaks('height'), containers };
      const heights = breaks('height').flatMap(edge);
      for (const path of routes) {
        await visit(page, path);
        for (const width of widths) {
          await page.setViewportSize({ width, height: width === 768 ? 1024 : width === 1024 ? 768 :
            width === 844 ? 390 : width === 1920 ? 1080 : 700 });
          await ready(page);
          const result = await layout(page, path, 'grense');
          if (['/', '/spillere'].includes(path) && width < 360) result.containers = await page.evaluate(() =>
            [...document.querySelectorAll('.topbar,.round-lead,.player-table-scroll')].map(el => [el.className,
              el.clientWidth - parseFloat(getComputedStyle(el).paddingInlineStart) * 2]));
          if ([320, 768, 844, 1024, 1920].includes(width)) await shot(page, slug(path) + '-kant-' + width);
        }
        for (const height of heights) {
          await page.setViewportSize({ width: 640, height });
          await ready(page);
          await layout(page, path, 'høyde');
        }
        for (let width = 1920; width >= 320; width -= 16) {
          await page.setViewportSize({ width, height: 720 });
          await page.evaluate(() => new Promise(r => requestAnimationFrame(r)));
          await layout(page, path, 'dra', false);
        }
        console.log(task, path, report.layouts.length);
      }
    }
    if (task === 'zoom') {
      for (const [width, height, scale, text] of [[640,450,2,1], [320,225,4,1], [320,640,1,2], [390,844,1,2], [1440,900,1,2]]) {
        const page = await open(width, height, 'light', scale);
        for (const path of routes) {
          await visit(page, path);
          if (text === 2) await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
          const state = text === 2 ? 'tekst-' + width : 'zoom-' + scale;
          await ready(page);
          await layout(page, path, state);
          await shot(page, slug(path) + '-' + state);
        }
        await page.context().close();
      }
    }
    if (task === 'tables') {
      for (const [width,height,text] of [[320,640,1],[390,844,1],[320,640,2],[640,450,1],[320,225,1]]) {
        const page = await open(width,height);
        for (const path of routes) {
          await visit(page,path);
          if (text === 2) await page.evaluate(() => { document.documentElement.style.fontSize = '200%'; });
          await ready(page);
          const key = [slug(path),width,height,text].join('-');
          for (const [i, box] of (await page.locator('.table-scroll:visible, #live-player-scroll:visible').all()).entries()) {
            const result = await box.evaluate(lastColumn);
            if (!result) continue;
            const file = key + '-siste-' + i;
            report.tables.push({ file, ...result });
            if (result.dx || !result.retained || !result.visible) report.errors.push(file);
            if (width === 320 && height === 640) {
              await box.evaluate(el => el.scrollIntoView({ block: 'start' }));
              await shot(page,file);
            }
          }
          if (path === '/spillere' || path === '/live') {
            const buttons = page.locator('thead .player-sort:visible');
            await buttons.first().focus();
            const count = await buttons.count();
            for (let step = 0; step < 2 * count - 1; step++) {
              const reverse = step >= count;
              const i = reverse ? 2 * count - step - 2 : step;
              if (step) await page.keyboard.press(reverse ? 'Shift+Tab' : 'Tab');
              await ready(page);
              const result = await buttons.nth(i).evaluate(el => {
                const { x,y,width,height } = el.getBoundingClientRect();
                const hit = document.elementFromPoint(x + width/2, y + height/2);
                const box = el.closest('.player-table-scroll, #live-player-scroll');
                const id = el.closest('tr').cells[0];
                const start = id.contains(el) ? 0 : id.getBoundingClientRect().right;
                const end = box.getBoundingClientRect().left + box.clientLeft + box.clientWidth;
                return { button: el.innerText, focus: el === document.activeElement, hit: el.contains(hit), inBounds: x >= start - 1 && x + width <= end + 1,
                  obscuredBy: !el.contains(hit) && hit?.outerHTML.slice(0,65) };
              });
              report.checks.push({ key, reverse, ...result });
              if (step === count - 1 && width === 320) await shot(page, key + '-siste-fokus');
              if (!result.hit || !result.focus || !result.inBounds) {
                report.errors.push([key, step, result]);
                await shot(page, key + '-fokus-' + step);
              }
            }
          }
        }
        await page.context().close();
      }
    }
    if (task === 'states' || datasets.includes(task)) {
      await states({ task, open, visit, shot, layout, audit, report, s });
    }
  } finally {
    try { await browser?.close(); } finally { await s.close(); }
    const { calls } = s.served;
    report.blocked = calls.outside.length + calls.browserBlocked + calls.blockedSockets;
    writeFileSync(join(dir, prefix + '.json'), JSON.stringify(report, null, 2));
    console.log(prefix, 'bilder', report.images.length, 'oppsett', report.layouts.length,
      'avvik', report.errors.length, 'blokkerte kall', report.blocked);
    if (report.errors.length || report.blocked) process.exitCode = 1;
  }
}

async function states({ task, open, visit, shot, layout, audit, report, s }) {
  const alternatives = {
    'uten-lag': ['/', '/lag', '/overganger', '/liga', '/innsikt', '/brief'].map(path => [path, /Koble til laget ditt/]),
    sesongslutt: [['/', /Ingen kommende frist/], ['/brief', /Ingen kommende frist/], ['/lag', /Sesongen er over/]],
    live: [['/', /Runde 2 pågår/], ['/live', /40/], ['/innsikt', /1 av 1/], ['/liga', /Testliga/]],
    avspark: [['/live', /neste avspark/]],
    nede: [['/nyheter', /Kunne ikke hente nyheter/]],
    delvis: [['/nyheter', /1 av 2 kilder/]],
    feil: [['/', /Vi får ikke hentet FPL-data/]],
    stor: [['/spillere', /480/], ['/', /Bærumsmarka/]],
  };
  const capture = async (page, path, name) => {
    await ready(page);
    await layout(page, path, name);
    await audit(page, name);
    await shot(page, name);
  };
  if (alternatives[task]) {
    const page = await open();
    for (const [path, expected] of alternatives[task]) {
      await visit(page, path, task === 'feil' ? 503 : 200);
      const text = await page.locator('body').innerText();
      const key = task + '-' + slug(path);
      report.checks.push({ key, text: text.slice(0, 420), expected: expected.source });
      if (!expected.test(text)) report.errors.push(key);
      await capture(page, path, key);
      if (task === 'stor') {
        const long = page.locator('.fdr-table').getByText(/Bærumsmarka/).first();
        if (path === '/spillere') {
          await page.locator('#filter-toggle').click();
          await page.locator('#filter-team').selectOption('20');
        }
        for (const width of [320,390,768,844,1024]) {
          await page.setViewportSize({ width, height: width === 844 ? 390 : 700 });
          await ready(page);
          if (path === '/') await long.evaluate(el => el.scrollIntoView({ block: 'center' }));
          else await page.locator('#filter-active').evaluate(el => el.scrollIntoView({ block: 'center' }));
          await layout(page, path, 'langt');
          if (width === 320) await shot(page, key + '-langt');
        }
      }
    }
    return;
  }
  for (const theme of themes) {
    const page = await open(390, 844, theme);
    await visit(page, '/liga');
    await page.locator('.more-nav summary').press('Enter');
    await page.locator('.more-links a[aria-current]').waitFor();
    await capture(page, '/liga', 'meny-' + theme);
    await page.keyboard.press('Escape');
    await visit(page, '/spillere');
    await page.locator('#players-table .js-spillerkort').first().press('Enter');
    await page.locator('#spillerkort .kort-topp').waitFor();
    await capture(page, '/spillere', 'kort-' + theme);
    await page.keyboard.press('Escape');
    await page.locator('#filter-search').fill('ingen treff');
    await page.locator('#players-empty-reset').waitFor();
    await capture(page, '/spillere', 'tom-' + theme);
    await visit(page, '/overganger');
    await page.locator('#planner-load').click();
    await page.locator('#planner-out').selectOption('15');
    await page.locator('#planner-search').fill('Spiller 23');
    await page.locator('#planner-hits [data-id="23"] button').click();
    await page.locator('#planner-compare summary').click();
    await page.locator('#planner-compare').evaluate(el => el.scrollIntoView({ block: 'start' }));
    await capture(page, '/overganger', 'plan-' + theme);
    await page.route('**/api/scenarier', route => route.fulfill({ status: 400,
      json: { errors: [{ message: 'Lagringen ble avvist.' }] } }), { times: 1 });
    await page.locator('#planner-name').fill('Bytte til 23');
    await page.locator('#planner-save-btn').click();
    await page.getByText(/Lagringen ble avvist/).first().waitFor();
    assert.equal(await page.locator('#planner-name').inputValue(), 'Bytte til 23');
    await capture(page, '/overganger', 'avvist-' + theme);
    await page.context().close();
  }
  for (const [path, control] of [['/liga', '.more-nav summary'], ['/spillere', '#players-table .js-spillerkort'],
    ['/overganger', '#planner-load']]) {
    const page = await open();
    await visit(page, path);
    await page.locator(control).first().press('Enter');
    if (path === '/spillere') await page.locator('#spillerkort .kort-topp').waitFor();
    if (path === '/overganger') await page.locator('#planner-out').waitFor();
    for (const width of [320, 390, 768, 844, 1024, ...[352,384,400,480,544,560,640,704,832,864].flatMap(edge)]) {
      await page.setViewportSize({ width, height: width === 844 ? 390 : width === 768 ? 1024 : 700 });
      if (path === '/liga' && !(await page.locator('.more-links').isVisible())) await page.locator(control).press('Enter');
      await ready(page);
      await layout(page, path, control);
      if ([320,844,865].includes(width)) await shot(page, slug(path) + '-aapen-' + width);
    }
    await page.context().close();
  }
  const page = await open();
  await visit(page, '/');
  s.served.fail('bootstrap-static/', 503);
  s.advance(61 * 60000);
  await page.context().clock.setFixedTime(new Date(s.now));
  await visit(page, '/');
  await s.cache._flush();
  await visit(page, '/');
  assert.equal(await page.locator('.banner').count(), 2);
  for (const colorScheme of themes) {
    await page.emulateMedia({ colorScheme });
    await capture(page, '/', 'varsler-' + colorScheme);
  }
}

async function main(output, task = 'all', filter) {
  assert.ok(output, 'Velg en mappe utenfor prosjektet.');
  const dir = resolve(output);
  mkdirSync(dir, { recursive: true });
  if (task !== 'all' && task !== 'extras') return run(dir, task, filter);
  for (const group of task === 'all' ? groups : datasets) {
    const proc = spawnSync(process.execPath, [fileURLToPath(import.meta.url), dir, group], { stdio: 'inherit' });
    if (proc.status !== 0) process.exitCode = 1;
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main(...process.argv.slice(2));
