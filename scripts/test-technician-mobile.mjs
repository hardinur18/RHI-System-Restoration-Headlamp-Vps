// Run after npm run build. No login, external traffic or operational data.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { build } from 'esbuild';
import puppeteer from 'puppeteer-core';

const assetDir = (process.argv[2] || 'dist') + '/assets';
const assets = readdirSync(assetDir);
const css = assets
  .filter((name) => /^index-.*\.css$/.test(name))
  .map((name) => readFileSync(assetDir + '/' + name, 'utf8'))
  .join('\n');
assert(css);
for (const name of ['TeknisiMobile', 'TechnicianDashboard']) {
  const visited = new Set();
  function inspect(file) {
    if (visited.has(file)) return;
    visited.add(file);
    assert.doesNotMatch(file, /^vendor-(pdf|charts|map)-/);
    const body = readFileSync(assetDir + '/' + file, 'utf8');
    for (const match of body.matchAll(/(?:from|import)\s*["']\.\/([^"']+\.js)["']/g)) inspect(match[1]);
  }
  inspect(assets.find((file) => file.startsWith(name + '-') && file.endsWith('.js')));
}

const stubs = {
  'master-data/context': `
    const user = {id: 'tech-a', role: 'Teknisi', status:'active'};
    const orders = [{id: 'test', technicianId:user.id, serviceDate:new Date().toLocaleDateString('sv-SE'), status:'pending'}];
    const ensureOrdersForDateRange = async () => {};
    export function useMasterData(){
      return {
        currentUser: {...user}, users:[user], orders, ensureOrdersForDateRange, waTemplates:[],
        async updateOrder(order) {
          if (window.failSave) throw Error('test failure');
          window.saved.push(order);
          return order;
        }
      }
    }
  `,
  usePermissions: 'export const usePermissions = () => ({hasPermission: () => false})',
  rhiApiBaseUrl: 'export const buildRhiApiUrl = path => path',
  sessionApiHeaders: 'export const getSessionApiHeaders = async () => ({})',
  mapUtils: 'export const getDistance = () => 0',
  MapCard: 'export const MapCard = () => "Peta uji"',
  orderMediaService: `
    export async function uploadOrderMedia(id, category, file) {
      window.uploads.push({id,category,size:file.size});
      const url = 'test-' + window.uploads.length;
      return { url };
    }
    export async function removeOrderMedia(id, category, urls) { window.removed.push(...urls); }
  `,
};
const { outputFiles } = await build({
  stdin: {
    contents: `
      import React from 'react';
      import {createRoot} from 'react-dom/client';
      import {TeknisiMobile} from './src/app/pages/TeknisiMobile';
      import {TechnicianDashboard} from './src/app/pages/technician/TechnicianDashboard';
      import {routeSections} from './src/app/pages/technician/visits/visitModel';
      window.routeSections = routeSections;
      const root = createRoot(document.getElementById('root'));
      window.renderVisits = () => root.render(<TeknisiMobile />);
      window.renderDashboard = () => root.render(<TechnicianDashboard />);
      window.renderVisits();
    `,
    loader: 'tsx',
    resolveDir: process.cwd(),
  },
  jsx: 'automatic',
  bundle: true,
  write: false,
  format: 'iife',
  define: { 'import.meta.env': '{}', 'process.env.NODE_ENV': '"production"' },
  plugins: [
    {
      name: 'technician-fixtures',
      setup(b) {
        b.onResolve({ filter: /.*/ }, (args) => {
          const path = Object.keys(stubs).find((key) => args.path.endsWith('/' + key));
          if (path) return { path, namespace: 'fixture' };
        });
        b.onLoad({ filter: /.*/, namespace: 'fixture' }, (args) => ({ contents: stubs[args.path] }));
      },
    },
  ],
});

