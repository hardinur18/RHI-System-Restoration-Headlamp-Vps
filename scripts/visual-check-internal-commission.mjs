import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import puppeteer from 'puppeteer-core';

const rootUrl = 'http://127.0.0.1:4173';
const ssh = [
  '-i', `${process.env.HOME}/.ssh/polesheadlamp_vps_ed25519`,
  '-o', 'IdentitiesOnly=yes', '-o', 'BatchMode=yes',
  'root@187.124.141.159',
  'cat /opt/rhi/uat-20261106/browser-fixture.json',
];
const fixture = JSON.parse(execFileSync('ssh', ssh, { encoding: 'utf8' }));
const browser = await puppeteer.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
  args: ['--no-sandbox'],
});
const output = '.migration-local/visual-checks';
mkdirSync(output, { recursive: true });

async function login(page) {
  await page.goto(`${rootUrl}/login/`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  if (!page.url().includes('/login')) {
    await page.goto(`${rootUrl}/finance/internal-commission`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
    await page.waitForFunction(() => document.body.innerText.includes('Komisi Internal & Rekonsiliasi'), { timeout: 45_000 });
    await page.waitForFunction(() => document.body.innerText.includes('23 order selesai'), { timeout: 30_000 });
    return;
  }
  try {
    await page.waitForSelector('input[type="email"]', { timeout: 30_000 });
  } catch (error) {
    console.error('Login page diagnostics', await page.url(), (await page.evaluate(() => document.body.innerText)).slice(0, 1000));
    await page.screenshot({ path: `${output}/internal-commission-login-failure.png`, fullPage: true });
    throw error;
  }
  await page.type('input[type="email"]', fixture.email);
  await page.type('input[type="password"]', fixture.password);
  await Promise.all([
    page.click('button[type="submit"]'),
    page.waitForNavigation({ waitUntil: 'domcontentloaded', timeout: 60_000 }).catch(() => null),
  ]);
  await page.goto(`${rootUrl}/finance/internal-commission`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await page.waitForFunction(() => document.body.innerText.includes('Komisi Internal & Rekonsiliasi'), { timeout: 45_000 });
  await page.waitForFunction(() => document.body.innerText.includes('23 order selesai'), { timeout: 30_000 });
}

async function inspect(page, viewport, filename) {
  await page.setViewport(viewport);
  await page.waitForFunction(() => document.body.innerText.includes('Komisi Internal & Rekonsiliasi'), { timeout: 45_000 });
  await page.waitForFunction(() => document.body.innerText.includes('23 order selesai'), { timeout: 30_000 });
  await new Promise((resolve) => setTimeout(resolve, 500));
  const result = await page.evaluate(() => ({
    titlePresent: document.body.innerText.includes('Komisi Internal & Rekonsiliasi'),
    cprDealPresent: document.body.innerText.includes('CPR Deal Adit'),
    ledgerConnected: !document.body.innerText.includes('ledger database belum tersambung'),
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    statusText: ['Draft', 'Menunggu review', 'Terkunci', 'Dibayar'].find((value) => document.body.innerText.includes(value)) || '',
  }));
  await page.screenshot({ path: `${output}/${filename}`, fullPage: true });
  return result;
}

async function clickTab(page, label) {
  for (const tabButton of await page.$$('[role="tab"]')) {
    if (await tabButton.evaluate((item, expected) => item.textContent?.trim() === expected, label)) {
      await tabButton.click();
      return;
    }
  }
  throw new Error(`Tab ${label} tidak ditemukan.`);
}

const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 1000, deviceScaleFactor: 1 });
await login(page);
const desktop = await inspect(page, { width: 1440, height: 1000, deviceScaleFactor: 1 }, 'internal-commission-desktop.png');
await clickTab(page, 'Detail');
await page.waitForFunction(() => document.body.innerText.includes('Order selesai yang masuk komisi'));
desktop.detailOrderRows = await page.evaluate(() => document.querySelectorAll('tbody tr').length);

await clickTab(page, 'Riwayat');
await page.waitForFunction(() => document.body.innerText.includes('Riwayat rekap komisi'));
await page.waitForFunction(() => document.body.innerText.includes('Buka rekap'));
desktop.history = await page.evaluate(() => ({
  savedPeriods: document.body.innerText.includes('PERIODE TERSIMPAN'),
  recapAction: document.body.innerText.includes('Buka rekap'),
  noError: !document.body.innerText.includes('Permintaan komisi gagal'),
  rows: document.querySelectorAll('tbody tr').length,
  overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
}));
await page.screenshot({ path: `${output}/internal-commission-history-desktop.png`, fullPage: true });

await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1 });
await new Promise((resolve) => setTimeout(resolve, 300));
desktop.history.mobileOverflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
await page.screenshot({ path: `${output}/internal-commission-history-mobile.png`, fullPage: true });

await clickTab(page, 'Ringkasan');
const mobile = await inspect(page, { width: 390, height: 844, deviceScaleFactor: 1 }, 'internal-commission-mobile.png');
await page.close();

