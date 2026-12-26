import { pathToFileURL } from 'node:url';
import { startPreview } from './session.mjs';

async function main() {
  const dataset = process.argv[2] ?? 'frist';
  const session = await startPreview({ dataset });
  let browser, closing;
  function stop() {
    closing ??= (async () => {
      try { await browser?.close(); }
      finally { await session.close(); }
    })();
    return closing;
  }
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  if (process.connected) process.once('disconnect', stop);
  try {
    if (!process.argv.includes('--server')) {
      const { chromium, newContext } = await import('./browser.mjs');
      browser = await chromium.launch({ headless: false });
      browser.once('disconnected', stop);
      const context = await newContext(browser, session, { viewport: { width: 390, height: 844 } });
      const page = await context.newPage();
      await page.goto(session.base);
      context.on('page', register);
      function register(tab) {
        tab.once('close', () => { if (!context.pages().length) void stop(); });
      }
      register(page);
    }
    console.log(`FPL-prøve · ${dataset} · ${session.base} · ${new Date(session.now).toLocaleString('nb-NO')}`);
    console.log('Stopp med Ctrl+C. Alle lokale testscenarioer slettes når visningen lukkes.');
  } catch (error) {
    await stop();
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
