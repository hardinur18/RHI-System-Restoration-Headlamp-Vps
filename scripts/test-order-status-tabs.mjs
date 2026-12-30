import { build } from 'esbuild';
import puppeteer from 'puppeteer-core';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

// Run after npm run build. All orders are synthetic and all network access is blocked.
const assets = process.env.RHI_TEST_ASSETS || 'dist/assets';
const fixture = `
  const day = new Date().toLocaleDateString('sv-SE');
  const statuses = ['pending','otw','working','qc','teknisi_completed','processing','done','reschedule','cancelled'];
  const data = {
    currentRole:window.testRole || 'Owner', currentUser:{id:'qa',role:window.testRole || 'Owner',name:'QA'},
    updateOrderPatch:async (id, patch, options) => {window.saves.push({id,patch,options});},
    users:Array.from({length:20}, (_,i)=>({id:'t'+i,name:'Teknisi '+i,status:'active',role:'Teknisi'})),
    services:[], vehicles:[], branches:[], activeBranches:[], areas:[], payments:[{id:'qr',name:'QRIS',accountType:'qris'}], waTemplates:[],
    leads:[], platforms:[], subChannels:[], cancelReasons:[], technicianSchedules:[], prospectBookings:[],
    adAccounts:[], adAccountAssignments:[], adAccountOwnerAssignments:[],
    isOrdersLoading:false, ensureOrdersForDateRange:async()=>{window.loads++},
    orders:Array.from({length:10000},(_,i)=>({
      revision:7,id:'TEST-'+i,customerName:'Test '+i,customerPhone:'',address:'Test',price:100, units:1,
      status: i < 27 && !window.allPending ? statuses[i%statuses.length] : 'pending',
      serviceDate:i<27?day:'2020-01-01', serviceTime:'08:00', leadDate:day, paymentStatus:'unpaid',
      paymentType:i===2 || i===9 ? 'Cash' : 'Transfer', paymentMethodId:i===5?'qr':undefined,
      photos:[1,2,3,5,9].includes(i)
        ? {payment:['https://storage.example.test/pay/123.jpg'],paymentDeleted:i===9}
        : {after:['https://storage.example.test/after/123.jpg']},
      cancelReason:'Test'
    }))
  };
  export const useMasterData=()=>data;
  export const usePermissions=()=>({hasPermission:key=>key!==window.omitPermission,isOrderLocked:()=>false});
  export const PendingVisitChanges=()=>null;
  export const rhiVpsClient={rpc:async()=>({data:[],error:null})};
`;
const out=await build({
  stdin:{contents:`
    import {createRoot} from 'react-dom/client';
    import {Pesanan} from './src/app/pages/Pesanan';
    window.loads=0;
    createRoot(document.getElementById('root')).render(<Pesanan/>);
  `,loader:'tsx',resolveDir:process.cwd()},
  bundle:true,write:false,jsx:'automatic',minify:true,loader:{'.css':'empty'},logLevel:'silent',
  define:{'process.env.NODE_ENV':'"production"','import.meta.env':JSON.stringify({VITE_RHI_API_URL:'https://test.invalid',VITE_RHI_PROJECT_ID:'offline',VITE_RHI_PUBLIC_KEY:'fixture'})},
  plugins:[{name:'offline',setup(b){
    b.onResolve({filter:/\/(master-data\/context|usePermissions|PendingVisitChanges|rhiVpsClient)$/},()=>({path:'stub',namespace:'fixture'}));
    b.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:fixture}));
    b.onResolve({filter:/.*/},a=>a.kind==='dynamic-import'?{path:a.path,external:true}:undefined);
  }}]
});
const browser=await puppeteer.launch({headless:true,executablePath:process.env.CHROME_PATH||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',args:['--disable-background-networking','--disable-extensions']});
try {
  const css = readdirSync(assets)
    .filter(f => /^(index|Pesanan)-.*\.css$/.test(f))
    .map(f => readFileSync(assets + '/' + f, 'utf8')).join('\n');
  assert.ok(css.includes('.orderStatusStrip'), 'Build the app first');
  const tab = n => '.orderStatusChip:nth-child(' + n + ')';
  const times = [];
  for (const allPending of [true, false]) {
    const p = await browser.newPage();
    const errors = [];
    p.setDefaultTimeout(4000);
    await p.setRequestInterception(true);
    p.on('request', r => r.abort());
    p.on('pageerror', e => errors.push(e.message));
    await p.setViewport({width:1050, height:900, hasTouch:true});
    await p.setContent('<meta name="viewport" content="width=device-width, initial-scale=1"><style>' + css + '</style><div id="root"></div>');
    await p.evaluate(flag => { window.allPending = flag; }, allPending);
    await p.addScriptTag({content:out.outputFiles[0].text});
    await p.waitForSelector('[data-order-id]');
    await p.waitForFunction(() => window.loads === 1);
    const overflow = () => p.$eval('.orderStatusStrip', el => el.scrollWidth > el.clientWidth);
    assert.ok(await overflow());
    await p.evaluate(() => {
      document.addEventListener('click', e => {
        if (!e.target.closest('.orderStatusChip')) return;
        const start = performance.now();
        window.timing = new Promise(res => requestAnimationFrame(() =>
          requestAnimationFrame(() => res(Math.round(performance.now() - start)))));
      }, true);
    });
    const check = async n => {
      const result = await p.evaluate(async () => {
        const ms = await window.timing;
        return {
          ms, loads:window.loads,
          active:[...document.querySelectorAll('.orderStatusChip')].map((el,i) =>
            el.matches('.isActive[aria-selected="true"]') ? i+1 : 0).filter(Boolean),
          rows:[...document.querySelectorAll('[data-order-id]')].map(el => el.dataset.orderId),
          empty:document.body.innerText.includes('Tidak ada pesanan ditemukan')
        };
      });
      assert.deepEqual(result.active, [n]);
      const expected = [null, null, [0], [1], [2], [3,4], [5], [6], [7], [8]][n];
      const ids = Array.from({length:27}, (_,i) => i).filter(i =>
        n === 1 || (allPending ? n === 2 : expected.includes(i%9)));
      assert.deepEqual(result.rows, ids.map(i => 'TEST-' + i));
      assert.equal(result.empty, ids.length === 0);
      assert.equal(result.loads, 1);
      return result.ms;
    };
    for (const n of [4,2,3,5,6,7,8,9,1,4,1]) {
      await p.click(tab(n));
      times.push(await check(n));
    }
    const strip = await p.$('.orderStatusStrip');
    await strip.evaluate(el => { el.scrollLeft = 0; });
    const box = await (await p.$(tab(4))).boundingBox();
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    await p.mouse.move(x,y);
    await p.mouse.down();
    await p.mouse.move(x-4,y);
    await p.mouse.up();
    await check(4);
    await p.mouse.move(x,y);
    await p.mouse.down();
    await p.mouse.move(x-150,y,{steps:8});
    await p.mouse.up();
    assert.ok(await strip.evaluate(el => el.scrollLeft > 100 && !el.hasAttribute('data-dragging')));
    await check(4);
    await p.tap(tab(3));
    await check(3);
    await p.focus(tab(2));
    await p.keyboard.press('Enter');
    await check(2);
    await p.setViewport({width:1920,height:900,hasTouch:true});
    assert.equal(await overflow(), false);
    await p.click(tab(4)+' .orderStatusCount');
    await check(4);
    await p.click(tab(2));
    await check(2);
    await p.click('button[aria-label="Pilih teknisi"]');
    await p.waitForSelector('[role="menuitem"]');
    assert.ok(await p.evaluate(() => document.body.innerText.includes('Teknisi 19')));
    await p.keyboard.press('Escape');
    await p.setViewport({width:390,height:844,hasTouch:true});
    await p.waitForSelector('.orderMobileSurface');
    await p.tap(tab(4));
    await p.waitForSelector(tab(4) + '.isActive');
    assert.equal(await p.$$eval('.orderMobileCard', cards => cards.length), allPending ? 0 : 3);
    await p.tap(tab(2));
    await p.waitForSelector(tab(2) + '.isActive');
    assert.equal(await p.$$eval('.orderMobileCard', cards => cards.length), allPending ? 27 : 3);
    assert.deepEqual(errors, []);
    await p.close();
  }
  for (const [role, omit] of [['Owner',null],['Admin PIC','order.status.mark_done'],['Admin PIC',null]]) {
    const page = await browser.newPage();
    page.setDefaultTimeout(5000);
    await page.setRequestInterception(true);
    page.on('request', r => r.abort());
    await page.setViewport({width:1350,height:870,hasTouch:true});
    await page.setContent('<style>'+css+'</style><div id="root"></div>');
    await page.evaluate((r,o) => { window.testRole=r; window.omitPermission=o; window.saves=[]; },role,omit);
    await page.addScriptTag({content:out.outputFiles[0].text});
    const menu = async index => {
      const selector = '[data-order-id="TEST-'+index+'"] button[aria-label="Ubah status pesanan"]';
      await page.waitForSelector(selector);
      await page.click(selector);
      await page.waitForSelector('[role="menuitem"]');
      return page.$$eval('[role="menuitem"]', els => els.map(el=>el.innerText.trim()));
    };
    const permitted = role === 'Admin PIC' && !omit;
    assert.equal((await menu(0)).includes('Selesai'),permitted);
    if (!permitted) {
      assert.equal(await page.$('[data-order-id="TEST-3"] button[aria-label="Ubah status pesanan"]'), null);
    }
    if (permitted) {
      const done = (await page.$$('[role="menuitem"]')).at(-1);
      await done.click();
      await page.waitForSelector('#manual-order-reason');
      const confirm = '[role="alertdialog"] button:last-child';
      await page.type('#manual-order-reason','   ');
      assert.ok(await page.$eval(confirm, el => el.disabled));
      await page.type('#manual-order-reason','Bukti via WA');
      await page.waitForSelector(confirm+':enabled');
      await page.click(confirm);
      await page.waitForSelector('[role="alertdialog"]',{hidden:true});
      assert.deepEqual(await page.evaluate(()=>window.saves), [{
        id:'TEST-0',patch:{status:'done'},options:{silent:true,qcReview:{revision:7,decision:'manual',note:'Bukti via WA'}}
      }]);
      for (const index of [1,2,5]) {
        assert.ok((await menu(index)).includes('Selesai'));
        await (await page.$$('[role="menuitem"]')).at(-1).click();
        await page.waitForSelector('[role="menu"]',{hidden:true});
        assert.equal(await page.$('#manual-order-reason'),null);
        assert.deepEqual(await page.evaluate(()=>window.saves.at(-1)), {
          id:'TEST-'+index,patch:{status:'done'},options:{silent:true,qcReview:{revision:7,decision:'manual',note:''}}
        });
      }
      await menu(9);
      await (await page.$$('[role="menuitem"]')).at(-1).click();
      await page.waitForSelector('#manual-order-reason');
      assert.ok(await page.evaluate(()=>document.body.innerText.includes('Bukti pembayaran belum tersedia')));
      await page.waitForSelector('[role="menu"]',{hidden:true});
      await page.waitForFunction(()=>document.querySelector('[role="alertdialog"]').getAnimations().every(a=>a.playState!=='running'));
      await page.click('[role="alertdialog"] button:first-of-type');
      await page.waitForSelector('[role="alertdialog"]',{hidden:true});
      const qc = await menu(3);
      assert.deepEqual(qc,['Periksa QC','Selesai','Jadwal Ulang','Cancel','Proses']);
      assert.equal(await page.$$eval('[role="menuitem"][aria-disabled="true"]',els=>els.length),0);
      const pickQc = async label => {
        await (await page.$$('[role="menuitem"]'))[qc.indexOf(label)].click();
        await page.waitForSelector('[role="menu"]',{hidden:true});
      };
      await pickQc('Selesai');
      assert.equal(await page.$('#manual-order-reason'),null);
      assert.deepEqual(await page.evaluate(()=>window.saves.at(-1)), {
        id:'TEST-3',patch:{status:'done'},options:{silent:true,qcReview:{revision:7,decision:'approve',note:''}}
      });
      assert.deepEqual(await menu(4),qc);
      await pickQc('Selesai');
      await page.waitForSelector('#manual-order-reason');
      assert.ok(await page.$eval(confirm,el=>el.disabled));
      await page.type('#manual-order-reason','Diterima via WA');
      await page.waitForFunction(()=>document.querySelector('[role="alertdialog"]').getAnimations().every(a=>a.playState!=='running'));
      await page.click(confirm);
      await page.waitForSelector('[role="alertdialog"]',{hidden:true});
      assert.deepEqual(await page.evaluate(()=>window.saves.at(-1)), {
        id:'TEST-4',patch:{status:'done'},options:{silent:true,qcReview:{revision:7,decision:'approve',note:'Diterima via WA'}}
      });
      await menu(4);
      await pickQc('Periksa QC');
      const checked = '.orderReviewDialog input[type="checkbox"]';
      await page.waitForSelector(checked);
      await page.$eval(checked,el=>el.click());
      await page.waitForSelector('.orderReviewDialog fieldset button:last-child:enabled');
      await page.$eval('.orderReviewDialog fieldset button:last-child',el=>el.click());
      await page.waitForSelector('#manual-order-reason');
      assert.ok(await page.$eval(confirm,el=>el.disabled));
      await page.waitForFunction(()=>document.querySelector('[role="alertdialog"]').getAnimations().every(a=>a.playState!=='running'));
      await page.click('[role="alertdialog"] button:first-of-type');
      await page.waitForSelector('[role="alertdialog"]',{hidden:true});
      assert.equal(await page.evaluate(()=>window.saves.length),6);
      await menu(3);
      await pickQc('Proses');
      assert.equal(await page.evaluate(()=>window.saves.at(-1).options.qcReview.decision),'processing');
      await page.setViewport({width:390,height:844,hasTouch:true});
      await page.waitForSelector('.orderMobileCard');
      await page.tap('.orderMobileCard .uiButton.w-full');
      await page.waitForSelector('#manual-order-reason');
      await page.waitForSelector('[role="menu"]',{hidden:true});
      await page.waitForFunction(()=>document.querySelector('[role="alertdialog"]').getAnimations().every(a=>a.playState!=='running'));
      await page.click('[role="alertdialog"] button:first-of-type');
      await page.waitForSelector('[role="alertdialog"]',{hidden:true});
      assert.equal(await page.evaluate(()=>window.saves.length),7);
      await (await page.$$('.orderMobileCard .uiButton.w-full'))[1].tap();
      await page.waitForFunction(()=>window.saves.length===8);
      assert.equal(await page.evaluate(()=>window.saves.at(-1).id),'TEST-1');
      await (await page.$$('.orderMobileCard .uiButton.w-full'))[4].tap();
      await page.waitForFunction(()=>window.saves.length===9);
      assert.equal(await page.evaluate(()=>window.saves.at(-1).options.qcReview.decision),'approve');
    }
    await page.close();
  }
  console.log('PASS PIC desktop and phone, proof, mandatory reason, cancel, permissions, direct and detailed QC');
  times.sort((a,b) => a-b);
  console.log('PASS 9 status tabs, exact rows, empty results, no order reload, drag, touch and keyboard');
  const middle = times.length / 2;
  console.log('Click through second animation frame (ms)', times, 'median', (times[middle-1]+times[middle])/2);
} finally {
  await browser.close();
}
