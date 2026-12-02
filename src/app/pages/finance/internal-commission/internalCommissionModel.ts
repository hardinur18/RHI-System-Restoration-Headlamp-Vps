import type { DailyAd, Order } from '../../master-data/data';

export type CommissionPeriod = {
  start: string;
  end: string;
  label: string;
};

export type CommissionSettings = {
  avitUserId: string;
  nidaUserId: string;
  aditAdvertiserId: string;
  avitRate: number;
  nidaRate: number;
};

export type CommissionTier = {
  min: number;
  max: number | null;
  rate: number;
  label: string;
  minExclusive?: boolean;
  maxInclusive?: boolean;
};

export type CommissionCalculation = {
  period: CommissionPeriod;
  eligibleOrders: Order[];
  pendingOrders: Order[];
  cancelledOrders: Order[];
  unattributedOrders: Order[];
  eligibleRevenue: number;
  pendingRevenue: number;
  aditOrders: Order[];
  aditCompletedOrders: Order[];
  aditRevenue: number;
  aditSpendDashboard: number;
  aditSpendTotal: number;
  aditDealCount: number;
  aditCprDeal: number;
  aditRate: number;
  avitCommission: number;
  nidaCommission: number;
  aditCommission: number;
  totalCommission: number;
};

export type AggregateCommissionTotals = Pick<CommissionCalculation,
  | 'eligibleRevenue'
  | 'aditRevenue'
  | 'aditSpendDashboard'
  | 'aditDealCount'
  | 'aditCprDeal'
  | 'aditRate'
  | 'avitCommission'
  | 'nidaCommission'
  | 'aditCommission'
  | 'totalCommission'
> & { eligibleOrderCount: number };

export const DEFAULT_COMMISSION_TIERS: CommissionTier[] = [
  { min: 100_000, max: null, rate: 1, label: '\u2265 Rp100.000' },
  { min: 80_000, max: 100_000, rate: 2, label: 'Rp80.000 - < Rp100.000' },
  { min: 60_000, max: 80_000, rate: 3, label: 'Rp60.000 - < Rp80.000' },
  { min: 30_000, max: 60_000, rate: 4, label: '> Rp30.000 - < Rp60.000', minExclusive: true },
  { min: 0, max: 30_000, rate: 5, label: '\u2264 Rp30.000', maxInclusive: true },
];

const pad = (value: number) => String(value).padStart(2, '0');

