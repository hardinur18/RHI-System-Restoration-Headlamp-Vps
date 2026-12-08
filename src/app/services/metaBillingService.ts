import { buildRhiApiUrl } from './internal/rhiApiBaseUrl';
import { fetchWithTimeout } from './internal/fetchWithTimeout';
import { getSessionApiHeaders } from './internal/sessionApiHeaders';

export type MetaBillingModel = 'spend_cap' | 'threshold' | 'prepaid_third_party';
export type MetaBalanceSource = 'meta_api' | 'ledger';
export type MetaBillingHealth = 'safe' | 'warning' | 'critical' | 'unknown' | 'unconfigured';

export type MetaBillingConfig = {
  id: string;
  adAccountId: string;
  adAccountName: string;
  businessManagerId: string | null;
  businessManagerName: string;
  billingModel: MetaBillingModel;
  balanceSource: MetaBalanceSource;
  billingThreshold: number;
  billingDay: number | null;
  openingBalance: number;
  trackingStartedAt: string;
  minimumBalance: number;
  warningDays: number;
  criticalDays: number;
  enabled: boolean;
  notes: string;
  updatedAt: string;
};

export type MetaBillingAccount = {
  accountId: string;
  accountName: string;
  businessManagerId: string | null;
  businessManagerName: string;
  accountStatus: number | null;
  currency: string;
  isPrepayAccount: boolean | null;
  apiBalance: number | null;
  apiAmountSpent: number | null;
  apiSpendCap: number | null;
  apiStoredBalance: number | null;
  spendLast7Days: number;
  spendToday: number;
  averageDailySpend: number;
  spendSinceTracking: number;
  topupTotal: number;
  lastTopup: { id: string; date: string; amount: number; provider: string } | null;
  remainingAmount: number | null;
  estimatedDays: number | null;
  projectedPaymentDate: string | null;
  projectedPaymentReason: 'threshold' | 'monthly_billing' | null;
  healthStatus: MetaBillingHealth;
  balanceSource: MetaBalanceSource | 'unconfigured';
  billingModel: MetaBillingModel;
  monitoringReady: boolean;
  projectionReady: boolean;
  liveError: string | null;
  config: MetaBillingConfig | null;
};

export type MetaBillingDashboard = {
  generatedAt: string;
  source: string;
  cacheStatus: 'hit' | 'miss';
  providerError: string | null;
  snapshotCount?: number;
  accounts: MetaBillingAccount[];
  summary: {
    safe: number;
    warning: number;
    critical: number;
    unconfigured: number;
    totalRemaining: number;
    spendLast7Days: number;
  };
};

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = await getSessionApiHeaders({
    includeJsonContentType: Boolean(init?.body),
    headers: init?.headers,
  });
  const response = await fetchWithTimeout(buildRhiApiUrl(path), { ...init, headers }, 45_000);
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(payload?.error || 'Layanan Saldo & Billing Meta gagal merespons.');
  }
  return payload as T;
}

const addProjectedDate = (days: number | null) => {
  if (days == null || !Number.isFinite(days)) return null;
  const date = new Date();
  date.setHours(12, 0, 0, 0);
  date.setDate(date.getDate() + Math.max(0, Math.ceil(days)));
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};

