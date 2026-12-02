import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const {
  calculateInternalCommission,
  calculateAggregateCommissionDifference,
  getCommissionPeriod,
  getCprCommissionRate,
  shiftCommissionPeriod,
} = await import('../src/app/pages/finance/internal-commission/internalCommissionModel.ts');

assert.deepEqual(
  getCommissionPeriod(new Date(2026, 10, 30)),
  { start: '2026-11-28', end: '2026-12-27', label: '28 Nov 2026 - 27 Des 2026' },
  'period on/after the 28th must start in the current month',
);
assert.deepEqual(
  shiftCommissionPeriod(getCommissionPeriod(new Date(2026, 10, 10)), -1),
  { start: '2026-09-28', end: '2026-10-27', label: '28 Sep 2026 - 27 Okt 2026' },
  'previous period must preserve the 28-27 cutoff',
);

assert.equal(getCprCommissionRate(120_000), 1);
assert.equal(getCprCommissionRate(100_000), 1);
assert.equal(getCprCommissionRate(99_999), 2);
assert.equal(getCprCommissionRate(80_000), 2);
assert.equal(getCprCommissionRate(79_999), 3);
assert.equal(getCprCommissionRate(60_000), 3);
assert.equal(getCprCommissionRate(59_999), 4);
assert.equal(getCprCommissionRate(30_000), 5);
assert.equal(getCprCommissionRate(30_000.01), 4);

const period = getCommissionPeriod(new Date(2026, 10, 30));
const baseOrder = {
  customerName: 'Customer', customerPhone: '0812', address: 'Bekasi', serviceDate: '2026-12-01',
  serviceTime: '10:00', serviceId: 'svc', serviceCategory: 'Home Service', mapsUrl: '', vehicleId: 'v',
  units: 1, platformId: 'meta', csId: 'cs', notes: '', technicianId: 'tech', branchId: 'branch',
  paymentType: 'Transfer', paymentStatus: 'Paid', paymentValidation: 'Valid',
};
const orders = [
  { ...baseOrder, id: 'A', leadDate: '2026-11-28', price: 1_000_000, income: 1_000_000, advertiserId: 'adit', status: 'done' },
  { ...baseOrder, id: 'B', leadDate: '2026-12-02', price: 2_000_000, advertiserId: 'other', status: 'done' },
  { ...baseOrder, id: 'C', leadDate: '2026-12-03', price: 500_000, advertiserId: 'adit', status: 'pending' },
  { ...baseOrder, id: 'OLD', leadDate: '2026-11-27', price: 9_000_000, advertiserId: 'adit', status: 'done' },
];
const dailyAds = [
  { id: 'ad-1', date: '2026-12-01', advertiserId: 'adit', platformId: 'meta', adAccountId: 'acc', amountSpent: 180_000, leadsDashboard: 10, ppnAmount: 19_800, feeAmount: 9_000 },
];
const result = calculateInternalCommission({
  period,
  orders,
  dailyAds,
  settings: { avitUserId: 'avit', nidaUserId: 'nida', aditAdvertiserId: 'adit', avitRate: 2, nidaRate: 1 },
});

assert.equal(result.eligibleRevenue, 3_000_000, 'only completed orders inside the lead-date period are eligible');
assert.equal(result.pendingRevenue, 500_000, 'pending orders stay outside payable revenue');
assert.equal(result.aditDealCount, 2, 'CPR Deal denominator mirrors all attributed deals, including pending orders');
assert.equal(result.aditCprDeal, 90_000, 'CPR Deal uses dashboard spend without tax/fee');
assert.equal(result.aditRate, 2, 'Rp90k CPR must resolve to the 2% tier');
assert.equal(result.avitCommission, 60_000);
assert.equal(result.nidaCommission, 30_000);
assert.equal(result.aditCommission, 20_000);
assert.equal(result.totalCommission, 110_000);

const lockedAggregate = {
  eligibleRevenue: 200_000_000,
  eligibleOrderCount: 600,
  aditRevenue: 40_000_000,
  aditSpendDashboard: 55_000_000,
  aditDealCount: 550,
  aditCprDeal: 100_000,
  aditRate: 1,
  avitCommission: 4_000_000,
  nidaCommission: 2_000_000,
  aditCommission: 400_000,
  totalCommission: 6_400_000,
};
const updatedAggregate = {
  eligibleRevenue: 225_575_000,
  eligibleOrderCount: 659,
  aditRevenue: 50_000_000,
  aditSpendDashboard: 59_840_678,
  aditDealCount: 576,
  aditCprDeal: 103_890.066,
  aditRate: 1,
  avitCommission: 4_511_500,
  nidaCommission: 2_255_750,
  aditCommission: 500_000,
  totalCommission: 7_267_250,
};
assert.deepEqual(
  calculateAggregateCommissionDifference(lockedAggregate, updatedAggregate),
  {
    eligibleRevenue: 25_575_000,
    eligibleOrderCount: 59,
    aditRevenue: 10_000_000,
    aditSpendDashboard: 4_840_678,
    aditDealCount: 26,
    aditCprDeal: 3_890.07,
    aditRate: 0,
    avitCommission: 511_500,
    nidaCommission: 255_750,
    aditCommission: 100_000,
    totalCommission: 867_250,
  },
  'aggregate reconciliation must subtract the amount already recognized from the latest totals',
);

const recipientCorrection = calculateAggregateCommissionDifference(
  { ...lockedAggregate, avitCommission: 4_100_000, aditCommission: 400_000, totalCommission: 6_500_000 },
  { ...lockedAggregate, avitCommission: 4_000_000, aditCommission: 500_000, totalCommission: 6_500_000 },
);
assert.equal(recipientCorrection.totalCommission, 0, 'net-zero corrections must remain mathematically neutral');
assert.equal(recipientCorrection.avitCommission, -100_000, 'recipient-level negative corrections must stay visible');
assert.equal(recipientCorrection.aditCommission, 100_000, 'recipient-level positive corrections must stay visible');

const backendSource = readFileSync(new URL('../supabase/functions/server/internal_commissions.tsx', import.meta.url), 'utf8');
assert.match(backendSource, /hasCommissionMovement/, 'backend must retain net-zero recipient corrections for review');
assert.match(backendSource, /decision === "include" && (?:group|item)\.canInclude/, 'only validated aggregate adjustments may enter a run');
assert.match(backendSource, /recon:\$\{group\.sourcePeriodStart\}/, 'aggregate adjustments need an internal idempotency key');
assert.match(backendSource, /Alasan wajib diisi/, 'deferred reconciliation requires an audit reason');

const pageSource = readFileSync(new URL('../src/app/pages/finance/internal-commission/InternalCommissionPage.tsx', import.meta.url), 'utf8');
const reconciliationPanel = pageSource.split('<TabsContent value="reconciliation"')[1]?.split('<TabsContent value="history"')[0] || '';
assert.ok(reconciliationPanel, 'aggregate reconciliation panel must exist');
assert.doesNotMatch(reconciliationPanel, /customerName|order\.id|PreviewOrderRows/, 'reconciliation UI must not expose order-level detail');
assert.match(reconciliationPanel, /Masukkan ke periode ini/, 'Owner must be able to include an aggregate adjustment');
assert.match(reconciliationPanel, /Alasan penundaan \(wajib diisi\)/, 'Owner must provide an audit reason when deferring');

console.log('Internal commission contract tests passed.');
