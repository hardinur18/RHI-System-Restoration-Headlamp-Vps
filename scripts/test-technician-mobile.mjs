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
        currentRole: 'Teknisi', currentUser: {...user}, users:[user], orders, ensureOrdersForDateRange, waTemplates:[],
        async updateOrder(order) {
          if (window.failSave) throw Error('test failure');
          window.saved.push(order);
          return order;
        }
      }
    }
  `,
  usePermissions: 'export const usePermissions = () => ({hasPermission: () => true})',
  rhiApiBaseUrl: 'export const buildRhiApiUrl = path => path',
  sessionApiHeaders: 'export const getSessionApiHeaders = async () => ({})',
  mapUtils: 'export const getDistance = () => 0',
  MapCard: 'export const MapCard = () => "Peta uji"',
  orderMediaService: `
    export async function uploadOrderMedia(id, category, file) {
      if(window.failAtUpload === window.uploads.length + 1) throw Error('interrupted');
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
      import {BottomNav} from './src/app/components/BottomNav';
      import {TeknisiMobile} from './src/app/pages/TeknisiMobile';
      import {PendingVisitChanges} from './src/app/pages/orders/PendingVisitChanges';
      import {OrderPhotoViewerDialog} from './src/app/pages/orders/OrderPhotoViewerDialog';
      import {TechnicianDashboard} from './src/app/pages/technician/TechnicianDashboard';
      import {routeSections,buildItinerary} from './src/app/pages/technician/visits/visitModel';
      window.routeSections = routeSections; window.buildItinerary = buildItinerary;
      const root = createRoot(document.getElementById('root'));
      window.unmountVisits = () => root.render(null);
      window.renderVisits = () => root.render(
        <div className="appShell sidebarHidden technicianAppMode"><main className="appMain">
          <div className="workspaceViewport flush"><TeknisiMobile /></div>
          <BottomNav activeTab="teknisi-mobile" onNavigate={id=>window.nav=id}/>
        </main></div>
      );
      window.renderPending = () => root.render(<PendingVisitChanges users={[{id:'tech-a',name:'Teknisi uji'}]} />);
      window.renderQc = (pic, revision = 5) => root.render(<OrderPhotoViewerDialog
        order={{ id:'A', status:'qc', customerName:'Order uji', revision, paymentStatus:'UNPAID' }}
        tab="before" expandedTabs={{}} uploadedFiles={[]} onClose={()=>{}}
        onReview={pic ? (order,decision,note) => window.review = [order.revision,decision,note] : undefined}
      />);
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
// RHI_LOW_END=1 exercises 12 MP photos under CPU and V8 heap pressure.
const lowEnd = process.env.RHI_LOW_END === '1';
const browser = await puppeteer.launch({
  executablePath,
  headless: true,
  args: [
    '--disable-extensions', '--disable-background-networking',
    ...(lowEnd ? ['--enable-low-end-device-mode','--js-flags=--max-old-space-size=128'] : []),
  ],
});
const page = await browser.newPage();
await page.bringToFront();
const errors = [];
page.on('pageerror', (error) => {
  console.error(error.message);
  errors.push(error.message);
});
page.setDefaultTimeout(lowEnd ? 15000 : 7000);
const wait = (text) => page.waitForFunction((t) => document.body.textContent.includes(t), {}, text);
const click = async (text) => {
  await wait(text);
  await page.waitForFunction(t=>[...document.querySelectorAll('button,span')].some(el=>
    el.textContent.trim()===t && el.closest('button')?.matches(':enabled')
  ),{},text);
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
  await page.waitForSelector(selector);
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
  // A real, isolated origin enables IndexedDB. All requests stay inside this fixture.
  await page.setRequestInterception(true);
  page.on('request', request => {
    if (request.isNavigationRequest()) return request.respond({
      status:200, contentType:'text/html',
      body:'<meta name="viewport" content="width=device-width, initial-scale=1"><div id="root" style="height:100vh"></div>',
    });
    if (/^(blob:|data:)/.test(request.url())) return request.continue();
    return request.abort();
  });
  await page.setViewport({ width: 360, height: 740, isMobile: true, hasTouch: true });
  await page.emulateCPUThrottling(lowEnd ? 6 : 4);
  await page.goto('http://127.0.0.1:4179/technician/mobile');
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
    Object.defineProperty(navigator, 'geolocation', { configurable:true, value: null });
    window.open = () => { window.openedMap = true; return null; };
    window.fetch = async (url, init) => {
      if (url === '/operations/visit-changes') {
        return Response.json({
          now: Date.now(),
          pending: window.acknowledged ? [] : [{
            id: 'a', technician_id: 'tech-a', order_id: 'D', kind: 'cancelled',
            created_at: new Date(Date.now() - 300001).toISOString(),
          }],
        });
      }
      if (url === '/mobile/visit-changes/cancel/ack') {
        window.alerts = [];
        return Response.json({ acknowledged: true });
      }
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
        return Response.json(window.activeShift ? {status:'active'} : null, { status: window.failAttendance ? 503 : 200 });
      if (!url.startsWith('/mobile/technician-orders/tech-a?date=')) throw Error('Unexpected URL');
      if (window.failRead) return Response.json({}, { status: 503 });
      if (window.jobs) {
        if (url.includes('sync=1')) return Response.json({ revisions: window.jobs, alerts: window.alerts });
        // Change the assignment after the first refresh, before the outbox check.
        if (window.reassignOnCheck && ++window.inboxReads === 2) window.jobs[0].technicianId = 'tech-b';
        return Response.json({ orders: window.jobs, alerts: window.alerts });
      }
      return Response.json([
        {
          id: 'example',
          technicianId: 'tech-a',
          revision: 0,
          serviceTime: '09:00',
          status: 'pending',
          ...window.saved.at(-1),
          customerName: window.changed || 'Kunjungan ' + url.split('=')[1],
          address: 'Test', mapsUrl:'https://example.invalid/1', vehicleType:'Honda HR-V',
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
  assert(await page.$('.visitCard'));
  assert(!(await page.evaluate(() => document.body.textContent.includes('Peta uji'))));
  await click('Tampilkan peta rute');
  await wait('Belum ada titik yang terverifikasi');
  await click('Tutup peta');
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
  await page.click('[aria-label="Perbarui jadwal"]');
  await wait('Jadwal belum terverifikasi');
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
  await wait('Mulai shift');
  await page.evaluate(() => {
    window.failShift = true;
  });
  await click('Mulai shift');
  await click('Mulai Shift');
  await wait('Mulai shift');
  await page.evaluate(() => {
    window.failShift = false;
  });
  await click('Mulai shift');
  await click('Mulai Shift');
  await wait('Akhiri shift');

  // Real touch targets must clear the fixed dock at all three handset sizes.
  async function checkAction(label) {
    await wait(label);
    for (const [width, height] of [[320,568], [360,640], [360,740]]) {
      await page.setViewport({ width, height, isMobile:true, hasTouch:true });
      const hits = await page.evaluate((label) => {
        const b = [...document.querySelectorAll('.visitCard button')].find(b=>b.textContent.trim()===label);
        const rect = b.getBoundingClientRect();
        const dock = document.querySelector('.technicianDock').getBoundingClientRect();
        return rect.height >= 44 && rect.top>=0 && rect.bottom <= dock.top &&
          [.15,.5,.85].every(f => b.contains(document.elementFromPoint(rect.x+rect.width/2, rect.y+rect.height*f)));
      }, label);
      assert(hits, label+' should be fully tappable at '+width+'x'+height);
    }
    await page.tap('.visitCard .visitPrimary');
  }
  // Scrolling from the button gives immediate feedback without saving an OTW.
  await wait('Mulai OTW');
  const start = await page.$eval('.visitCard .visitPrimary', button => {
    const box = button.getBoundingClientRect();
    return { x: box.left + box.width/2, y: box.top + box.height/2, color: getComputedStyle(button).backgroundColor };
  });
  const client = await page.createCDPSession();
  await client.send('Input.dispatchTouchEvent', { type:'touchStart', touchPoints:[{x:start.x, y:start.y}] });
  await page.waitForSelector('.visitPrimary[data-touch-pressed]');
  assert.notEqual(await page.$eval('.visitCard .visitPrimary', el=>getComputedStyle(el).backgroundColor),start.color);
  await client.send('Input.dispatchTouchEvent', { type:'touchCancel', touchPoints:[] });
  await page.waitForSelector('[data-touch-pressed]', {hidden:true});
  await client.detach();
  assert.equal(await page.evaluate(()=>window.saved.length), 0);
  await checkAction('Mulai OTW');
  await checkAction('Sudah sampai');
  assert.deepEqual(await page.evaluate(() => [!!window.openedMap,!!window.nav]),[false,false]);
  await wait('Ambil foto 1');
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
  assert(
    await page.evaluate(() =>
      [...document.querySelectorAll('button')].some(
        (b) => b.textContent === 'Mulai pengerjaan' && b.disabled,
      ),
    ),
  );
  await page.evaluate(async (stress) => {
    const canvas = document.createElement('canvas');
    canvas.width = stress ? 4000 : 3000;
    canvas.height = stress ? 3000 : 1800;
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
    canvas.width = canvas.height = 0;
    const open = window.createImageBitmap.bind(window);
    window.createImageBitmap = async (...args) => {
      const bitmap = await open(...args);
      window.lastBitmap = bitmap;
      return bitmap;
    };
  }, lowEnd);
  await photo('[aria-label="Ambil foto 2 dengan kamera"]');
  await page.waitForSelector('img[alt="Foto 2"]');
  assert.deepEqual(await page.evaluate(() => [window.lastBitmap.width, window.lastBitmap.height]), [0,0]);
  // Browser without bitmap resizing still needs an oriented canvas preview.
  await page.evaluate(() => { window.createImageBitmap = undefined; });
  await photo(galleryInput);
  const dimensions = await page.evaluate(async () => Promise.all(
    [...document.querySelectorAll('.visitPhotoSlot img')].map(async img => {
      await img.decode();
      return [img.naturalWidth, img.naturalHeight];
    }),
  ));
  assert.deepEqual(dimensions, Array(2).fill([1600, lowEnd ? 1200 : 960]));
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
  assert((await page.evaluate(() => window.reads.length)) > before);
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
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'geolocation', {configurable:true, value:{
      getCurrentPosition(done) {
        window.releasePosition = () => done({coords:{ latitude:-6, longitude:106 }});
      },
    }});
  });
  await click('Mulai pengerjaan');
  await page.waitForFunction(()=>window.releasePosition && window.uploads.length===3);
  assert.equal(await page.evaluate(()=>window.saved.at(-1).status),'otw');
  await page.evaluate(()=>{
    window.releasePosition();
    Object.defineProperty(navigator, 'geolocation', {value:null});
  });
  console.log('PASS photo upload runs before GPS resolves');
  await wait('Ambil 2 foto setelah pengerjaan.');
  await photo();
  await photo(galleryInput);
  assert.equal((await page.$$('input[type=file]')).length, 0);
  async function signReport() {
    await click('Tanda tangan pelanggan');
    await page.waitForSelector('canvas');
    const pad = await page.$eval('canvas', (c) => c.getBoundingClientRect().toJSON());
    await page.mouse.move(pad.x + 25, pad.y + 50);
    await page.mouse.down();
    await page.mouse.move(pad.x + 80, pad.y + 100, { steps: 4 });
    await page.mouse.up();
    await click('Simpan');
    await page.waitForSelector('img[alt=Signature]');
  }
  await signReport();
  await page.evaluate(() => { window.failAtUpload = 5; });
  await click('Kirim untuk QC');
  await wait('Laporan belum terkirim.');
  assert.equal(await page.evaluate(() => window.uploads.length), 4);
  assert(await page.$('img[alt=Signature]'));
  await page.evaluate(() => { window.failAtUpload = null; });
  await click('Kirim untuk QC');
  await wait('Edit Foto Bukti');
  console.log('PASS resumed interrupted photo upload without sending first photo twice');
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

  const route = await page.evaluate(() => {
    window.jobs = ['done', 'reschedule', 'cancelled', 'otw', 'pending'].map((status, i) => ({
      id: 'ABCDE'[i],
      serviceTime: ['08:00', '10:00', '12:00', '15:00', '17:00'][i],
      technicianId: 'tech-a',
      status,
      revision: 4,
      customerName: 'Lokasi ' + 'ABCDE'[i],
      address: 'Tujuan ' + i,
      mapsUrl: 'https://example.invalid/' + i,
    }));
    window.alerts = [];
    window.dispatchEvent(new Event('rhi:visit-change'));
    return window.buildItinerary(window.jobs).map((v) => [v.order.id, v.orderIndex, v.order.serviceTime]);
  });
  assert.deepEqual(route, [
    ['A', 1, '08:00'],
    ['D', 2, '15:00'],
    ['E', 3, '17:00'],
  ]);
  await wait('Lokasi D');
  assert.equal(await page.$eval('.visitCard h2', el=>el.textContent),'Lokasi D');
  await click('Sudah sampai');
  await photo();
  await page.waitForSelector('img[alt="Foto 1"]');
  await page.evaluate(() => {
    window.jobs[3].status = 'cancelled';
    window.jobs[3].revision++;
    window.alerts = [{ id: 'cancel', kind: 'cancelled', order_id: 'D', visit_time: '15:00' }];
    window.dispatchEvent(new Event('rhi:visit-change'));
  });
  await wait('Kunjungan berubah atau keluar dari jadwal');
  await wait('Saya mengerti');
  assert(await page.$('img[alt="Foto 1"]'));
  assert(
    await page.evaluate(() =>
      [...document.querySelectorAll('button')].some(
        (el) => el.textContent.includes('Mulai pengerjaan') && el.matches(':disabled'),
      ),
    ),
  );
  // Older Android browsers have AbortController but no AbortSignal.timeout.
  await page.evaluate(() => { window.originalTimeout = AbortSignal.timeout; AbortSignal.timeout = undefined; });
  await click('Saya mengerti');
  await page.waitForFunction(() => !document.body.textContent.includes('Saya mengerti'));
  await page.evaluate(() => { AbortSignal.timeout = window.originalTimeout; });
  await click('Kembali ke jadwal');
  await click('Keluar & Hapus');
  await wait('2 lokasi');
  await page.waitForFunction(()=>!document.body.innerText.includes('Lokasi D'));
  assert(!(await page.evaluate(() => document.body.textContent.includes('Lokasi D'))));
  await page.waitForSelector('.visitContact:not(:disabled)');
  await page.evaluate(() => {
    window.open = () => ({
      close() {
        window.closedTab = true;
      },
      location: {
        replace() {
          window.navigated = true;
        },
      },
    });
    window.jobs[4].status = 'reschedule';
    window.jobs[4].revision++;
    [...document.querySelectorAll('button')].find((b) => b.textContent.includes('Buka Maps')).click();
  });
  await page.waitForFunction(() => window.closedTab);
  assert(!(await page.evaluate(() => window.navigated)));
  await page.evaluate(() => {
    window.jobs[4].status = 'qc';
    window.jobs[4].revision++;
    window.dispatchEvent(new Event('online'));
  });
  await wait('Menunggu QC');
  await page.evaluate(() => {
    window.jobs.push({id:'F', customerName:'Lokasi F', technicianId:'tech-a',status:'pending', revision:1, serviceTime:'19:00'});
    window.dispatchEvent(new Event('rhi:visit-change'));
  });
  await wait('Lokasi F');
  await page.evaluate(() => [...document.querySelectorAll('.visitQueue button')].find(b=>b.textContent.includes('Lokasi E'))?.click());
  const writes = await page.evaluate(() => window.saved.length);
  await click('Lihat kunjungan berikutnya');
  await wait('Mulai OTW');
  assert.equal(await page.$eval('.visitCard h2', el=>el.textContent),'Lokasi F');
  assert.equal(await page.evaluate(() => window.saved.length), writes);
  await page.evaluate(() => { window.jobs.pop();window.dispatchEvent(new Event('rhi:visit-change')); });
  await wait('2 lokasi');
  await click('Akhiri shift');
  await click('Selesaikan Shift');
  await wait('Shift selesai');
  await page.waitForFunction(() => !document.body.textContent.includes('Akhiri shift'));
  console.log(
    'PASS route renumbering, live cancellation with draft, acknowledgement, stale Maps and shift with open QC',
  );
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
  await page.evaluate(() => window.renderQc(false));
  await wait('Dokumentasi Pekerjaan');
  assert(!(await page.$('[aria-label="Catatan perbaikan"]')));
  await page.evaluate(() => window.renderQc(true));
  await wait('Setujui & selesaikan');
  const approveDisabled = () =>
    page.evaluate(() =>
      [...document.querySelectorAll('button')]
        .find((b) => b.textContent.includes('Setujui & selesaikan'))
        .matches(':disabled'),
    );
  assert(await approveDisabled());
  await page.type('[aria-label="Catatan perbaikan"]', 'Foto buram');
  await click('Minta perbaikan');
  assert.deepEqual(await page.evaluate(() => window.review), [5, 'correct', 'Foto buram']);
  await page.click('.orderPhotoDialog input[type=checkbox]');
  assert(await approveDisabled());
  await page.evaluate(() => window.renderQc(true, 6));
  await page.waitForFunction(() => !document.querySelector('.orderPhotoDialog input[type=checkbox]').checked);
  assert(await approveDisabled());
  await page.click('.orderPhotoDialog input[type=checkbox]');
  assert(!(await approveDisabled()));
  await click('Setujui & selesaikan');
  assert.deepEqual(await page.evaluate(() => window.review), [6, 'approve', '']);
  assert.deepEqual(errors, []);
  console.log('PASS PIC review UI, correction, revision reset and explicit approval');
  await page.evaluate(() => window.renderPending());
  await wait('Teknisi uji');
  await wait('Hubungi teknisi');
  await page.evaluate(() => {
    window.acknowledged = true;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.waitForFunction(() => !document.body.textContent.includes('Hubungi teknisi'));
  assert.deepEqual(errors, []);
  console.log('PASS five-minute PIC reminder and acknowledgement refresh');

  async function closeSchedule() {
    await page.evaluate(() => window.unmountVisits());
    await page.waitForSelector('.technicianMobilePage', {hidden:true});
  }
  async function prepareReport(id) {
    await page.evaluate((id) => {
      window.activeShift = true;
      window.jobs = [{id, technicianId:'tech-a', status:'working', revision:1,
        serviceDate:new Date(Date.now()+7*3600000).toISOString().slice(0,10),
        serviceTime:'10:00', customerName:'Tes antrean'}];
      window.alerts = [];
      window.renderVisits();
    },id);
    await page.waitForSelector(cameraInput);
    await page.evaluate(()=>window.dispatchEvent(new Event('offline')));
    await wait('Jadwal belum terverifikasi');
    await photo();
    await photo(galleryInput);
    await signReport();
    await wait('Draf tersimpan di HP');
  }
  const savedBefore = await page.evaluate(()=>window.saved.length);
  await prepareReport('offline');
  await closeSchedule();
  await page.evaluate(()=>window.renderVisits());
  await page.waitForSelector('img[alt=Signature]');
  assert.equal(await page.evaluate(()=>window.saved.length),savedBefore);
  await page.evaluate(()=>window.dispatchEvent(new Event('offline')));
  await click('Antrekan laporan');
  await wait('Batalkan antrean');
  await click('Batalkan antrean');
  await page.waitForFunction(()=>!document.body.innerText.includes('Batalkan antrean'));
  await click('Antrekan laporan');
  await wait('Batalkan antrean');
  assert.equal(await page.evaluate(()=>window.saved.length),savedBefore);
  await closeSchedule();
  await page.evaluate(()=>window.renderVisits());
  await wait('Edit Foto Bukti');
  assert.deepEqual(await page.evaluate(()=>window.saved.slice(-1).map(row=>[row.id,row.status,row.photos.after.length])),[['offline','qc',2]]);
  assert.equal(await page.evaluate(()=>window.saved.length),savedBefore+1);
  console.log('PASS offline draft photos, signature, cancellation and exactly one confirmed QC after remount');
  await closeSchedule();
  await prepareReport('stale');
  await click('Antrekan laporan');
  await wait('Batalkan antrean');
  const uploadsBefore = await page.evaluate(()=>window.uploads.length);
  await page.evaluate(()=>{
    window.jobs[0].status='cancelled';
    window.jobs[0].revision++;
    window.dispatchEvent(new Event('online'));
  });
  await wait('Kunjungan berubah atau keluar dari jadwal');
  await click('Kembali ke jadwal');
  await click('Keluar & Hapus');
  await wait('Jadwal kosong');
  assert.equal(await page.evaluate(()=>window.uploads.length),uploadsBefore);
  assert.equal(await page.evaluate(()=>window.saved.length),savedBefore+1);
  console.log('PASS cancellation while offline blocks queued uploads');
  await closeSchedule();
  await prepareReport('reassigned');
  await click('Antrekan laporan');
  await wait('Batalkan antrean');
  await page.evaluate(()=>{
    window.reassignOnCheck=true;
    window.inboxReads=0;
    window.dispatchEvent(new Event('online'));
  });
  await wait('Kunjungan berubah atau keluar dari jadwal');
  assert.equal(await page.evaluate(()=>window.uploads.length),uploadsBefore);
  assert.equal(await page.evaluate(()=>window.saved.length),savedBefore+1);
  await click('Kembali ke jadwal');
  await click('Keluar & Hapus');
  await page.waitForFunction(()=>!document.body.innerText.includes('Kunjungan berubah atau keluar dari jadwal'));
  console.log('PASS fresh assignment check blocks stale retry after reconnect');
  const date = await page.evaluate(()=>{
    const now=Date.now()+86400000;
    Date.now=()=>now;
    document.dispatchEvent(new Event('visibilitychange'));
    return new Date(now+7*3600000).toISOString().slice(0,10);
  });
  await page.waitForFunction(date=>window.reads.some(url=>url.includes('date='+date+'&inbox=1')) &&
    document.querySelector('.visitDate h1')?.textContent==='Jadwal hari ini',{},date);
  await wait('Performa perangkat');
  assert.deepEqual(errors, []);
  console.log('PASS WIB rollover after resume and local device metrics');
} catch (e) {
  console.log(await page.evaluate(() => document.body.innerText.slice(-540)));
  throw e;
} finally {
  await browser.close();
}