const normalizeAccount = (account: MetaBillingAccount): MetaBillingAccount => {
  const billingModel = account.billingModel || account.config?.billingModel ||
    ((account.apiSpendCap || 0) > 0 ? 'spend_cap' : 'threshold');
  const inferredSpendCapRemaining = billingModel === 'spend_cap' && account.apiSpendCap != null && account.apiAmountSpent != null
    ? Math.max(account.apiSpendCap - account.apiAmountSpent, 0)
    : null;
  const remainingAmount = billingModel === 'spend_cap'
    ? inferredSpendCapRemaining
    : account.remainingAmount;
  const monitoringReady = billingModel === 'spend_cap'
    ? inferredSpendCapRemaining != null
    : billingModel === 'threshold'
      ? Boolean(account.monitoringReady ?? (account.apiBalance != null))
      : Boolean(account.monitoringReady ?? account.config?.enabled);
  const projectionReady = account.projectionReady ?? (
    billingModel === 'spend_cap'
      ? inferredSpendCapRemaining != null
      : billingModel === 'threshold'
        ? Boolean(account.config?.enabled && account.config.billingThreshold > 0 && remainingAmount != null)
        : monitoringReady
  );
  const estimatedDays = remainingAmount != null && account.averageDailySpend > 0
    ? remainingAmount / account.averageDailySpend
    : account.estimatedDays;
  let healthStatus = account.healthStatus;
  if (billingModel === 'spend_cap' && monitoringReady) {
    const warningDays = account.config?.warningDays ?? 3;
    const criticalDays = account.config?.criticalDays ?? 1;
    if (remainingAmount != null && (remainingAmount <= 0 || (estimatedDays != null && estimatedDays <= criticalDays))) {
      healthStatus = 'critical';
    } else if (estimatedDays != null && estimatedDays <= warningDays) {
      healthStatus = 'warning';
    } else {
      healthStatus = 'safe';
    }
  }
  return {
    ...account,
    billingModel,
    remainingAmount,
    estimatedDays,
    projectedPaymentDate: account.projectedPaymentDate ||
      (billingModel === 'threshold' ? addProjectedDate(estimatedDays) : null),
    projectedPaymentReason: account.projectedPaymentReason ||
      (billingModel === 'threshold' && estimatedDays != null ? 'threshold' : null),
    monitoringReady,
    projectionReady,
    healthStatus,
    balanceSource: billingModel === 'spend_cap' ? 'meta_api' : account.balanceSource,
  };
};

const normalizeDashboard = (dashboard: MetaBillingDashboard): MetaBillingDashboard => {
  const accounts = dashboard.accounts.map(normalizeAccount);
  const summary = accounts.reduce((result, account) => {
    if (account.healthStatus === 'safe') result.safe += 1;
    if (account.healthStatus === 'warning') result.warning += 1;
    if (account.healthStatus === 'critical') result.critical += 1;
    if (!account.monitoringReady) result.unconfigured += 1;
    if (account.monitoringReady && account.remainingAmount != null) result.totalRemaining += account.remainingAmount;
    result.spendLast7Days += account.spendLast7Days;
    return result;
  }, { safe: 0, warning: 0, critical: 0, unconfigured: 0, totalRemaining: 0, spendLast7Days: 0 });
  return { ...dashboard, accounts, summary };
};

export const fetchMetaBillingDashboard = async (options: { fresh?: boolean } = {}) =>
  normalizeDashboard(
    await request<MetaBillingDashboard>(
      `/meta/billing/dashboard${options.fresh ? '?fresh=1' : ''}`,
      { cache: 'no-store' },
    ),
  );

export const syncMetaBillingDashboard = async () =>
  normalizeDashboard(await request<MetaBillingDashboard>('/meta/billing/sync', { method: 'POST' }));

export const saveMetaBillingConfig = (
  accountId: string,
  input: Omit<MetaBillingConfig, 'id' | 'adAccountId' | 'updatedAt'>,
) =>
  request<{ config: MetaBillingConfig }>(`/meta/billing/configs/${accountId}`, {
    method: 'POST',
    body: JSON.stringify(input),
  });

export const createMetaBalanceTopup = (input: {
  adAccountId: string;
  topupDate: string;
  amount: number;
  provider?: string;
  reference?: string;
  notes?: string;
}) =>
  request<{ topup: Record<string, unknown> }>('/meta/billing/topups', {
    method: 'POST',
    body: JSON.stringify(input),
  });

export type MetaBillingHistory = {
  snapshots: Array<{
    id: string;
    billing_model: MetaBillingModel;
    currency: string;
    captured_at: string;
    api_balance: number | null;
    api_amount_spent: number | null;
    api_spend_cap: number | null;
    remaining_amount: number | null;
    estimated_days: number | null;
    average_daily_spend: number;
    health_status: MetaBillingHealth;
    source: string;
  }>;
  topups: Array<{
    id: string;
    topup_date: string;
    amount: number;
    provider: string;
    reference: string;
    notes: string;
    created_by_name: string;
    created_at: string;
  }>;
};

export const fetchMetaBillingHistory = (accountId: string) =>
  request<MetaBillingHistory>(`/meta/billing/history/${accountId}`);