const executablePath = [
  process.env.CHROME_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/chromium',
  '/usr/bin/google-chrome',
].find((file) => file && existsSync(file));
const browser = await puppeteer.launch({
  executablePath,
  headless: true,
  args: ['--disable-extensions', '--disable-background-networking'],
});
const page = await browser.newPage();
await page.bringToFront();
const errors = [];
page.on('pageerror', (error) => {
  console.error(error.message);
  errors.push(error.message);
});
page.setDefaultTimeout(7000);
const wait = (text) => page.waitForFunction((t) => document.body.textContent.includes(t), {}, text);
const click = async (text) => {
  await wait(text);
  await page.evaluate((t) => {
    const el = [...document.querySelectorAll('button,span')]
      .reverse()
      .find((el) => el.textContent.trim() === t);
    if (!el || el.closest('button')?.disabled) throw Error('Action unavailable: ' + t);
    el.click();
  }, text);
};
const cameraInput = 'input[type=file][capture="environment"]:not(:disabled)';
const galleryInput = 'input[type=file]:not([capture]):not(:disabled)';
const photo = async (selector = cameraInput) => {
  await page.evaluate((selector) => {
    const input = document.querySelector(selector);
    if (input?.accept !== 'image/*') throw Error('Expected an image picker: ' + selector);
    const data = new DataTransfer();
    data.items.add(window.photo);
    input.files = data.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, selector);
  await page.waitForFunction(() => !document.body.textContent.includes('Menyiapkan foto'));
};
try {
  await page.setOfflineMode(true);
  await page.setViewport({ width: 360, height: 740, isMobile: true, hasTouch: true });
  await page.emulateCPUThrottling(4);
  await page.setContent(
    '<meta name="viewport" content="width=device-width, initial-scale=1"><div id="root" style="height:100vh"></div>',
  );
  await page.addStyleTag({ content: css.replace(/@import"[^"]+";/g, '') });
  await page.evaluate(() => {
    Object.assign(window, { reads: [], saved: [], uploads: [], removed: [], urls: new Set() });
    const create = URL.createObjectURL.bind(URL),
      revoke = URL.revokeObjectURL.bind(URL);
    URL.createObjectURL = (blob) => {
      const url = create(blob);
      window.urls.add(url);
      return url;
    };
    URL.revokeObjectURL = (url) => {
      window.urls.delete(url);
      revoke(url);
    };
    Object.defineProperty(navigator, 'geolocation', { value: null });
    window.open = () => null;
    window.fetch = async (url, init) => {
      if (url === '/mobile/visit-status') {
        const { status, report, id, revision } = JSON.parse(init.body);
        if (window.noAck) throw Error('offline');
        if (window.failSave) return Response.json({}, { status: 409 });
        const photos = { ...window.saved.at(-1)?.photos };
        if (report.beforePhotos) photos.before = report.beforePhotos;
        if (report.afterPhotos) photos.after = report.afterPhotos;
        if (report.signature) photos.signature = [report.signature];
        const next = { id, status, revision: revision + 1, photos };
        window.saved.push(next);
        return Response.json(next);
      }
      if (url === '/shifts' && init.method === 'POST')
        return Response.json({}, { status: window.failShift ? 500 : 200 });
      window.reads.push(url);
      if (window.slow) await new Promise((resolve) => setTimeout(resolve, 700));
      if (url.startsWith('/shifts/tech-a/'))
        return Response.json(null, { status: window.failAttendance ? 503 : 200 });
      if (!url.startsWith('/mobile/technician-orders/tech-a?date=')) throw Error('Unexpected URL');
      if (window.failRead) return Response.json({}, { status: 503 });
      return Response.json([
        {
          id: 'example',
          technicianId: 'tech-a',
          revision: 0,
          serviceTime: '09:00',
          status: 'pending',
          customerName: window.changed || 'Kunjungan ' + url.split('=')[1],
          address: 'Test',
        },
        { id: 'skip', status: 'reschedule', customerName: 'Dijadwal ulang' },
        { id: 'skip2', status: 'cancelled', customerName: 'Dibatalkan' },
      ]);
    };
  });
  await page.addScriptTag({ content: outputFiles[0].text });
  await wait('Kunjungan ');
  assert.deepEqual(await page.evaluate(() => window.routeSections([1, 2, null, 4, 5, null, 7])), [
    { start: 0, points: [1, 2] },
    { start: 3, points: [4, 5] },
    { start: 6, points: [7] },
  ]);
  await page.evaluate(() => window.renderVisits());
  await page.waitForSelector('[aria-label="Tutup daftar kunjungan"]');
  for (const delta of [160, -160]) {
    await new Promise((resolve) => setTimeout(resolve, 320));
    const box = await page.$eval('.technicianMobileSheetHandle', (node) =>
      node.getBoundingClientRect().toJSON(),
    );
    const finger = await page.touchscreen.touchStart(170, box.top + 10);
    await finger.move(170, box.top + 10 + delta);
    await finger.end();
    await page.waitForSelector(
      delta > 0 ? '[aria-label="Buka daftar kunjungan"]' : '[aria-label="Tutup daftar kunjungan"]',
    );
  }
  assert.equal(await page.evaluate(() => window.reads.length), 2);
  const today = await page.evaluate(() => window.reads[1].split('=')[1]);
  await page.evaluate(() => {
    window.slow = true;
  });
  await page.click('[aria-label="Hari berikutnya"]');
  await wait('Memuat jadwal');
  await page.evaluate(() => {
    window.slow = false;
  });
  await page.click('[aria-label="Hari sebelumnya"]');
  await wait('Kunjungan ' + today);
  await new Promise((resolve) => setTimeout(resolve, 850));
  assert(await page.evaluate((day) => document.body.textContent.includes('Kunjungan ' + day), today));
  await page.evaluate(() => {
    window.failRead = true;
  });
  await click('Perbarui jadwal');
  await wait('Jadwal terakhir ditampilkan');
  await wait('Kunjungan ' + today);
  await page.evaluate(() => {
    window.failRead = false;
    window.changed = 'Perubahan PIC';
    window.dispatchEvent(new Event('online'));
  });
  await wait('Perubahan PIC');
  assert(!(await page.evaluate(() => /Dijadwal ulang|Dibatalkan/.test(document.body.textContent))));
  await page.evaluate(() => {
    window.changed = '';
    window.failRead = true;
  });
  await page.click('[aria-label="Hari berikutnya"]');
  await wait('Coba lagi');
  assert(!(await page.evaluate(() => /Jadwal kosong|Kunjungan 20/.test(document.body.textContent))));
  await page.evaluate(() => {
    window.failRead = false;
    window.failAttendance = true;
  });
  await click('Coba lagi');
  await wait('Absensi belum terbaca');
  await wait('Kunjungan ');
  await page.evaluate(() => {
    window.failAttendance = false;
  });
  await click('Coba lagi');
  await wait('Kunjungan ');
  await page.click('[aria-label="Hari sebelumnya"]');
  await wait('Kunjungan ' + today);
  console.log('PASS scoped reads, day switching, failure and retry');
  await wait('MULAI SHIFT');
  await page.evaluate(() => {
    window.failShift = true;
  });
  await click('MULAI SHIFT');
  await click('Mulai Shift');
  await wait('MULAI SHIFT');
  await page.evaluate(() => {
    window.failShift = false;
  });
  await click('MULAI SHIFT');
  await click('Mulai Shift');
  await wait('SELESAI SHIFT');
  await click('TERJADWAL');
  await click('OTW JALAN');
  await click('Ya, Lanjutkan');
  await click('Sampai & mulai kerja');
  await wait('Ambil foto 1');
  // The detail sheet slides into place. Wait for stable tap coordinates on throttled devices.
  await page.$eval('.technicianMobileDetailSheet', async (sheet) => {
    await Promise.all(sheet.getAnimations().map(animation => animation.finished));
  });
  assert.equal((await page.$$(cameraInput)).length, 2);
  assert.equal((await page.$$(galleryInput)).length, 1);
  // Verify real taps open the picker and cancelling leaves the form untouched.
  for (const [name, capture] of [
    ['Ambil foto 1 dengan kamera', 'environment'],
    ['Ambil foto 2 dengan kamera', 'environment'],
    ['Pilih dari galeri', null],
  ]) {
    const label = `label:has(input[aria-label="${name}"])`;
    const control = await page.$eval(label, (el) => ({
      height: el.getBoundingClientRect().height,
      capture: el.control.getAttribute('capture'),
    }));
    assert.equal(control.capture, capture);
    assert(control.height >= 44, name);
    const [picker] = await Promise.all([page.waitForFileChooser(), page.tap(label)]);
    await picker.cancel();
  }
  assert(await page.evaluate(() =>
    [...document.querySelectorAll('button')].some(b => b.textContent === 'Mulai pengerjaan' && b.disabled),
  ));
  await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 3000;
    canvas.height = 1800;
    const ctx = canvas.getContext('2d');
    const pixels = ctx.createImageData(canvas.width, canvas.height);
    for (let i = 0; i < pixels.data.length; i += 4) {
      pixels.data[i] = (i * 7) % 251;
      pixels.data[i + 1] = i % 79;
      pixels.data[i + 3] = 255;
    }
    ctx.putImageData(pixels, 0, 0);
    const jpeg = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.98));
    window.photo = new File([jpeg], 'test.jpg', { type: jpeg.type });
  });
  await photo('[aria-label="Ambil foto 2 dengan kamera"]');
  await page.waitForSelector('img[alt="Foto 2"]');
  await photo(galleryInput);
  assert.equal((await page.$$('input[type=file]')).length, 0);
  await page.click('[aria-label="Hapus foto 2"]');
  await page.waitForSelector(galleryInput);
  console.log('PASS camera slots, picker cancellation, gallery fallback, two-photo limit and removal');
  assert(await page.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }))));
  const before = await page.evaluate(() => window.reads.length);
  await page.evaluate(() => {
    window.dispatchEvent(new Event('online'));
    window.noAck = true;
  });
  await click('Mulai pengerjaan');
  await page.waitForFunction(() => window.uploads.length === 1);
  await page.waitForFunction(() =>
    [...document.querySelectorAll('button')].some(
      (b) => b.textContent.includes('Mulai pengerjaan') && !b.disabled,
    ),
  );
  assert.equal(await page.evaluate(() => window.removed.length), 0);
  assert.equal(await page.evaluate(() => window.reads.length), before);
  await page.evaluate(() => {
    window.noAck = false;
    window.failSave = true;
  });
  await click('Mulai pengerjaan');
  await page.waitForFunction(() => window.removed.length === 1);
  assert.equal(await page.evaluate(() => document.querySelectorAll('img[alt="Foto 1"]').length), 1);
  await page.evaluate(() => {
    window.failSave = false;
  });
  await click('Mulai pengerjaan');
  await wait('Ambil 2 foto setelah pengerjaan.');
  await photo();
  await photo(galleryInput);
  assert.equal((await page.$$('input[type=file]')).length, 0);
  await click('Ketuk untuk tanda tangan');
  await page.waitForSelector('canvas');
  const pad = await page.$eval('canvas', (c) => c.getBoundingClientRect().toJSON());
  await page.mouse.move(pad.x + 25, pad.y + 50);
  await page.mouse.down();
  await page.mouse.move(pad.x + 80, pad.y + 100, { steps: 4 });
  await page.mouse.up();
  await click('Simpan');
  await page.waitForSelector('img[alt=Signature]');
  await click('Selesai & ajukan QC');
  await wait('Edit Foto Bukti');
  await page.waitForFunction(() => window.urls.size === 0);
  const result = await page.evaluate(() => ({
    saved: window.saved.map((o) => o.status),
    categories: window.uploads.map((u) => u.category),
    input: window.photo.size,
    output: window.uploads[0].size,
  }));
  assert.deepEqual(result.saved, ['otw', 'working', 'qc']);
  assert.deepEqual(result.categories, ['before', 'before', 'before', 'after', 'after', 'signature']);
  assert(result.output < result.input);
  console.log(
    'PASS failed shift, attendance, OTW, failed save, retry, photos, signature, QC and URL cleanup',
    result,
  );
  const original = await page.evaluate(() => window.saved.at(-1));
  assert.deepEqual(original.photos, {
    before: ['test-3'],
    after: ['test-4', 'test-5'],
    signature: ['test-6'],
  });
  for (const key of ['lat', 'lng', 'orderIndex', 'mapStatus', 'distanceFromPrev', 'point']) {
    assert(!Object.hasOwn(original, key), 'Unexpected map field: ' + key);
  }
  await click('Edit Foto Bukti');
  await page.click('[aria-label="Hapus foto 1"]');
  await photo();
  await page.evaluate(() => {
    window.failSave = true;
  });
  await click('Simpan perubahan');
  await page.waitForFunction(() => window.removed.includes('test-7'));
  assert.deepEqual(await page.evaluate(() => window.removed), ['test-2', 'test-7']);
  assert.deepEqual(await page.evaluate(() => window.saved.at(-1)), original);
  await page.evaluate(() => {
    window.failSave = false;
  });
  await click('Simpan perubahan');
  await wait('Edit Foto Bukti');
  await page.waitForFunction(() => window.urls.size === 0);
  assert.deepEqual(await page.evaluate(() => window.removed), ['test-2', 'test-7', 'test-4']);
  assert.deepEqual(await page.evaluate(() => window.saved.at(-1).photos), {
    before: ['test-3'],
    after: ['test-5', 'test-8'],
    signature: ['test-6'],
  });
  console.log('PASS photo replacement rollback, retry, and original order coordinates');
  await page.evaluate(() => window.renderDashboard());
  await wait('Grafik Status Harian');
  await page.waitForSelector('.technicianDashboardChartCard');
  await page.evaluate(() => document.querySelector('.technicianDashboardChartCard').scrollIntoView());
  await page.waitForSelector('.recharts-surface');
  await page.evaluate(() =>
    [...document.querySelectorAll('.technicianDashboardChartCard')].at(-1).scrollIntoView(),
  );
  await page.waitForFunction(() => document.querySelectorAll('.recharts-wrapper').length === 2);
  assert.deepEqual(errors, []);
  console.log('PASS deferred dashboard charts');
} catch (e) {
  console.log(await page.evaluate(() => document.body.innerText.slice(-540)));
  throw e;
} finally {
  await browser.close();
}