const reconciliationPage = await browser.newPage();
await reconciliationPage.setViewport({ width: 1440, height: 1000, deviceScaleFactor: 1 });
await reconciliationPage.evaluateOnNewDocument(() => {
  const originalFetch = window.fetch.bind(window);
  window.fetch = async (...args) => {
    const response = await originalFetch(...args);
    const url = String(args[0] instanceof Request ? args[0].url : args[0]);
    if (!url.includes('/internal-commissions/data?') || !response.ok) return response;
    const payload = await response.clone().json();
    const group = {
      key: '2026-10-28:2026-11-27',
      sourcePeriodStart: '2026-10-28',
      sourcePeriodEnd: '2026-11-27',
      sourceStatus: 'locked',
      lockedSnapshotAt: '2026-11-28T01:15:00.000Z',
      locked: {
        eligibleRevenue: 200000000, eligibleOrderCount: 600,
        aditRevenue: 40000000, aditSpendDashboard: 55000000,
        aditDealCount: 550, aditCprDeal: 100000, aditRate: 1,
        avitCommission: 4000000, nidaCommission: 2000000,
        aditCommission: 400000, totalCommission: 6400000,
      },
      updated: {
        eligibleRevenue: 225575000, eligibleOrderCount: 659,
        aditRevenue: 50000000, aditSpendDashboard: 59840678,
        aditDealCount: 576, aditCprDeal: 103890.07, aditRate: 1,
        avitCommission: 4511500, nidaCommission: 2255750,
        aditCommission: 500000, totalCommission: 7267250,
      },
      delta: {
        eligibleRevenue: 25575000, eligibleOrderCount: 59,
        aditRevenue: 10000000, aditSpendDashboard: 4840678,
        aditDealCount: 26, aditCprDeal: 3890.07, aditRate: 0,
        avitCommission: 511500, nidaCommission: 255750,
        aditCommission: 100000, totalCommission: 867250,
      },
      decision: 'pending', note: '', canInclude: true,
    };
    payload.reconciliationGroups = [group];
    if (payload.preview) payload.preview.reconciliationGroups = [group];
    return new Response(JSON.stringify(payload), {
      status: response.status,
      statusText: response.statusText,
      headers: { 'Content-Type': 'application/json' },
    });
  };
});
await reconciliationPage.goto(`${rootUrl}/finance/internal-commission`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
await reconciliationPage.waitForFunction(() => document.body.innerText.includes('Komisi Internal & Rekonsiliasi'), { timeout: 45_000 });
await clickTab(reconciliationPage, 'Rekonsiliasi');
await reconciliationPage.waitForFunction(() => document.body.innerText.includes('Masukkan ke periode ini'));
const findButton = async (label) => {
  for (const button of await reconciliationPage.$$('button')) {
    if (await button.evaluate((item, expected) => item.textContent?.trim() === expected, label)) return button;
  }
  throw new Error(`Button ${label} tidak ditemukan.`);
};
const saveDraftButton = await findButton('Validasi & simpan draft');
const saveInitiallyDisabled = await saveDraftButton.evaluate((button) => button.disabled);
await (await findButton('Tunda')).click();
await reconciliationPage.waitForSelector('input[placeholder="Alasan penundaan (wajib diisi)"]');
const saveWithoutReasonDisabled = await saveDraftButton.evaluate((button) => button.disabled);
await reconciliationPage.type('input[placeholder="Alasan penundaan (wajib diisi)"]', 'Menunggu verifikasi Owner');
await reconciliationPage.waitForFunction(() => {
  const buttons = [...document.querySelectorAll('button')];
  return buttons.some((button) => button.textContent?.trim() === 'Validasi & simpan draft' && !button.disabled);
});
await (await findButton('Masukkan ke periode ini')).click();
await reconciliationPage.waitForFunction(() => document.body.innerText.includes('Rp\u00a0867.250\nDimasukkan'));
const reconciliationDesktop = await reconciliationPage.evaluate(() => ({
  aggregateOnly: !document.body.innerText.includes('ID ORDER') && !document.body.innerText.includes('PELANGGAN'),
  totalVisible: document.body.innerText.includes('Rp\u00a0867.250'),
  validationComplete: document.body.innerText.includes('Validasi rekonsiliasi lengkap'),
  overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
}));
reconciliationDesktop.saveInitiallyDisabled = saveInitiallyDisabled;
reconciliationDesktop.saveWithoutReasonDisabled = saveWithoutReasonDisabled;
await reconciliationPage.screenshot({ path: `${output}/internal-commission-reconciliation-desktop.png`, fullPage: true });

await reconciliationPage.setViewport({ width: 390, height: 844, deviceScaleFactor: 1 });
await new Promise((resolve) => setTimeout(resolve, 300));
const reconciliationMobile = await reconciliationPage.evaluate(() => ({
  labelsVisible: ['Dikunci', 'Terbaru', 'Selisih'].every((label) => document.body.innerText.includes(label)),
  overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
}));
await reconciliationPage.screenshot({ path: `${output}/internal-commission-reconciliation-mobile.png`, fullPage: true });
await reconciliationPage.close();
await browser.close();

if (!desktop.titlePresent || !desktop.cprDealPresent || !desktop.ledgerConnected || desktop.overflow > 1 || desktop.detailOrderRows !== 76
  || !desktop.history.savedPeriods || !desktop.history.recapAction || !desktop.history.noError
  || desktop.history.rows < 1 || desktop.history.overflow > 1 || desktop.history.mobileOverflow > 1) {
  throw new Error(`Desktop visual contract failed: ${JSON.stringify(desktop)}`);
}
if (!mobile.titlePresent || !mobile.cprDealPresent || !mobile.ledgerConnected || mobile.overflow > 1) {
  throw new Error(`Mobile visual contract failed: ${JSON.stringify(mobile)}`);
}
if (!reconciliationDesktop.aggregateOnly || !reconciliationDesktop.totalVisible
  || !reconciliationDesktop.validationComplete || !reconciliationDesktop.saveInitiallyDisabled
  || !reconciliationDesktop.saveWithoutReasonDisabled || reconciliationDesktop.overflow > 1
  || !reconciliationMobile.labelsVisible || reconciliationMobile.overflow > 1) {
  throw new Error(`Reconciliation visual contract failed: ${JSON.stringify({ reconciliationDesktop, reconciliationMobile })}`);
}
console.log(JSON.stringify({ desktop, mobile, reconciliationDesktop, reconciliationMobile }));