export const toDateKey = (date: Date) =>
  `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;

export const parseDateKey = (value: string) => {
  const [year, month, day] = value.split('-').map(Number);
  return new Date(year, month - 1, day);
};

const formatPeriodLabel = (start: Date, end: Date) => {
  const formatter = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', year: 'numeric' });
  return `${formatter.format(start)} - ${formatter.format(end)}`;
};

export const getCommissionPeriod = (referenceDate = new Date()): CommissionPeriod => {
  const start = referenceDate.getDate() >= 28
    ? new Date(referenceDate.getFullYear(), referenceDate.getMonth(), 28)
    : new Date(referenceDate.getFullYear(), referenceDate.getMonth() - 1, 28);
  const end = new Date(start.getFullYear(), start.getMonth() + 1, 27);

  return {
    start: toDateKey(start),
    end: toDateKey(end),
    label: formatPeriodLabel(start, end),
  };
};

export const shiftCommissionPeriod = (period: CommissionPeriod, offset: number): CommissionPeriod => {
  const startDate = parseDateKey(period.start);
  return getCommissionPeriod(new Date(startDate.getFullYear(), startDate.getMonth() + offset, 28));
};

export const getOrderRevenue = (order: Order) => {
  const value = Number(order.income || order.price || 0);
  return Number.isFinite(value) && value > 0 ? value : 0;
};

export const getOrderLeadDate = (order: Order) =>
  (order.leadDate || order.created_at || '').slice(0, 10);

export const isDateInPeriod = (value: string, period: CommissionPeriod) =>
  Boolean(value && value >= period.start && value <= period.end);

export const getCprCommissionRate = (
  cprDeal: number,
  tiers: CommissionTier[] = DEFAULT_COMMISSION_TIERS,
) => {
  if (!Number.isFinite(cprDeal) || cprDeal < 0) return 0;
  const tier = tiers.find((item) => {
    const passesMinimum = item.minExclusive ? cprDeal > item.min : cprDeal >= item.min;
    const passesMaximum = item.max === null
      ? true
      : item.maxInclusive
        ? cprDeal <= item.max
        : cprDeal < item.max;
    return passesMinimum && passesMaximum;
  });
  return tier?.rate || 0;
};

type CalculateCommissionInput = {
  period: CommissionPeriod;
  orders: Order[];
  dailyAds: DailyAd[];
  settings: CommissionSettings;
  resolveAdvertiserId?: (order: Order) => string;
};

export const calculateInternalCommission = ({
  period,
  orders,
  dailyAds,
  settings,
  resolveAdvertiserId = (order) => order.advertiserId || '',
}: CalculateCommissionInput): CommissionCalculation => {
  const periodOrders = orders.filter((order) => isDateInPeriod(getOrderLeadDate(order), period));
  const eligibleOrders = periodOrders.filter((order) => order.status === 'done');
  const pendingOrders = periodOrders.filter((order) => !['done', 'cancelled'].includes(order.status));
  const cancelledOrders = periodOrders.filter((order) => order.status === 'cancelled');
  const unattributedOrders = eligibleOrders.filter((order) => !resolveAdvertiserId(order));
  const eligibleRevenue = eligibleOrders.reduce((sum, order) => sum + getOrderRevenue(order), 0);
  const pendingRevenue = pendingOrders.reduce((sum, order) => sum + getOrderRevenue(order), 0);
  const aditOrders = periodOrders.filter((order) => resolveAdvertiserId(order) === settings.aditAdvertiserId);
  const aditCompletedOrders = aditOrders.filter((order) => order.status === 'done');
  const aditRevenue = aditCompletedOrders.reduce((sum, order) => sum + getOrderRevenue(order), 0);
  const aditAds = dailyAds.filter((ad) =>
    ad.advertiserId === settings.aditAdvertiserId && isDateInPeriod(ad.date, period),
  );
  const aditSpendDashboard = aditAds.reduce((sum, ad) => sum + (Number(ad.amountSpent) || 0), 0);
  const aditSpendTotal = aditAds.reduce(
    (sum, ad) => sum + (Number(ad.amountSpent) || 0) + (Number(ad.ppnAmount) || 0) + (Number(ad.feeAmount) || 0),
    0,
  );
  // CPR Deal follows the operational advertiser dashboard: every attributed deal/order
  // in the lead-date period is the denominator, regardless of its eventual service status.
  const aditDealCount = aditOrders.length;
  const aditCprDeal = aditDealCount > 0 ? aditSpendDashboard / aditDealCount : 0;
  const aditRate = aditDealCount > 0 ? getCprCommissionRate(aditCprDeal) : 0;
  const avitCommission = eligibleRevenue * (settings.avitRate / 100);
  const nidaCommission = eligibleRevenue * (settings.nidaRate / 100);
  const aditCommission = aditRevenue * (aditRate / 100);

  return {
    period,
    eligibleOrders,
    pendingOrders,
    cancelledOrders,
    unattributedOrders,
    eligibleRevenue,
    pendingRevenue,
    aditOrders,
    aditCompletedOrders,
    aditRevenue,
    aditSpendDashboard,
    aditSpendTotal,
    aditDealCount,
    aditCprDeal,
    aditRate,
    avitCommission,
    nidaCommission,
    aditCommission,
    totalCommission: avitCommission + nidaCommission + aditCommission,
  };
};

const signedMoney = (value: number) => Math.round((Number(value) || 0) * 100) / 100;

export const calculateAggregateCommissionDifference = (
  locked: AggregateCommissionTotals,
  updated: AggregateCommissionTotals,
): AggregateCommissionTotals => ({
  eligibleRevenue: signedMoney(updated.eligibleRevenue - locked.eligibleRevenue),
  eligibleOrderCount: updated.eligibleOrderCount - locked.eligibleOrderCount,
  aditRevenue: signedMoney(updated.aditRevenue - locked.aditRevenue),
  // Spend, deal, CPR, and rate are audit movements, not monetary additions.
  aditSpendDashboard: signedMoney(updated.aditSpendDashboard - locked.aditSpendDashboard),
  aditDealCount: updated.aditDealCount - locked.aditDealCount,
  aditCprDeal: signedMoney(updated.aditCprDeal - locked.aditCprDeal),
  aditRate: signedMoney(updated.aditRate - locked.aditRate),
  avitCommission: signedMoney(updated.avitCommission - locked.avitCommission),
  nidaCommission: signedMoney(updated.nidaCommission - locked.nidaCommission),
  aditCommission: signedMoney(updated.aditCommission - locked.aditCommission),
  totalCommission: signedMoney(updated.totalCommission - locked.totalCommission),
});
