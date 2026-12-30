import { buildRhiApiUrl } from './internal/rhiApiBaseUrl';
import { getSessionApiHeaders } from './internal/sessionApiHeaders';
import type { CommissionSettings, CommissionTier } from '@/app/pages/finance/internal-commission/internalCommissionModel';

export type CommissionRunStatus = 'draft' | 'review' | 'locked' | 'paid';

export type CommissionAgreement = CommissionSettings & {
  id?: string;
  effectiveFrom: string;
  effectiveTo?: string | null;
  aditTiers: CommissionTier[];
};

export type CommissionRun = {
  id: string;
  period_start: string;
  period_end: string;
  status: CommissionRunStatus;
  source_snapshot_at: string;
  agreement_snapshot: CommissionAgreement;
  metrics: Record<string, unknown>;
  base_commission_total: number;
  reconciliation_total: number;
  grand_total: number;
  calculated_by_name?: string;
  reviewed_at?: string | null;
  reviewed_by_name?: string;
  locked_at?: string | null;
  locked_by_name?: string;
  paid_at?: string | null;
  paid_by_name?: string;
  created_at?: string;
  updated_at?: string;
};

export type CommissionHistorySummary = { paid_amount?: number } & Pick<CommissionRun,
  | 'id'
  | 'period_start'
  | 'period_end'
  | 'status'
  | 'source_snapshot_at'
  | 'metrics'
  | 'base_commission_total'
  | 'reconciliation_total'
  | 'grand_total'
  | 'calculated_by_name'
  | 'locked_at'
  | 'locked_by_name'
  | 'paid_at'
  | 'paid_by_name'
  | 'created_at'
  | 'updated_at'
>;

export type CommissionRunItem = {
  id: string;
  run_id: string;
  recipient_key: 'avit' | 'nida' | 'adit';
  recipient_user_id: string;
  recipient_name: string;
  order_id: string;
  item_kind: 'base' | 'reconciliation';
  source_period_start: string;
  source_period_end: string;
  lead_date: string;
  completed_date?: string | null;
  advertiser_id?: string | null;
  order_status: string;
  basis_amount: number;
  rate: number;
  commission_amount: number;
  calculation_basis: string;
};

export type CommissionRunEvent = {
  id: string;
  event_type: string;
  from_status?: string | null;
  to_status?: string | null;
  actor_name: string;
  note?: string;
  created_at: string;
};

export type CommissionReconciliationDecision = 'pending' | 'include' | 'defer';

export type CommissionReconciliationTotals = {
  eligibleRevenue: number;
  eligibleOrderCount: number;
  aditRevenue: number;
  aditSpendDashboard: number;
  aditDealCount: number;
  aditCprDeal: number;
  aditRate: number;
  avitCommission: number;
  nidaCommission: number;
  aditCommission: number;
  totalCommission: number;
};

export type CommissionReconciliationGroup = {
  key: string;
  sourcePeriodStart: string;
  sourcePeriodEnd: string;
  sourceStatus: 'locked' | 'paid';
  lockedSnapshotAt: string;
  locked: CommissionReconciliationTotals;
  updated: CommissionReconciliationTotals;
  delta: CommissionReconciliationTotals;
  decision: CommissionReconciliationDecision;
  note: string;
  canInclude: boolean;
};

export type CommissionPreview = {
  sourceSnapshotAt: string;
  metrics: Record<string, unknown>;
  baseTotal: number;
  reconciliationTotal: number;
  grandTotal: number;
  recipientTotals: Record<'avit' | 'nida' | 'adit', number>;
  orders: CommissionPreviewOrder[];
  reconciliationGroups: CommissionReconciliationGroup[];
};

export type CommissionPreviewOrder = {
  id: string;
  leadDate: string;
  customerName: string;
  advertiserId: string;
  status: string;
  revenue: number;
};

export type CommissionBank = { id: string; label: string };
export type CommissionPayment = {
  id: string;
  run_id: string;
  recipient_key: CommissionRunItem['recipient_key'];
  recipient_user_id: string;
  recipient_name: string;
  amount: number;
  paid_on: string;
  account_label: string;
  note: string;
  has_proof: boolean;
  actor_name: string;
  created_at: string;
};

type CommissionDataResponse = {
  payments: CommissionPayment[];
  banks: CommissionBank[];
  agreement: CommissionAgreement | null;
  run: CommissionRun | null;
  items: CommissionRunItem[];
  events: CommissionRunEvent[];
  preview: CommissionPreview | null;
  reconciliationGroups: CommissionReconciliationGroup[];
};

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(buildRhiApiUrl(`/internal-commissions${path}`), {
    ...init,
    cache: 'no-store',
    headers: await getSessionApiHeaders({
      includeJsonContentType: Boolean(init?.body),
      headers: init?.headers,
    }),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload?.error || `Permintaan komisi gagal (${response.status}).`);
  return payload as T;
}

export const getInternalCommissionData = (periodStart: string, periodEnd: string) =>
  request<CommissionDataResponse>(`/data?periodStart=${encodeURIComponent(periodStart)}&periodEnd=${encodeURIComponent(periodEnd)}`);

export const getInternalCommissionHistory = (limit = 24) =>
  request<{ runs: CommissionHistorySummary[] }>(`/history?limit=${encodeURIComponent(limit)}`);

export const saveInternalCommissionAgreement = (agreement: CommissionAgreement) =>
  request<{ agreement: CommissionAgreement }>('/agreement', {
    method: 'PUT',
    body: JSON.stringify(agreement),
  });

export const calculateInternalCommissionRun = (
  periodStart: string,
  periodEnd: string,
  reconciliationDecisions: Array<Pick<CommissionReconciliationGroup, 'sourcePeriodStart' | 'decision' | 'note' | 'delta' | 'locked' | 'canInclude'>> = [],
) =>
  request<{ run: CommissionRun }>('/runs/calculate', {
    method: 'POST',
    body: JSON.stringify({ periodStart, periodEnd, reconciliationDecisions }),
  });

export const transitionInternalCommissionRun = (
  runId: string,
  action: 'review' | 'reopen' | 'lock',
  updatedAt: string,
) => request<{ run: CommissionRun }>(`/runs/${encodeURIComponent(runId)}/transition`, {
  method: 'POST',
  body: JSON.stringify({ action, updatedAt }),
});

export const recordCommissionPayment = (runId: string, fields: {
  requestId: string;
  key: CommissionRunItem['recipient_key'];
  user: string;
  expectedPaid: number;
  amount: number;
  date: string;
  account: string;
  note: string;
  proof: string | null;
}) => request<{ id: string }>(`/runs/${encodeURIComponent(runId)}/payments`, {
  method: 'POST', body: JSON.stringify(fields),
});

export const getCommissionProof = (id: string) =>
  request<{ proof: string }>(`/payments/${encodeURIComponent(id)}/proof`, { cache: 'no-store' });
