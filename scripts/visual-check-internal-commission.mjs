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
await browser.close();

if (!desktop.titlePresent || !desktop.cprDealPresent || !desktop.ledgerConnected || desktop.overflow > 1 || desktop.detailOrderRows !== 76
  || !desktop.history.savedPeriods || !desktop.history.recapAction || !desktop.history.noError
  || desktop.history.rows < 1 || desktop.history.overflow > 1 || desktop.history.mobileOverflow > 1) {
  throw new Error(`Desktop visual contract failed: ${JSON.stringify(desktop)}`);
}
if (!mobile.titlePresent || !mobile.cprDealPresent || !mobile.ledgerConnected || mobile.overflow > 1) {
  throw new Error(`Mobile visual contract failed: ${JSON.stringify(mobile)}`);
}
console.log(JSON.stringify({ desktop, mobile }));
