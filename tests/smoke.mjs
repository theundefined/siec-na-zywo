// Test dymny strony w prawdziwej przeglądarce (Playwright/Chromium), bez dostępu do zewnętrznych API:
// każde zapytanie poza lokalnym serwerem jest podmieniane. Sprawdza, że strona się ładuje bez błędów JS,
// a przy awarii źródeł sekcje pokazują błąd z przyciskiem „Odśwież”, który faktycznie ponawia pobieranie.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');

const ROOT = new URL('../web/', import.meta.url).pathname;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' };
const server = http.createServer(async (req, res) => {
  const p = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^(\.\.[/\\])+/, '');
  try {
    res.setHeader('Content-Type', TYPES[extname(p)] || 'application/octet-stream');
    res.end(await readFile(join(ROOT, p.endsWith('/') ? p + 'index.html' : p)));
  } catch { res.statusCode = 404; res.end(); }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

let failures = 0;
const check = (ok, msg) => { console.log(`${ok ? 'OK  ' : 'FAIL'} ${msg}`); if (!ok) failures++; };

const browser = await chromium.launch();
try {
  for (const [path, label] of [['/index.html?v=d', 'Prąd (dzienne)'], ['/gaz.html?v=d', 'Gaz (dzienne)']]) {
    const ctx = await browser.newContext({ serviceWorkers: 'block' });
    const page = await ctx.newPage();
    let mode = 'fail';
    let external = 0;
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/*', (route) => {
      const url = route.request().url();
      if (url.startsWith(base)) return route.fallback();
      external++;
      const cors = { 'access-control-allow-origin': '*' };
      if (mode === 'fail') return route.fulfill({ status: 500, headers: cors, body: 'x' });
      return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: '{"value":[]}' });
    });

    await page.goto(base + path);
    await page.waitForSelector('.retry-btn', { timeout: 30000 }).catch(() => {});
    const buttons = await page.locator('.retry-btn').count();
    check(buttons > 0, `${label}: przy awarii źródeł sekcje mają przycisk „Odśwież” (${buttons})`);
    check(await page.locator('.state.error').count() >= buttons, `${label}: komunikat błędu widoczny`);

    // Źródła wracają do życia → kliknięcie ponawia pobieranie i błąd znika w tej sekcji.
    mode = 'ok';
    const id = await page.locator('section.card', { has: page.locator('.retry-btn') }).first().getAttribute('id');
    const sec = page.locator(`section.card#${id}`);
    const before = external;
    if (buttons) {
      await sec.locator('.retry-btn').first().click();
      await sec.locator('.retry-btn').first().waitFor({ state: 'detached', timeout: 15000 }).catch(() => {});
      check(await sec.locator('.retry-btn').count() === 0, `${label}: po kliknięciu przycisk znika (sekcja pobrana ponownie)`);
      check(external > before, `${label}: kliknięcie wysłało nowe zapytania`);
    }
    check(errors.length === 0, `${label}: brak nieobsłużonych błędów JS${errors.length ? ' — ' + errors.join(' | ') : ''}`);
    await ctx.close();
  }

  // Ucięta albo przekręcona data w udostępnionym linku nie może wywracać całej strony.
  for (const d of ['2026-1', 'abc', '2026-02-31']) {
    const page = await browser.newPage({ serviceWorkers: 'block' });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/*', (route) => (route.request().url().startsWith(base)
      ? route.fallback()
      : route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: '{"value":[]}' })));
    await page.goto(`${base}/index.html?v=d&d=${d}`);
    await page.waitForFunction(() => document.querySelector('#date-label')?.textContent.startsWith('Dziś'), null, { timeout: 10000 }).catch(() => {});
    const label = await page.locator('#date-label').textContent();
    check(errors.length === 0 && label.startsWith('Dziś'), `link z datą „${d}” pokazuje dzisiejszą dobę (${errors[0] || label})`);
    await page.close();
  }

  // Strona otwarta przez północ przechodzi na nową dobę.
  const night = await browser.newPage({ serviceWorkers: 'block' });
  await night.clock.install({ time: new Date('2026-03-10T23:50:00+01:00') });
  await night.route('**/*', (route) => (route.request().url().startsWith(base)
    ? route.fallback()
    : route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: '{"value":[]}' })));
  await night.goto(`${base}/index.html?v=d`);
  await night.waitForFunction(() => document.querySelector('#date-label')?.textContent.startsWith('Dziś'), null, { polling: 100, timeout: 10000 }).catch(() => {});
  await night.clock.runFor('20:00');
  const nightLabel = await night.locator('#date-label').textContent();
  check(/^Dziś, .*11 marca/.test(nightLabel), `po północy widok „dziś” pokazuje nową dobę (${nightLabel})`);
  await night.close();
} finally {
  await browser.close();
  server.close();
}
process.exit(failures ? 1 : 0);
