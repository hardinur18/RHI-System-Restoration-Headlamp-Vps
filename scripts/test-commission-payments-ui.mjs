// After npm run build. A fresh, offline browser with synthetic data, no live login or API.
import { build } from 'esbuild';
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert/strict';
import puppeteer from 'puppeteer-core';
const fixture = `
const users=['Avit','Nida','Adit'].map(name=>({name,id:name.toLowerCase(),role:'Advertiser',status:'active'}));
const data={users,currentRole:'Owner',orders:[],dailyAds:[],adAccounts:[],adAccountOwnerAssignments:[],
ensureOrdersForDateRange:async()=>{},ensureAdPerformanceInputsForDateRange:async()=>{}};
export const useMasterData=()=>data;
let run, payments=[];
export async function getInternalCommissionData(start,end){
  run ??= {id:'test',period_start:start,period_end:end,status:'draft',source_snapshot_at:new Date().toISOString(),
   updated_at:new Date().toISOString(),metrics:{eligibleRevenue:10000000,eligibleOrderCount:30},grand_total:350000,base_commission_total:350000,reconciliation_total:0};
  const items = users.map((u,i)=>({recipient_key:u.id,recipient_user_id:u.id,recipient_name:u.name,commission_amount:[200000,100000,50000][i]}));
  return {agreement:{avitUserId:'avit',nidaUserId:'nida',aditAdvertiserId:'adit',avitRate:2,nidaRate:1},
    run,items,events:[],payments,banks:[{id:'demo',label:'Bank simulasi ••••1234'}]};
}
export const getInternalCommissionHistory=async()=>({runs:run?[run]:[]});
export const saveInternalCommissionAgreement=async()=>{};
export const calculateInternalCommissionRun=async()=>({run});
export const transitionInternalCommissionRun=async(id,action)=>{
  run={...run,status:action==='review'?'review':'locked'};
  return {run};
};
export const recordCommissionPayment=async(id,input)=>{
  window.recorded=input;
  payments=[{id:'x',run_id:id,recipient_key:input.key,recipient_user_id:input.user,recipient_name:'Avit',amount:input.amount,
  account_label:'Bank simulasi',paid_on:input.date,actor_name:'Owner',note:input.note,has_proof:!!input.proof}];
  return {id:'x'};
};
export const getCommissionProof=async()=>({proof:window.recorded.proof});
`;
const js = await build({
  stdin: {
    contents: `
  import {createRoot} from 'react-dom/client';
  import {InternalCommissionPage} from './src/app/pages/finance/internal-commission/InternalCommissionPage';
  createRoot(document.getElementById('root')).render(<InternalCommissionPage/>);`,
    resolveDir: process.cwd(),
    loader: 'tsx',
  },
  write: false,
  jsx: 'automatic',
  bundle: true,
  define: { 'process.env.NODE_ENV': '"production"' },
  plugins: [
    {
      name: 'fixture',
      setup(b) {
        b.onResolve({ filter: /\/(master-data\/context|internalCommissionService)$/ }, () => ({
          path: 'fixture',
          namespace: 'mock',
        }));
        b.onLoad({ filter: /.*/, namespace: 'mock' }, () => ({ contents: fixture }));
      },
    },
  ],
});
const css = readdirSync('dist/assets')
  .filter((name) => /^index-.*css$/.test(name))
  .map((name) => readFileSync('dist/assets/' + name, 'utf8'))
  .join('');
assert.ok(css.includes('uiTabs'));
const browser = await puppeteer.launch({
  headless: true,
  executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  args: ['--disable-background-networking', '--disable-extensions'],
});
try {
  for (const width of [1280, 375]) {
    const page = await browser.newPage();
    page.setDefaultTimeout(4000);
    page.on('pageerror', (err) => console.error(err.message));
    page.on('dialog', (d) => d.accept());
    await page.setViewport({ width, height: 830 });
    await page.setRequestInterception(true);
    page.on('request', (r) =>
      r.url() === 'https://localhost/'
        ? r.respond({
            status: 200,
            contentType: 'text/html',
            body: '<meta name="viewport" content="width=device-width"><div id="root"></div>',
          })
        : r.abort(),
    );
    await page.goto('https://localhost/');
    await page.evaluate(
      (style) => (document.head.appendChild(document.createElement('style')).textContent = style),
      css,
    );
    await page.addScriptTag({ content: js.outputFiles[0].text });
    const click = async (title) => {
      const el = await page.waitForFunction(
        (t) =>
          Array.from(document.querySelectorAll('button')).find(
            (b) => b.innerText.trim() === t && b.offsetWidth && !b.disabled,
          ),
        {},
        title,
      );
      await el.asElement().click();
    };
    const capture = async (label) => {
      if (process.env.RHI_SCREEN_DIR)
        await page.screenshot({
          path: process.env.RHI_SCREEN_DIR + '/' + label + width + '.png',
          fullPage: true,
        });
      assert.ok(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
        label + ' overflow ' + width,
      );
    };
    await click('Kelola pembayaran');
    await click('Ajukan review');
    await click('Kunci periode');
    await page.waitForFunction(() => document.body.innerText.includes('Catat bayar'));
    await capture('locked');
    await click('Catat bayar');
    await page.waitForSelector('[role="dialog"] input[type="number"]');
    await page.select('[role="dialog"] select', 'demo');
    await page.$eval('input[type="number"]', (e) => e.select());
    await page.keyboard.type('300000');
    assert.ok(await page.$eval('button[type="submit"]', (b) => b.disabled));
    await page.$eval('input[type="number"]', (e) => e.select());
    await page.keyboard.type('70000');
    await page.type('textarea', 'Transfer pertama');
    await page.evaluate(() => {
      const dt = new DataTransfer();
      dt.items.add(
        new File([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0, 0, 0, 0, 0])], 'demo.png', {
          type: 'image/png',
        }),
      );
      const input = document.querySelector('input[type=file]');
      input.files = dt.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await capture('form');
    await click('Simpan pembayaran');
    await page.waitForFunction(() => document.body.innerText.includes('Dibayar sebagian'));
    assert.deepEqual(
      await page.evaluate(() => [recorded.key, recorded.amount, recorded.expectedPaid, recorded.account]),
      ['avit', 70000, 0, 'demo'],
    );
    await capture('partial');
    await click('Riwayat');
    await page.waitForFunction(() => document.body.innerText.includes('Transfer pertama'));
    await click('Lihat bukti');
    await page.waitForSelector('img[alt="Bukti transfer komisi"]');
    await page.close();
    console.log('PASS review, lock, partial, overpayment prevention, history and proof at width', width);
  }
} finally {
  await browser.close();
}
