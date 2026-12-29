// Build a local fixture with VITE_RHI_API_URL=http://127.0.0.1:4179
// VITE_RHI_PUBLIC_KEY=fixture-only VITE_RHI_PROJECT_ID=rhi-vps npm run build -- --outDir .tmp/tech-start-after
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import puppeteer from 'puppeteer-core';

const root = process.argv[2] || '.tmp/tech-start-after';
const origin = 'http://127.0.0.1:4179';
const browser = await puppeteer.launch({
  executablePath: [
    process.env.CHROME_PATH,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/chromium',
    '/usr/bin/google-chrome',
  ].find((p) => p && existsSync(p)),
  headless: true,
  args: ['--disable-background-networking', '--disable-extensions'],
});
const user = {
  id: 'fixture-tech',
  email: 'test@example.invalid',
  role: 'authenticated',
  user_metadata: {},
  app_metadata: {},
};
const profile = {
  ...user,
  name: 'Teknisi Uji',
  role: 'Teknisi',
  status: 'active',
  created_at: new Date().toISOString(),
};
const permissions = ['dashboard.view', 'dashboard.view_teknisi', 'teknisi.view_mobile', 'order.view'];
const visit = {
  id: 'test-order',
  customerPhone: '08000000000',
  address: 'Alamat uji',
  vehicleType: 'Honda HR-V',
  customerName: 'Kunjungan Uji',
  serviceTime: '09:00',
  status: 'pending',
  technicianId: user.id,
};
const fixturePart = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
const session = {
  user,
  expires_in: 3600,
  token_type: 'bearer',
  refresh_token: 'fixture-only',
  access_token: [
    fixturePart({ typ: 'JWT' }),
    fixturePart({ iss: origin + '/auth/v1', sub: user.id, exp: Math.floor(Date.now() / 1000) + 3600 }),
    fixturePart('test-only'),
  ].join('.'),
};
async function checkLogin(scenario) {
  const context = await browser.createBrowserContext();
  const page = await context.newPage();
  const baseline = scenario === 'before';
  const noMobile = scenario === 'denied';
  const isCS = scenario === 'cs';
  const dashboard = scenario === 'dashboard';
  const desktop = scenario === 'desktop';
  const role = isCS ? 'CS' : 'Teknisi';
  const granted = isCS
    ? ['dashboard.view', 'dashboard.view_cs', 'order.view']
    : permissions.filter((key) => !noMobile || key !== 'teknisi.view_mobile');
  const requests = [],
    errors = [],
    scripts = [],
    styles = [];
  let docs = 0;
  const orderFilters = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') console.error(msg.text().slice(0, 170));
  });
  await page.setViewport({
    width: desktop ? 1366 : 360,
    height: 740,
    isMobile: !desktop,
    hasTouch: !desktop,
  });
  await page.emulateCPUThrottling(4);
  await page.setBypassServiceWorker(true);
  await page.evaluateOnNewDocument(() => {
    Object.defineProperty(navigator, 'serviceWorker', { value: undefined });
    window.WebSocket = class {
      send() {}
      close() {}
      addEventListener() {}
    };
  });
  await page.setRequestInterception(true);
  page.on('request', async (req) => {
    const url = new URL(req.url());
    const path = url.pathname;
    if (url.origin !== origin) return req.respond({ status: 204, body: '' });
    if (req.isNavigationRequest()) {
      docs++;
      return req.respond({ contentType: 'text/html', body: readFileSync(root + '/index.html') });
    }
    if (path.startsWith('/assets/') || path.endsWith('.png')) {
      const ext = path.split('.').pop();
      if (ext === 'css') styles.push(path);
      if (ext === 'js') scripts.push(path.split('/').pop());
      return req.respond({
        contentType: { css: 'text/css', js: 'text/javascript', png: 'image/png' }[ext],
        body: readFileSync(root + path),
      });
    }
    const key = path.replace('/functions/v1/make-server-f781cd00', '');
    if (key === '/manifest.webmanifest')
      return req.respond({ contentType: 'application/manifest+json', body: '{}' });
    requests.push(key);
    if (key === '/rest/v1/orders') orderFilters.push(url.searchParams.get('technician_id'));
    let body = [];
    if (key === '/auth/v1/token') body = session;
    if (key === '/auth/v1/user') body = user;
    if (key === '/rest/v1/profiles') body = [{ ...profile, role }];
    if (key === '/permissions/me') body = { data: { effectivePermissions: granted } };
    if (key.startsWith('/shifts/'))
      body = desktop || scenario === 'pwa' ? { status: 'active', startTime: new Date().toISOString() } : null;
    if (key.startsWith('/mobile/technician-orders/')) body = [scenario === 'pwa' ? {...visit, status:'working', revision:1} : visit];
    if (key.startsWith('/app-data'))
      body = {
        rows: [
          {
            id: 'fixture',
            name: 'Contoh',
            status: 'active',
            message: 'Pesan uji',
            category: 'Teknisi',
            title: 'Uji',
          },
        ],
      };
    if (desktop && key === '/app-data/wa_templates') body.rows.push({ id: 'no-message' });
    await delay(120);
    if (!page.isClosed()) await req.respond({ contentType: 'application/json', body: JSON.stringify(body) });
  });
  try {
    await page.goto(origin + (dashboard ? '/dashboard/' : scenario === 'pwa' ? '/' : '/login/'), {
      waitUntil: 'domcontentloaded',
    });
    await page.waitForSelector('input[type=email]', { timeout: 5000 });
    await page.type('input[type=email]', user.email);
    await page.type('input[type=password]', 'fixture-only');
    const start = Date.now();
    await page.click('button[type=submit]');
    await page.waitForSelector('.mobileNavBar', { timeout: 8000 });
    if (noMobile || dashboard || isCS) {
      await page.waitForSelector(isCS ? '.mobileNavBar:not(.technicianDock)' : '.technicianDashboardPage', {
        timeout: 6000,
      });
      await delay(500);
      assert.equal(new URL(page.url()).pathname, '/dashboard/');
      assert(!requests.some((k) => k.startsWith('/mobile/')));
      if (!isCS) assert.deepEqual(orderFilters, ['eq.' + user.id]);
      else assert(requests.includes('/app-data/branches'));
      assert.deepEqual(errors, []);
      console.log('PASS', scenario);
      return;
    }
    console.log('Dock', Date.now() - start, page.url());
    if (baseline) {
      await page.waitForFunction(
        () => [...document.querySelectorAll('nav button')].some((b) => b.innerText.includes('Jadwal Saya')),
        { timeout: 3500 },
      );
      await page.evaluate(() =>
        [...document.querySelectorAll('nav button')].find((b) => b.innerText.includes('Jadwal Saya')).click(),
      );
    }
    await page.waitForFunction(
      () =>
        document.body.innerText.includes('Kunjungan Uji') &&
        !document.body.innerText.includes('Memuat absensi'),
      { timeout: 6000 },
    );
    console.log('Visits ready (ms)', Date.now() - start);
    if (!baseline) {
      assert.equal(new URL(page.url()).pathname, '/technician/mobile');
      assert.equal(docs, 1);
      assert(styles.length && styles.every(path => path.startsWith('/assets/index-')), styles.join(', '));
      assert(await page.$('.visitCard'));
      assert(!requests.some(k => k.includes('/road/route')));
      assert(!scripts.some((k) => /^(Dashboard-|TechnicianDashboard-|vendor-(map|charts|pdf)-)/.test(k)));
      assert.equal(await page.$eval('.technicianDock', (nav) => getComputedStyle(nav).display), 'grid');

      assert(await page.evaluate(() => {
        const action = document.querySelector('.visitPrimary').getBoundingClientRect();
        return action.top >= 0 && action.bottom < document.querySelector('.technicianDock').getBoundingClientRect().top;
      }));
      if (process.env.SCREENSHOT) await page.screenshot({ path: '.tmp/tech-view.png' });
    }
    await delay(2400);
    assert(await page.$('.technicianMobilePage'));
    console.log(scenario, { docs, apiRequests: requests.length, scripts: scripts.length, errors });
    if (!baseline) {
      assert.equal(requests.filter((k) => k.startsWith('/shifts/')).length, 1);
      assert.equal(requests.filter((k) => k.startsWith('/mobile/technician-orders/')).length, 1);
      assert.equal(requests.filter((k) => k === '/rest/v1/profiles').length, 1);
      assert(!requests.some((k) => k.startsWith('/app-data/') && k !== '/app-data/wa_templates'));
      assert.deepEqual(orderFilters, []);
      if (scenario === 'pwa') {
        await page.evaluate(()=>window.dispatchEvent(new Event('offline')));
        await page.waitForFunction(()=>document.body.innerText.includes('Jadwal belum terverifikasi'));
        assert.equal(await page.$('.rhiOfflineCover'),null);
        assert(await page.$('.visitCard input[type=file]:not(:disabled)'));
        await page.evaluate(()=>window.dispatchEvent(new Event('online')));
        await page.waitForFunction(()=>!document.body.innerText.includes('Jadwal belum terverifikasi'));
        console.log('PASS active visit editor stays available offline');
      }
      if (scenario === 'after') {
        await page.tap('.technicianDock button:last-child');
        await delay(600);
        assert.equal(requests.filter(k=>k.startsWith('/mobile/technician-orders/')).length, 2);
        assert.deepEqual(orderFilters, []);
        console.log('PASS dock refresh loads the active technician schedule');
      }
      if (desktop) {
        await page.click('button:has([aria-label="WhatsApp"])');
        await page.waitForFunction(() => document.body.innerText.includes('Pesan uji'), { timeout: 2000 });
        await page.keyboard.press('Escape');
        await delay(200);
      }
      await page.click('.technicianDock button:first-child');
      await page.waitForSelector('.technicianDashboardPage', { timeout: 4000 });
      await delay(500);
      assert.deepEqual(orderFilters, ['eq.' + user.id]);
      assert(!requests.some((k) => k.includes('daily_ads') || k.includes('ad_accounts')));
      if (scenario === 'pwa') {
        await page.evaluate(()=>window.dispatchEvent(new Event('offline')));
        await page.waitForSelector('.rhiOfflineCover',{timeout:3000});
        console.log('PASS offline cover remains outside the editor');
      }
      console.log('PASS', scenario, 'daily visits, dock, scoped dashboard');
    }
    assert.deepEqual(errors, []);
  } catch (error) {
    console.log(
      page.url(),
      requests,
      errors,
      await page.evaluate(() => document.body.innerText.slice(0, 400)),
    );
    throw error;
  } finally {
    await context.close();
  }
}
try {
  for (const scenario of process.argv.slice(3).length
    ? process.argv.slice(3)
    : ['after', 'dashboard', 'pwa', 'denied', 'cs', 'desktop']) {
    await checkLogin(scenario);
  }
} finally {
  await browser.close();
}
