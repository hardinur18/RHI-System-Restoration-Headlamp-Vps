import { commissionBalances } from './commissionBalances';
import React from 'react';
import { CommissionPayments, PaymentHistory } from './CommissionPayments';
import {
  AlertTriangle,
  BadgePercent,
  Banknote,
  Calculator,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock3,
  Download,
  FileCheck2,
  History,
  LockKeyhole,
  ReceiptText,
  RefreshCw,
  Save,
  Settings2,
  ShieldCheck,
} from 'lucide-react';
import { Badge } from '@/app/components/ui/badge';
import { Button } from '@/app/components/ui/button';
import { Input } from '@/app/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/app/components/ui/select';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/app/components/ui/tabs';
import {
  OperationalKpiCard,
  OperationalPageHeader,
  OperationalPageShell,
  OperationalTableCard,
} from '@/app/components/ui/operational-page';
import { cn } from '@/app/components/ui/utils';
import { useMasterData } from '@/app/pages/master-data/context';
import type { DailyAd, Order, User } from '@/app/pages/master-data/data';
import { toast } from 'sonner';
import {
  calculateInternalCommissionRun,
  getInternalCommissionData,
  getInternalCommissionHistory,
  saveInternalCommissionAgreement,
  transitionInternalCommissionRun,
  type CommissionRun,
  type CommissionPayment,
  type CommissionBank,
  type CommissionRunEvent,
  type CommissionHistorySummary,
  type CommissionReconciliationDecision,
  type CommissionReconciliationGroup,
  type CommissionRunItem,
  type CommissionPreview,
  type CommissionPreviewOrder,
} from '@/app/services/internalCommissionService';
import {
  DEFAULT_COMMISSION_TIERS,
  calculateInternalCommission,
  getCommissionPeriod,
  getOrderLeadDate,
  getOrderRevenue,
  isDateInPeriod,
  parseDateKey,
  shiftCommissionPeriod,
  type CommissionPeriod,
  type CommissionSettings,
} from './internalCommissionModel';

const SETTINGS_STORAGE_KEY = 'rhi.internal-commission.settings.v1';

const formatCurrency = (value: number) => new Intl.NumberFormat('id-ID', {
  style: 'currency',
  currency: 'IDR',
  maximumFractionDigits: 0,
}).format(value || 0);

const formatNumber = (value: number) => new Intl.NumberFormat('id-ID', {
  maximumFractionDigits: 1,
}).format(value || 0);

const formatDateTime = (value?: string | null) => value
  ? new Intl.DateTimeFormat('id-ID', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Jakarta' }).format(new Date(value))
  : '-';

const formatDateKey = (value?: string | null) => value
  ? new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(`${value}T00:00:00Z`))
  : '-';

const RUN_STATUS_LABEL: Record<NonNullable<CommissionRun['status']>, string> = {
  draft: 'Draft',
  review: 'Menunggu review',
  locked: 'Terkunci',
  paid: 'Lunas',
};

const runStatusTone = (status: CommissionRun['status']) => {
  if (status === 'paid') return 'border-emerald-200 bg-emerald-50 text-emerald-800';
  if (status === 'locked') return 'border-blue-200 bg-blue-50 text-blue-800';
  if (status === 'review') return 'border-violet-200 bg-violet-50 text-violet-800';
  return 'border-slate-200 bg-slate-50 text-slate-700';
};

const downloadCsv = (filename: string, rows: Array<Array<string | number>>) => {
  const csv = rows.map((row) => row.map((cell) => `"${String(cell ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
  const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
};

const normalizeName = (value?: string) => (value || '').trim().toLocaleLowerCase('id-ID');

const findUserByName = (users: User[], tokens: string[], role?: User['role']) =>
  users.find((user) => {
    if (role && user.role !== role) return false;
    const name = normalizeName(user.name);
    return tokens.every((token) => name.includes(token));
  });

const getDefaultSettings = (users: User[]): CommissionSettings => ({
  avitUserId:
    findUserByName(users, ['muhamad', 'avit', 'apipudin'], 'Admin PIC')?.id ||
    findUserByName(users, ['avit'], 'Admin PIC')?.id ||
    findUserByName(users, ['avit'])?.id || '',
  nidaUserId:
    findUserByName(users, ['nida'], 'Finance')?.id ||
    findUserByName(users, ['nida'])?.id || '',
  aditAdvertiserId:
    findUserByName(users, ['adit', 'pramuji'], 'Advertiser')?.id ||
    findUserByName(users, ['adit'], 'Advertiser')?.id ||
    '',
  avitRate: 2,
  nidaRate: 1,
});

const loadStoredSettings = (): Partial<CommissionSettings> => {
  if (typeof window === 'undefined') return {};
  try {
    return JSON.parse(window.localStorage.getItem(SETTINGS_STORAGE_KEY) || '{}');
  } catch {
    return {};
  }
};

const orderStatusLabel: Record<Order['status'], string> = {
  pending: 'Terjadwal',
  processing: 'Diproses',
  waiting: 'Menunggu',
  done: 'Selesai',
  cancelled: 'Batal',
  reschedule: 'Jadwal ulang',
  teknisi_completed: 'Selesai teknisi',
  otw: 'OTW',
  working: 'Pengerjaan',
  qc: 'Menunggu QC',
};

const statusTone = (status: Order['status']) => {
  if (status === 'done') return 'bg-emerald-50 text-emerald-700 border-emerald-200';
  if (status === 'cancelled') return 'bg-rose-50 text-rose-700 border-rose-200';
  return 'bg-amber-50 text-amber-700 border-amber-200';
};

function SettingsSelect({
  label,
  value,
  users,
  onChange,
  placeholder,
}: {
  label: string;
  value: string;
  users: User[];
  onChange: (value: string) => void;
  placeholder: string;
}) {
  return (
    <label className="space-y-2">
      <span className="block text-sm font-semibold text-slate-700 dark:text-slate-200">{label}</span>
      <Select value={value || undefined} onValueChange={onChange}>
        <SelectTrigger className="h-11 w-full bg-white dark:bg-slate-900">
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent>
          {users.map((user) => (
            <SelectItem key={user.id} value={user.id}>{user.name} · {user.role}</SelectItem>
          ))}
        </SelectContent>
      </Select>
    </label>
  );
}
function OrderRows({
  orders,
  resolveAdvertiserName,
  emptyLabel,
}: {
  orders: Order[];
  resolveAdvertiserName: (order: Order) => string;
  emptyLabel: string;
}) {
  if (orders.length === 0) {
    return <div className="p-8 text-center text-sm font-medium text-slate-500">{emptyLabel}</div>;
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[840px] border-collapse text-sm">
        <thead>
          <tr className="border-b border-slate-200 bg-slate-50/80 text-left text-xs font-semibold uppercase tracking-wide text-slate-500 dark:border-slate-800 dark:bg-slate-900/70">
            <th className="px-5 py-3">ID Order</th>
            <th className="px-5 py-3">Tanggal Lead</th>
            <th className="px-5 py-3">Pelanggan</th>
            <th className="px-5 py-3">Advertiser</th>
            <th className="px-5 py-3">Status</th>
            <th className="px-5 py-3 text-right">Omset</th>
          </tr>
        </thead>
        <tbody>
          {orders.map((order) => (
            <tr key={order.id} className="border-b border-slate-100 last:border-0 dark:border-slate-800">
              <td className="px-5 py-3.5 font-semibold text-blue-700 dark:text-blue-300">{order.id}</td>
              <td className="px-5 py-3.5 text-slate-600 dark:text-slate-300">{getOrderLeadDate(order) || '-'}</td>
              <td className="px-5 py-3.5 font-medium text-slate-900 dark:text-slate-100">{order.customerName || '-'}</td>
              <td className="px-5 py-3.5 text-slate-600 dark:text-slate-300">{resolveAdvertiserName(order)}</td>
              <td className="px-5 py-3.5">
                <span className={cn('inline-flex rounded-full border px-2.5 py-1 text-xs font-semibold', statusTone(order.status))}>
                  {orderStatusLabel[order.status]}
                </span>
              </td>
              <td className="px-5 py-3.5 text-right font-semibold text-slate-900 dark:text-slate-100">
                {formatCurrency(getOrderRevenue(order))}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function PreviewOrderRows({
  orders,
  advertiserNames,
  emptyLabel,
}: {
  orders: CommissionPreviewOrder[];
  advertiserNames: Map<string, string>;
  emptyLabel: string;
}) {
  if (orders.length === 0) {
    return <div className="p-8 text-center text-sm font-medium text-slate-500">{emptyLabel}</div>;
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[760px] text-sm">
        <thead><tr className="border-b border-slate-200 bg-slate-50/80 text-left text-xs font-semibold uppercase text-slate-500 dark:border-slate-800 dark:bg-slate-900/70">
          <th className="px-5 py-3">Order</th><th className="px-5 py-3">Tanggal lead</th><th className="px-5 py-3">Pelanggan</th><th className="px-5 py-3">Advertiser</th><th className="px-5 py-3">Status</th><th className="px-5 py-3 text-right">Omset</th>
        </tr></thead>
        <tbody>{orders.map((order) => (
          <tr key={order.id} className="border-b border-slate-100 last:border-0 dark:border-slate-800">
            <td className="px-5 py-3.5 font-semibold text-blue-700">{order.id}</td>
            <td className="px-5 py-3.5 text-slate-600">{order.leadDate || '-'}</td>
            <td className="px-5 py-3.5 font-medium">{order.customerName || '-'}</td>
            <td className="px-5 py-3.5 text-slate-600">{advertiserNames.get(order.advertiserId) || (order.advertiserId ? 'Advertiser tidak dikenal' : 'Belum teratribusi')}</td>
            <td className="px-5 py-3.5"><span className={cn('inline-flex rounded-full border px-2.5 py-1 text-xs font-semibold', statusTone(order.status as Order['status']))}>{orderStatusLabel[order.status as Order['status']] || order.status}</span></td>
            <td className="px-5 py-3.5 text-right font-semibold">{formatCurrency(order.revenue)}</td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}

export function InternalCommissionPage() {
  const {
    currentRole,
    users,
    orders,
    dailyAds,
    adAccounts,
    adAccountOwnerAssignments,
    ensureOrdersForDateRange,
    ensureAdPerformanceInputsForDateRange,
  } = useMasterData();
  const [period, setPeriod] = React.useState<CommissionPeriod>(() => getCommissionPeriod());
  const [settings, setSettings] = React.useState<CommissionSettings>(() => ({
    ...getDefaultSettings([]),
    ...loadStoredSettings(),
  }));
  const [isLoading, setIsLoading] = React.useState(false);
  const [isLedgerLoading, setIsLedgerLoading] = React.useState(false);
  const [isHistoryLoading, setIsHistoryLoading] = React.useState(false);
  const [isMutating, setIsMutating] = React.useState(false);
  const [loadError, setLoadError] = React.useState('');
  const [ledgerNotice, setLedgerNotice] = React.useState('');
  const [historyError, setHistoryError] = React.useState('');
  const [run, setRun] = React.useState<CommissionRun | null>(null);
  const [historyRuns, setHistoryRuns] = React.useState<CommissionHistorySummary[]>([]);
  const [serverPreview, setServerPreview] = React.useState<CommissionPreview | null>(null);
  const [reconciliationGroups, setReconciliationGroups] = React.useState<CommissionReconciliationGroup[]>([]);
  const [runItems, setRunItems] = React.useState<CommissionRunItem[]>([]);
  const [payments, setPayments] = React.useState<CommissionPayment[]>([]);
  const [banks, setBanks] = React.useState<CommissionBank[]>([]);
  const ledgerRequest = React.useRef(0);
  const historyRequest = React.useRef(0);
  const [runEvents, setRunEvents] = React.useState<CommissionRunEvent[]>([]);
  const [effectiveFrom, setEffectiveFrom] = React.useState('2026-01-01');
  const [activeTab, setActiveTab] = React.useState('summary');
  const userSelectedPeriodRef = React.useRef(false);
  const autoSelectedPeriodRef = React.useRef(false);

  React.useEffect(() => {
    if (users.length === 0) return;
    const defaults = getDefaultSettings(users);
    setSettings((current) => ({
      ...current,
      avitUserId: current.avitUserId || defaults.avitUserId,
      nidaUserId: current.nidaUserId || defaults.nidaUserId,
      aditAdvertiserId: current.aditAdvertiserId || defaults.aditAdvertiserId,
    }));
  }, [users]);

  React.useEffect(() => {
    const historyStart = shiftCommissionPeriod(period, -6).start;
    let cancelled = false;
    setIsLoading(true);
    setLoadError('');
    void Promise.allSettled([
      ensureOrdersForDateRange({ from: historyStart, to: period.end, mode: 'lead' }),
      ensureAdPerformanceInputsForDateRange({ from: historyStart, to: period.end }),
    ]).then((results) => {
      if (cancelled) return;
      const failures = results.filter((result) => result.status === 'rejected');
      if (failures.length > 0) {
        setLoadError('Sebagian data komisi gagal dimuat. Gunakan Hitung ulang atau periksa koneksi UAT.');
      }
    }).finally(() => {
      if (!cancelled) setIsLoading(false);
    });
    return () => { cancelled = true; };
  }, [ensureAdPerformanceInputsForDateRange, ensureOrdersForDateRange, period]);

  const loadLedger = React.useCallback(async () => {
    const request = ++ledgerRequest.current;
    setIsLedgerLoading(true);
    setLedgerNotice('');
    try {
      const data = await getInternalCommissionData(period.start, period.end);
      if (request !== ledgerRequest.current) return;
      setPayments(data.payments || []);
      setBanks(data.banks || []);
      setRun(data.run);
      setServerPreview(data.preview || null);
      setReconciliationGroups(data.reconciliationGroups || data.preview?.reconciliationGroups || []);
      setRunItems(data.items || []);
      setRunEvents(data.events || []);
      if (data.agreement) {
        setSettings((current) => ({
          ...current,
          avitUserId: data.agreement!.avitUserId,
          nidaUserId: data.agreement!.nidaUserId,
          aditAdvertiserId: data.agreement!.aditAdvertiserId,
          avitRate: Number(data.agreement!.avitRate),
          nidaRate: Number(data.agreement!.nidaRate),
        }));
        setEffectiveFrom(data.agreement.effectiveFrom);
      }
    } catch (error) {
      if (request !== ledgerRequest.current) return;
      setPayments([]);
      setBanks([]);
      setRun(null);
      setServerPreview(null);
      setReconciliationGroups([]);
      setRunItems([]);
      setRunEvents([]);
      setLedgerNotice(error instanceof Error ? error.message : 'Ledger belum tersedia.');
    } finally {
      if (request === ledgerRequest.current) setIsLedgerLoading(false);
    }
  }, [period.end, period.start]);

  const loadHistory = React.useCallback(async () => {
    const request = ++historyRequest.current;
    setIsHistoryLoading(true);
    setHistoryError('');
    try {
      const data = await getInternalCommissionHistory();
      if (request === historyRequest.current) setHistoryRuns(data.runs || []);
    } catch (error) {
      if (request !== historyRequest.current) return;
      setHistoryRuns([]);
      setHistoryError(error instanceof Error ? error.message : 'Riwayat periode gagal dimuat.');
    } finally {
      if (request === historyRequest.current) setIsHistoryLoading(false);
    }
  }, []);

  React.useEffect(() => {
    setRun(null);
    setRunItems([]);
    setRunEvents([]);
    setPayments([]);
    setBanks([]);
    setServerPreview(null);
    setReconciliationGroups([]);
    void loadLedger();
  }, [loadLedger]);

  React.useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  React.useEffect(() => {
    if (isLoading || userSelectedPeriodRef.current || autoSelectedPeriodRef.current || orders.length === 0) return;
    if (orders.some((order) => isDateInPeriod(getOrderLeadDate(order), period))) {
      autoSelectedPeriodRef.current = true;
      return;
    }

    const latestLeadDate = orders
      .map(getOrderLeadDate)
      .filter(Boolean)
      .sort((left, right) => right.localeCompare(left))[0];
    if (!latestLeadDate) return;

    const latestDataPeriod = getCommissionPeriod(parseDateKey(latestLeadDate));
    autoSelectedPeriodRef.current = true;
    if (latestDataPeriod.start !== period.start) {
      setPeriod(latestDataPeriod);
      toast.info(`Periode otomatis diarahkan ke data terakhir: ${latestDataPeriod.label}`);
    }
  }, [isLoading, orders, period]);

  const userNameById = React.useMemo(() => new Map(users.map((user) => [user.id, user.name])), [users]);
  const adAccountById = React.useMemo(() => new Map(adAccounts.map((account) => [account.id, account])), [adAccounts]);

  const resolveAdvertiserId = React.useCallback((order: Order) => {
    if (order.advertiserId) return order.advertiserId;
    if (!order.adAccountId) return '';
    const leadDate = getOrderLeadDate(order);
    const assignment = adAccountOwnerAssignments
      .filter((item) => item.adAccountId === order.adAccountId && item.status === 'active')
      .filter((item) => !leadDate || (item.startDate <= leadDate && (!item.endDate || item.endDate >= leadDate)))
      .sort((left, right) => right.startDate.localeCompare(left.startDate))[0];
    return assignment?.advertiserId || adAccountById.get(order.adAccountId)?.advertiserId || '';
  }, [adAccountById, adAccountOwnerAssignments]);

  const normalizedAds = React.useMemo<DailyAd[]>(() => dailyAds.map((ad) => {
    if (ad.advertiserId || !ad.adAccountId) return ad;
    const assignment = adAccountOwnerAssignments
      .filter((item) => item.adAccountId === ad.adAccountId && item.status === 'active')
      .filter((item) => item.startDate <= ad.date && (!item.endDate || item.endDate >= ad.date))
      .sort((left, right) => right.startDate.localeCompare(left.startDate))[0];
    const advertiserId = assignment?.advertiserId || adAccountById.get(ad.adAccountId)?.advertiserId || '';
    return advertiserId ? { ...ad, advertiserId } : ad;
  }), [adAccountById, adAccountOwnerAssignments, dailyAds]);

  const calculation = React.useMemo(() => calculateInternalCommission({
    period,
    orders,
    dailyAds: normalizedAds,
    settings,
    resolveAdvertiserId,
  }), [normalizedAds, orders, period, resolveAdvertiserId, settings]);

  const activeUsers = React.useMemo(() => users.filter((user) => user.status === 'active'), [users]);
  const advertisers = React.useMemo(
    () => activeUsers.filter((user) => user.role === 'Advertiser'),
    [activeUsers],
  );
  const resolveAdvertiserName = React.useCallback((order: Order) => {
    const advertiserId = resolveAdvertiserId(order);
    return advertiserId ? userNameById.get(advertiserId) || 'Advertiser tidak dikenal' : 'Belum teratribusi';
  }, [resolveAdvertiserId, userNameById]);

  const saveAgreement = async () => {
    if (!settings.avitUserId || !settings.nidaUserId || !settings.aditAdvertiserId) {
      toast.error('Pilih akun Avit, Nida, dan Adit terlebih dahulu.');
      return;
    }
    setIsMutating(true);
    try {
      await saveInternalCommissionAgreement({
        ...settings,
        effectiveFrom,
        effectiveTo: null,
        aditTiers: DEFAULT_COMMISSION_TIERS,
      });
      window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
      toast.success('Akad tersimpan aman di database');
      await loadLedger();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Akad gagal disimpan.');
    } finally {
      setIsMutating(false);
    }
  };

  const updateReconciliationDecision = (
    sourcePeriodStart: string,
    decision: CommissionReconciliationDecision,
    note?: string,
  ) => {
    setReconciliationGroups((groups) => groups.map((group) =>
      group.sourcePeriodStart === sourcePeriodStart
        ? { ...group, decision, note: note ?? group.note }
        : group
    ));
  };

  const calculateSnapshot = async () => {
    const invalidGroup = reconciliationGroups.find((group) =>
      group.decision === 'pending' ||
      (group.decision === 'include' && !group.canInclude) ||
      (group.decision === 'defer' && !(group.note || '').trim())
    );
    if (invalidGroup) {
      setActiveTab('reconciliation');
      toast.error(invalidGroup.decision === 'defer'
        ? 'Isi alasan untuk periode yang ditunda.'
        : 'Validasi semua selisih periode sebelumnya terlebih dahulu.');
      return;
    }
    setIsMutating(true);
    try {
      const result = await calculateInternalCommissionRun(
        period.start,
        period.end,
        reconciliationGroups.map((group) => ({
          sourcePeriodStart: group.sourcePeriodStart,
          locked: group.locked,
          delta: group.delta,
          canInclude: group.canInclude,
          decision: group.decision,
          note: group.note,
        })),
      );
      setRun(result.run);
      toast.success('Snapshot komisi berhasil dihitung dari database');
      await Promise.all([loadLedger(), loadHistory()]);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Snapshot gagal dihitung.');
    } finally {
      setIsMutating(false);
    }
  };

  const transitionRun = async (action: 'review' | 'reopen' | 'lock') => {
    if (!run?.updated_at || run.period_start !== period.start || isLedgerLoading) return;
    const confirmations: Partial<Record<typeof action, string>> = {
      lock: `Kunci ${period.label} sebesar ${formatCurrency(Number(run.grand_total))}? Hak komisi menjadi final dan dicatat sekali di Biaya Operasional. Pembayaran dicatat terpisah.`,
    };
    if (confirmations[action] && !window.confirm(confirmations[action])) return;
    setIsMutating(true);
    try {
      const result = await transitionInternalCommissionRun(run.id, action, run.updated_at);
      setRun(result.run);
      toast.success(`Status periode menjadi ${RUN_STATUS_LABEL[result.run.status]}`);
      await Promise.all([loadLedger(), loadHistory()]);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Status gagal diperbarui.');
    } finally {
      setIsMutating(false);
    }
  };

  const exportRun = () => {
    if (!run || runItems.length === 0) {
      toast.error('Hitung dan simpan snapshot terlebih dahulu.');
      return;
    }
    downloadCsv(`komisi-internal-${run.period_start}-${run.period_end}.csv`, [
      ['Penerima', 'Order', 'Jenis', 'Periode sumber', 'Tanggal lead', 'Tanggal selesai', 'Dasar', 'Rate (%)', 'Komisi'],
      ...runItems.map((item) => [
        item.recipient_name,
        item.item_kind === 'reconciliation' ? '' : item.order_id,
        item.item_kind === 'reconciliation' ? 'Rekonsiliasi' : 'Periode berjalan',
        `${item.source_period_start} s.d. ${item.source_period_end}`,
        item.lead_date,
        item.completed_date || '',
        item.basis_amount,
        item.rate,
        item.commission_amount,
      ]),
    ]);
  };

  const openHistoryRun = (historyRun: CommissionHistorySummary) => {
    userSelectedPeriodRef.current = true;
    setPeriod({
      start: historyRun.period_start,
      end: historyRun.period_end,
      label: `${formatDateKey(historyRun.period_start)} - ${formatDateKey(historyRun.period_end)}`,
    });
    setActiveTab(historyRun.status === 'paid' || historyRun.status === 'locked' ? 'payments' : 'summary');
  };

  if (currentRole !== 'Owner') {
    return (
      <div className="mx-auto flex min-h-[520px] max-w-xl items-center justify-center p-6">
        <div className="surfacePanel w-full p-8 text-center">
          <ShieldCheck className="mx-auto mb-4 h-10 w-10 text-slate-400" />
          <h1 className="text-xl font-bold text-slate-900 dark:text-white">Khusus Owner</h1>
          <p className="mt-2 text-sm text-slate-500">Data akad dan komisi internal hanya dapat dibuka oleh akun Owner.</p>
        </div>
      </div>
    );
  }

  const authoritativeMetrics = run?.metrics || serverPreview?.metrics;
  const visibleEligibleRevenue = Number(authoritativeMetrics?.eligibleRevenue ?? calculation.eligibleRevenue);
  const visiblePendingRevenue = Number(authoritativeMetrics?.pendingRevenue ?? calculation.pendingRevenue);
  const visibleEligibleOrderCount = Number(authoritativeMetrics?.eligibleOrderCount ?? calculation.eligibleOrders.length);
  const visiblePendingOrderCount = Number(authoritativeMetrics?.pendingOrderCount ?? calculation.pendingOrders.length);
  const visibleAditRevenue = Number(authoritativeMetrics?.aditRevenue ?? calculation.aditRevenue);
  const visibleAditSpend = Number(authoritativeMetrics?.aditSpendDashboard ?? calculation.aditSpendDashboard);
  const visibleAditDealCount = Number(authoritativeMetrics?.aditDealCount ?? calculation.aditDealCount);
  const visibleAditCprDeal = Number(authoritativeMetrics?.aditCprDeal ?? calculation.aditCprDeal);
  const visibleAditRate = Number(authoritativeMetrics?.aditRate ?? calculation.aditRate);
  const visibleUnattributedCount = Number(authoritativeMetrics?.unattributedOrderCount ?? calculation.unattributedOrders.length);
  const visibleCancelledCount = Number(authoritativeMetrics?.cancelledOrderCount ?? calculation.cancelledOrders.length);
  const baseRows = [
    {
      key: 'avit',
      name: userNameById.get(settings.avitUserId) || (settings.avitUserId ? 'Muhamad Avit Apipudin' : 'Avit belum dipilih'),
      basis: 'Seluruh omset selesai',
      revenue: visibleEligibleRevenue,
      rate: settings.avitRate,
      amount: run ? 0 : serverPreview?.recipientTotals.avit ?? calculation.avitCommission,
    },
    {
      key: 'nida',
      name: userNameById.get(settings.nidaUserId) || (settings.nidaUserId ? 'Nida Kholifah' : 'Nida belum dipilih'),
      basis: 'Seluruh omset selesai',
      revenue: visibleEligibleRevenue,
      rate: settings.nidaRate,
      amount: run ? 0 : serverPreview?.recipientTotals.nida ?? calculation.nidaCommission,
    },
    {
      key: 'adit',
      name: userNameById.get(settings.aditAdvertiserId) || (settings.aditAdvertiserId ? 'Adit Pramuji' : 'Adit Pramuji belum dipilih'),
      basis: 'Omset order atribusi Adit',
      revenue: visibleAditRevenue,
      rate: visibleAditRate,
      amount: run ? 0 : serverPreview?.recipientTotals.adit ?? calculation.aditCommission,
    },
  ];
  const snapshotRecipients = commissionBalances(runItems, [], false);
  const recipientRows = baseRows.flatMap<Omit<typeof baseRows[number], 'rate'> & { rate: number | null }>(row => {
    const recipients = snapshotRecipients.filter(person => person.key === row.key);
    if (!recipients.length) return [row];
    return recipients.map(person => {
      const base = runItems.find(item => item.recipient_key === person.key &&
        item.recipient_user_id === person.user && item.item_kind === 'base');
      return {
        ...row, key: person.key + ':' + person.user, name: person.name, amount: person.due,
        basis: !base ? 'Selisih periode sebelumnya' : row.basis,
        revenue: base ? row.revenue : 0, rate: base ? Number(base.rate) : null,
      };
    });
  });
  const displayedBaseTotal = run ? Number(run.base_commission_total) : serverPreview?.baseTotal ?? calculation.totalCommission;
  const displayedReconciliationTotal = run ? Number(run.reconciliation_total) : serverPreview?.reconciliationTotal ?? 0;
  const displayedGrandTotal = run ? Number(run.grand_total) : serverPreview?.grandTotal ?? calculation.totalCommission;
  const reconciliationPendingCount = reconciliationGroups.filter((group) => group.decision === 'pending').length;
  const reconciliationIncludedTotal = reconciliationGroups
    .filter((group) => group.decision === 'include')
    .reduce((total, group) => total + Number(group.delta.totalCommission || 0), 0);
  const reconciliationDeferredCount = reconciliationGroups.filter((group) => group.decision === 'defer').length;
  const reconciliationInvalidCount = reconciliationGroups.filter((group) =>
    group.decision === 'pending' ||
    (group.decision === 'include' && !group.canInclude) ||
    (group.decision === 'defer' && !(group.note || '').trim())
  ).length;
  const previewOrders = serverPreview?.orders || [];
  const previewEligibleOrders = previewOrders.filter((order) => order.status === 'done');
  const previewPendingOrders = previewOrders.filter((order) => !['done', 'cancelled'].includes(order.status));
  const dataSnapshotAt = run?.source_snapshot_at || serverPreview?.sourceSnapshotAt;
  const isCurrentPeriod = period.start === getCommissionPeriod().start;
  const paymentProgress = (entry: CommissionHistorySummary) => {
    if (entry.status !== 'locked' && entry.status !== 'paid') return null;
    const paid = Number(entry.paid_amount || 0);
    return <p className="mt-1 text-xs font-normal text-slate-500">
      Dibayar {formatCurrency(paid)} · Sisa {formatCurrency(Number(entry.grand_total) - paid)}
    </p>;
  };
  const historyOpenCount = historyRuns.filter((item) => item.status === 'draft' || item.status === 'review').length;
  const historyLockedCount = historyRuns.filter((item) => item.status === 'locked').length;
  const historyPaidTotal = historyRuns.reduce((sum,item) => sum + Number(item.paid_amount || 0), 0);
  const unpaidPeriods = historyRuns.filter(item => item.period_start < period.start &&
    item.status === 'locked' && Number(item.grand_total) > Number(item.paid_amount || 0));
  const finalRun = run?.status === 'locked' || run?.status === 'paid';
  const savedGroups = (run?.metrics.reconciliationGroups || []) as CommissionReconciliationGroup[];
  const needsSnapshot = !finalRun && (reconciliationGroups.length !== savedGroups.length ||
    reconciliationGroups.some(group => {
      const old = savedGroups.find(item => item.sourcePeriodStart === group.sourcePeriodStart);
      return !old || old.decision !== group.decision || old.note !== group.note ||
        old.delta.avitCommission !== group.delta.avitCommission || old.delta.nidaCommission !== group.delta.nidaCommission ||
        old.delta.aditCommission !== group.delta.aditCommission;
    }));
  const refreshPayments = async () => { await Promise.all([loadLedger(),loadHistory()]); };

  return (
    <OperationalPageShell className="space-y-5">
      <OperationalPageHeader
        eyebrow="KEUANGAN OWNER"
        icon={BadgePercent}
        title="Komisi Internal & Rekonsiliasi"
        subtitle="Hitung akad Avit, Nida, dan Adit dari tanggal lead periode 28–27 dengan sumber data operasional yang sama."
        showRefresh={false}
      />

      <div className="surfacePanel p-4 sm:p-5">
        <div className="flex flex-col gap-4 xl:flex-row xl:items-center xl:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-sm font-medium text-slate-600 dark:text-slate-300">Periode tanggal lead</p>
              {isCurrentPeriod && (
                <Badge variant="outline" className="h-6 rounded-full border-blue-100 bg-blue-50/70 px-2.5 text-[11px] font-medium text-blue-700">
                  Berjalan
                </Badge>
              )}
              <Badge variant="outline" className={cn(
                'h-6 gap-1.5 rounded-full px-2.5 text-[11px] font-medium',
                run?.status === 'paid' ? 'border-emerald-200 bg-emerald-50 text-emerald-800' :
                  run?.status === 'locked' ? 'border-blue-200 bg-blue-50 text-blue-800' :
                    run?.status === 'review' ? 'border-violet-200 bg-violet-50 text-violet-800' :
                      'border-slate-200 bg-slate-50/80 text-slate-600',
              )}>
                {run?.status === 'paid' || run?.status === 'locked' ? <LockKeyhole className="h-3 w-3" /> : <Clock3 className="h-3 w-3" />}
                {run?.status === 'locked' && payments.length > 0 ? 'Dibayar sebagian' : run ? RUN_STATUS_LABEL[run.status] : 'Estimasi langsung'}
              </Badge>
            </div>
            <p className="mt-2 text-base font-semibold tracking-tight text-slate-950 dark:text-white">{period.label}</p>
            <p className="mt-1 text-xs leading-5 text-slate-500 dark:text-slate-400">
              Diperbarui {dataSnapshotAt ? formatDateTime(dataSnapshotAt) : 'sedang dimuat'}
              <span className="mx-1.5 text-slate-300 dark:text-slate-600">•</span>
              {finalRun ? 'Hak komisi final' : 'Final setelah periode dikunci'}
            </p>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center xl:justify-end">
            <div className="flex items-center gap-2">
              <Button type="button" variant="outline" size="icon" disabled={isMutating} aria-label="Periode sebelumnya" onClick={() => {
                userSelectedPeriodRef.current = true;
                setPeriod((value) => shiftCommissionPeriod(value, -1));
              }}><ChevronLeft className="h-4 w-4" /></Button>
              <Button type="button" variant="outline" disabled={isMutating} className="flex-1 sm:flex-none" onClick={() => {
                userSelectedPeriodRef.current = true;
                setPeriod(getCommissionPeriod());
              }}>Periode berjalan</Button>
              <Button type="button" variant="outline" size="icon" disabled={isMutating} aria-label="Periode berikutnya" onClick={() => {
                userSelectedPeriodRef.current = true;
                setPeriod((value) => shiftCommissionPeriod(value, 1));
              }}><ChevronRight className="h-4 w-4" /></Button>
            </div>
            <Button type="button" variant="outline" onClick={exportRun} disabled={!run || isMutating}>
              <Download className="h-4 w-4" /> Export
            </Button>
            {!finalRun && <Button type="button" onClick={calculateSnapshot} disabled={isMutating || isLedgerLoading}>
              <RefreshCw className={cn('h-4 w-4', (isLoading || isMutating) && 'animate-spin')} />
              {run?.status === 'draft' ? 'Perbarui draft' : run?.status === 'review' ? 'Hitung ulang' : 'Hitung & simpan'}
            </Button>}
          </div>
        </div>
      </div>

      {loadError && (
        <div className="flex gap-3 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-rose-900">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
          <p className="text-sm font-semibold">{loadError}</p>
        </div>
      )}

      {ledgerNotice && (
        <div className="flex gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-amber-900">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
          <div>
            <p className="text-sm font-semibold">Data komisi belum terhubung. Nominal masih berupa estimasi.</p>
            <p className="mt-1 text-sm">{ledgerNotice}</p>
          </div>
        </div>
      )}

      {activeTab !== 'payments' && activeTab !== 'history' && (
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            <OperationalKpiCard icon={Banknote} tone="emerald" label="Omset selesai" value={formatCurrency(visibleEligibleRevenue)} description={`${visibleEligibleOrderCount} order selesai`} />
            <OperationalKpiCard icon={Clock3} tone="amber" label="Potensi tertunda" value={formatCurrency(visiblePendingRevenue)} description={`${visiblePendingOrderCount} order belum selesai`} />
            <OperationalKpiCard className="sm:col-span-2 xl:col-span-1" icon={BadgePercent} tone="rose" label={run ? 'Total hak komisi' : 'Estimasi komisi'} value={formatCurrency(displayedGrandTotal)} description={displayedReconciliationTotal > 0 ? `Termasuk selisih ${formatCurrency(displayedReconciliationTotal)}` : 'Avit + Nida + Adit'} />
          </div>
          <div className="grid gap-3 md:grid-cols-2">
            <OperationalKpiCard icon={ReceiptText} tone="blue" label="Spend iklan Adit" value={formatCurrency(visibleAditSpend)} description="Dasar dashboard · tanpa PPN & fee" />
            <OperationalKpiCard icon={Calculator} tone="violet" label="CPR Deal Adit" value={formatCurrency(visibleAditCprDeal)} description={`${formatCurrency(visibleAditSpend)} ÷ ${visibleAditDealCount} deal · tier ${formatNumber(visibleAditRate)}%`} />
          </div>
        </div>
      )}

      {(!settings.avitUserId || !settings.nidaUserId || !settings.aditAdvertiserId) && (
        <div className="flex gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-amber-900">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
          <div>
            <p className="font-semibold">Penerima akad belum lengkap</p>
            <p className="mt-1 text-sm">Pilih akun Avit, Nida, dan advertiser Adit di tab Pengaturan Akad supaya atribusi dan nominal final akurat.</p>
          </div>
        </div>
      )}

      <Tabs value={activeTab} onValueChange={setActiveTab} className="gap-4">
        <TabsList className="grid h-auto w-full grid-cols-2 gap-1 p-1 sm:inline-grid sm:w-auto sm:grid-cols-3 lg:grid-cols-6">
          <TabsTrigger value="summary"><FileCheck2 className="h-4 w-4" /> Ringkasan</TabsTrigger>
          <TabsTrigger value="details"><ReceiptText className="h-4 w-4" /> Detail</TabsTrigger>
          <TabsTrigger value="payments"><Banknote className="h-4 w-4" /> Pembayaran</TabsTrigger>
          <TabsTrigger value="reconciliation"><RefreshCw className="h-4 w-4" /> Rekonsiliasi</TabsTrigger>
          <TabsTrigger value="history"><History className="h-4 w-4" /> Riwayat</TabsTrigger>
          <TabsTrigger value="settings"><Settings2 className="h-4 w-4" /> Akad</TabsTrigger>
        </TabsList>

        {!isLedgerLoading && !finalRun && reconciliationGroups.length > 0 && activeTab !== 'reconciliation' && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
            <div><strong>{reconciliationGroups.length} periode dengan selisih hak komisi</strong>
              <p className="mt-1">Periksa perubahan per penerima sebelum mengunci periode. Selisih negatif tidak dipotong otomatis.</p></div>
            <Button type="button" variant="outline" onClick={()=>setActiveTab('reconciliation')}>Lihat selisih</Button>
          </div>
        )}
        <TabsContent value="summary" className="space-y-4">
          <OperationalTableCard>
            <div className="border-b border-slate-200 px-5 py-4 dark:border-slate-800">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="font-bold text-slate-900 dark:text-white">Ringkasan hak komisi</h2>
                <Button type="button" size="sm" onClick={()=>setActiveTab('payments')}>
                  <Banknote className="size-4"/> {finalRun ? 'Lihat pembayaran' : 'Kelola pembayaran'}
                </Button>
              </div>
              <p className="mt-1 text-sm text-slate-500">Nominal dihitung hanya dari order berstatus Selesai.</p>
            </div>
            <div className="grid gap-3 p-4 md:hidden">
              {recipientRows.map((row) => (
                <div key={row.key} className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0"><p className="truncate font-bold text-slate-950 dark:text-white">{row.name}</p><p className="mt-1 text-xs text-slate-500">{row.basis}</p></div>
                    <p className="shrink-0 text-base font-extrabold text-blue-700">{formatCurrency(row.amount)}</p>
                  </div>
                  <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-3 text-xs dark:border-slate-800">
                    <span className="text-slate-500">Dasar {row.rate == null ? '—' : formatCurrency(row.revenue)}</span><strong className="text-blue-700">{row.rate == null ? '—' : formatNumber(row.rate) + '%'}</strong>
                  </div>
                </div>
              ))}
              <div className="flex items-center justify-between rounded-2xl bg-blue-600 p-4 text-white">
                <span className="font-semibold">Total {run ? 'hak' : 'estimasi'}</span><strong className="text-lg">{formatCurrency(displayedGrandTotal)}</strong>
              </div>
            </div>
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full min-w-[760px] text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/80 text-left text-xs font-semibold uppercase tracking-wide text-slate-500 dark:border-slate-800 dark:bg-slate-900/70">
                    <th className="px-5 py-3">Penerima</th>
                    <th className="px-5 py-3">Dasar hitung</th>
                    <th className="px-5 py-3 text-right">Omset dasar</th>
                    <th className="px-5 py-3 text-right">Rate</th>
                    <th className="px-5 py-3 text-right">Hak komisi</th>
                  </tr>
                </thead>
                <tbody>
                  {recipientRows.map((row) => (
                    <tr key={row.key} className="border-b border-slate-100 last:border-0 dark:border-slate-800">
                      <td className="px-5 py-4 font-semibold text-slate-900 dark:text-white">{row.name}</td>
                      <td className="px-5 py-4 text-slate-600 dark:text-slate-300">{row.basis}</td>
                      <td className="px-5 py-4 text-right font-medium">{row.rate == null ? '—' : formatCurrency(row.revenue)}</td>
                      <td className="px-5 py-4 text-right font-semibold text-blue-700 dark:text-blue-300">{row.rate == null ? '—' : formatNumber(row.rate) + '%'}</td>
                      <td className="px-5 py-4 text-right font-bold text-slate-950 dark:text-white">{formatCurrency(row.amount)}</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  {displayedReconciliationTotal > 0 && (
                    <tr className="border-t border-slate-200 dark:border-slate-700">
                      <td colSpan={4} className="px-5 py-3 font-semibold text-slate-600 dark:text-slate-300">Komisi periode utama</td>
                      <td className="px-5 py-3 text-right font-bold">{formatCurrency(displayedBaseTotal)}</td>
                    </tr>
                  )}
                  {displayedReconciliationTotal > 0 && (
                    <tr className="border-t border-slate-200 dark:border-slate-700">
                      <td colSpan={4} className="px-5 py-3 font-semibold text-slate-600 dark:text-slate-300">Tambahan hak periode sebelumnya</td>
                      <td className="px-5 py-3 text-right font-bold text-amber-700">{formatCurrency(displayedReconciliationTotal)}</td>
                    </tr>
                  )}
                  <tr className="border-t border-slate-200 bg-slate-50/80 dark:border-slate-700 dark:bg-slate-900/60">
                    <td colSpan={4} className="px-5 py-4 font-bold text-slate-700 dark:text-slate-200">Total hak komisi</td>
                    <td className="px-5 py-4 text-right text-base font-extrabold text-blue-700 dark:text-blue-300">{formatCurrency(displayedGrandTotal)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </OperationalTableCard>

          <div className="grid gap-4 lg:grid-cols-2">
            <div className="surfacePanel p-5">
              <div className="flex items-center gap-3">
                <span className="rounded-xl bg-violet-50 p-2.5 text-violet-700"><Calculator className="h-5 w-5" /></span>
                <div>
                  <h3 className="font-bold text-slate-900 dark:text-white">Audit CPR Adit</h3>
                  <p className="text-sm text-slate-500">Sama dengan CPR Deal dashboard advertiser.</p>
                </div>
              </div>
              <dl className="mt-5 grid grid-cols-2 gap-3 text-sm">
                <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-900"><dt className="text-slate-500">Spend dashboard</dt><dd className="mt-1 font-bold">{formatCurrency(visibleAditSpend)}</dd></div>
                <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-900"><dt className="text-slate-500">Deal teratribusi</dt><dd className="mt-1 font-bold">{visibleAditDealCount} order</dd></div>
                <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-900"><dt className="text-slate-500">CPR Deal</dt><dd className="mt-1 font-bold">{formatCurrency(visibleAditCprDeal)}</dd></div>
                <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-900"><dt className="text-slate-500">Tier akad</dt><dd className="mt-1 font-bold text-violet-700">{formatNumber(visibleAditRate)}%</dd></div>
              </dl>
            </div>
            <div className="surfacePanel p-5">
              <div className="flex items-center gap-3">
                <span className="rounded-xl bg-emerald-50 p-2.5 text-emerald-700"><CheckCircle2 className="h-5 w-5" /></span>
                <div>
                  <h3 className="font-bold text-slate-900 dark:text-white">Kontrol kelayakan</h3>
                  <p className="text-sm text-slate-500">Pengecekan sebelum periode dikunci.</p>
                </div>
              </div>
              <ul className="mt-5 space-y-3 text-sm">
                <li className="flex items-center justify-between"><span className="text-slate-600">Order selesai</span><strong>{visibleEligibleOrderCount}</strong></li>
                <li className="flex items-center justify-between"><span className="text-slate-600">Order belum selesai</span><strong>{visiblePendingOrderCount}</strong></li>
                <li className="flex items-center justify-between"><span className="text-slate-600">Order selesai tanpa advertiser</span><strong className={visibleUnattributedCount ? 'text-amber-700' : 'text-emerald-700'}>{visibleUnattributedCount}</strong></li>
                <li className="flex items-center justify-between"><span className="text-slate-600">Order batal</span><strong>{visibleCancelledCount}</strong></li>
              </ul>
            </div>
          </div>
        </TabsContent>

        <TabsContent value="details" className="space-y-4">
          <OperationalTableCard>
            <div className="border-b border-slate-200 px-5 py-4 dark:border-slate-800">
              <h2 className="font-bold text-slate-900 dark:text-white">Order selesai yang masuk komisi</h2>
              <p className="mt-1 text-sm text-slate-500">Dasar omset Avit dan Nida. Adit hanya mengambil baris dengan advertiser Adit.</p>
            </div>
            {serverPreview ? (
              <PreviewOrderRows orders={previewEligibleOrders} advertiserNames={userNameById} emptyLabel="Belum ada order selesai pada periode ini." />
            ) : (
              <OrderRows orders={calculation.eligibleOrders} resolveAdvertiserName={resolveAdvertiserName} emptyLabel="Belum ada order selesai pada periode ini." />
            )}
          </OperationalTableCard>
          <OperationalTableCard>
            <div className="border-b border-slate-200 px-5 py-4 dark:border-slate-800">
              <h2 className="font-bold text-slate-900 dark:text-white">Order menunggu penyelesaian</h2>
              <p className="mt-1 text-sm text-slate-500">Terlihat untuk kontrol, tetapi belum masuk nominal komisi.</p>
            </div>
            {serverPreview ? (
              <PreviewOrderRows orders={previewPendingOrders} advertiserNames={userNameById} emptyLabel="Tidak ada order tertunda pada periode ini." />
            ) : (
              <OrderRows orders={calculation.pendingOrders} resolveAdvertiserName={resolveAdvertiserName} emptyLabel="Tidak ada order tertunda pada periode ini." />
            )}
          </OperationalTableCard>
        </TabsContent>

        <TabsContent value="reconciliation" className="space-y-4">
          <div className="surfacePanel flex flex-col gap-4 p-4 sm:p-5 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex gap-3">
              <RefreshCw className="mt-0.5 h-5 w-5 shrink-0 text-blue-600" />
              <div>
                <h2 className="font-bold text-slate-900 dark:text-white">Rekonsiliasi periode sebelumnya</h2>
                <p className="mt-1 max-w-3xl text-sm leading-6 text-slate-500">
                  Sistem membandingkan total terbaru dengan nominal yang pernah dikunci. Hanya selisih yang disetujui Owner yang masuk ke periode ini.
                </p>
              </div>
            </div>
            <div className="grid grid-cols-3 gap-2 text-center text-xs sm:min-w-[340px]">
              <div className="rounded-xl bg-slate-50 px-3 py-2.5 dark:bg-slate-900"><strong className="block text-base text-slate-900 dark:text-white">{reconciliationGroups.length}</strong><span className="text-slate-500">Periode</span></div>
              <div className="rounded-xl bg-blue-50 px-3 py-2.5"><strong className="block text-base text-blue-700">{formatCurrency(reconciliationIncludedTotal)}</strong><span className="text-blue-600">Dimasukkan</span></div>
              <div className="rounded-xl bg-amber-50 px-3 py-2.5"><strong className="block text-base text-amber-700">{reconciliationPendingCount}</strong><span className="text-amber-600">Belum valid</span></div>
            </div>
          </div>

          {reconciliationGroups.length === 0 ? (
            <div className="surfacePanel p-10 text-center">
              <CheckCircle2 className="mx-auto h-9 w-9 text-emerald-500" />
              <p className="mt-3 font-semibold text-slate-800 dark:text-slate-100">Tidak ada selisih periode lama</p>
              <p className="mt-1 text-sm text-slate-500">Seluruh komisi periode sebelumnya sudah sesuai dengan nilai yang pernah dikunci.</p>
            </div>
          ) : reconciliationGroups.map((group) => {
            const isReadOnly = Boolean(run && (run.status === 'locked' || run.status === 'paid'));
            const rows = [
              {
                label: 'Omzet selesai',
                detail: `${group.locked.eligibleOrderCount} → ${group.updated.eligibleOrderCount} order`,
                locked: group.locked.eligibleRevenue,
                updated: group.updated.eligibleRevenue,
                delta: group.delta.eligibleRevenue,
              },
              { label: 'Komisi Avit', detail: '2% seluruh omzet selesai', locked: group.locked.avitCommission, updated: group.updated.avitCommission, delta: group.delta.avitCommission },
              { label: 'Komisi Nida', detail: '1% seluruh omzet selesai', locked: group.locked.nidaCommission, updated: group.updated.nidaCommission, delta: group.delta.nidaCommission },
              { label: 'Komisi Adit', detail: 'Omzet Adit × tier CPR Deal', locked: group.locked.aditCommission, updated: group.updated.aditCommission, delta: group.delta.aditCommission },
            ];
            return (
              <div key={group.key} className="surfacePanel overflow-hidden">
                <div className="flex flex-col gap-3 border-b border-slate-200 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-5 dark:border-slate-800">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-bold text-slate-900 dark:text-white">{formatDateKey(group.sourcePeriodStart)} – {formatDateKey(group.sourcePeriodEnd)}</h3>
                      <Badge variant="outline" className={runStatusTone(group.sourceStatus)}>{RUN_STATUS_LABEL[group.sourceStatus]}</Badge>
                    </div>
                    <p className="mt-1 text-xs text-slate-500">Rekap acuan {formatDateTime(group.lockedSnapshotAt)}</p>
                  </div>
                  <Badge variant="outline" className={cn(
                    'w-fit rounded-full px-3 py-1 text-xs',
                    group.decision === 'include' ? 'border-blue-200 bg-blue-50 text-blue-700' :
                      group.decision === 'defer' ? 'border-amber-200 bg-amber-50 text-amber-700' :
                        'border-slate-200 bg-slate-50 text-slate-600',
                  )}>
                    {group.decision === 'include' ? 'Masuk periode ini' : group.decision === 'defer' ? 'Ditunda' : 'Belum divalidasi'}
                  </Badge>
                </div>

                <div className="grid gap-3 p-4 sm:grid-cols-3 sm:p-5">
                  <div className="rounded-2xl bg-slate-50 p-4 dark:bg-slate-900">
                    <p className="text-xs font-medium text-slate-500">Total pernah dikunci</p>
                    <p className="mt-1 text-lg font-bold text-slate-900 dark:text-white">{formatCurrency(group.locked.totalCommission)}</p>
                  </div>
                  <div className="rounded-2xl bg-slate-50 p-4 dark:bg-slate-900">
                    <p className="text-xs font-medium text-slate-500">Total terbaru</p>
                    <p className="mt-1 text-lg font-bold text-slate-900 dark:text-white">{formatCurrency(group.updated.totalCommission)}</p>
                  </div>
                  <div className={cn('rounded-2xl p-4', group.delta.totalCommission >= 0 ? 'bg-blue-50' : 'bg-rose-50')}>
                    <p className={cn('text-xs font-medium', group.delta.totalCommission >= 0 ? 'text-blue-600' : 'text-rose-600')}>Selisih komisi</p>
                    <p className={cn('mt-1 text-lg font-extrabold', group.delta.totalCommission >= 0 ? 'text-blue-700' : 'text-rose-700')}>
                      {group.delta.totalCommission > 0 ? '+' : ''}{formatCurrency(group.delta.totalCommission)}
                    </p>
                  </div>
                </div>

                <div className="border-y border-slate-100 px-4 dark:border-slate-800 sm:px-5">
                  <div className="hidden grid-cols-4 gap-3 py-2 text-xs font-medium text-slate-400 sm:grid">
                    <span>Komponen</span><span className="text-right">Pernah dikunci</span><span className="text-right">Terbaru</span><span className="text-right">Selisih</span>
                  </div>
                  {rows.map((row) => (
                    <div key={row.label} className="border-t border-slate-100 py-3 text-sm first:border-0 dark:border-slate-800">
                      <div className="sm:hidden">
                        <p className="font-medium text-slate-700 dark:text-slate-200">{row.label}</p>
                        <p className="mt-0.5 text-xs text-slate-400">{row.detail}</p>
                        <div className="mt-2 grid grid-cols-3 gap-2">
                          <div><span className="block text-[11px] text-slate-400">Dikunci</span><span className="text-xs text-slate-600">{formatCurrency(row.locked)}</span></div>
                          <div><span className="block text-[11px] text-slate-400">Terbaru</span><span className="text-xs text-slate-700">{formatCurrency(row.updated)}</span></div>
                          <div className="text-right"><span className="block text-[11px] text-slate-400">Selisih</span><span className={cn('text-xs font-semibold', row.delta >= 0 ? 'text-blue-700' : 'text-rose-700')}>{row.delta > 0 ? '+' : ''}{formatCurrency(row.delta)}</span></div>
                        </div>
                      </div>
                      <div className="hidden grid-cols-4 items-center gap-3 sm:grid">
                        <div><span className="font-medium text-slate-700 dark:text-slate-200">{row.label}</span><span className="mt-0.5 block text-xs text-slate-400">{row.detail}</span></div>
                        <span className="text-right text-slate-500">{formatCurrency(row.locked)}</span>
                        <span className="text-right text-slate-700">{formatCurrency(row.updated)}</span>
                        <span className={cn('text-right font-semibold', row.delta >= 0 ? 'text-blue-700' : 'text-rose-700')}>{row.delta > 0 ? '+' : ''}{formatCurrency(row.delta)}</span>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="grid gap-3 bg-slate-50/60 p-4 text-sm sm:grid-cols-4 sm:p-5 dark:bg-slate-900/40">
                  <div><span className="block text-xs text-slate-500">Spend Adit</span><strong>{formatCurrency(group.locked.aditSpendDashboard)} → {formatCurrency(group.updated.aditSpendDashboard)}</strong></div>
                  <div><span className="block text-xs text-slate-500">Deal Adit</span><strong>{group.locked.aditDealCount} → {group.updated.aditDealCount}</strong></div>
                  <div><span className="block text-xs text-slate-500">CPR Deal</span><strong>{formatCurrency(group.locked.aditCprDeal)} → {formatCurrency(group.updated.aditCprDeal)}</strong></div>
                  <div><span className="block text-xs text-slate-500">Tier Adit</span><strong>{formatNumber(group.locked.aditRate)}% → {formatNumber(group.updated.aditRate)}%</strong></div>
                </div>

                <div className="space-y-3 p-4 sm:p-5">
                  {!group.canInclude && (
                    <div className="flex gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                      <span>Selisih negatif atau koreksi antar-penerima harus ditunda dan ditinjau manual; sistem tidak akan memotong pembayaran otomatis.</span>
                    </div>
                  )}
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                    <Button
                      type="button"
                      variant={group.decision === 'include' ? 'default' : 'outline'}
                      disabled={isReadOnly || !group.canInclude}
                      aria-pressed={group.decision === 'include'}
                      onClick={() => updateReconciliationDecision(group.sourcePeriodStart, 'include')}
                    >
                      <CheckCircle2 className="h-4 w-4" /> Masukkan ke periode ini
                    </Button>
                    <Button
                      type="button"
                      variant={group.decision === 'defer' ? 'default' : 'outline'}
                      disabled={isReadOnly}
                      aria-pressed={group.decision === 'defer'}
                      onClick={() => updateReconciliationDecision(group.sourcePeriodStart, 'defer')}
                    >
                      <Clock3 className="h-4 w-4" /> Tunda
                    </Button>
                  </div>
                  {group.decision === 'defer' && (
                    <Input
                      value={group.note}
                      disabled={isReadOnly}
                      placeholder="Alasan penundaan (wajib diisi)"
                      maxLength={240}
                      onChange={(event) => updateReconciliationDecision(group.sourcePeriodStart, 'defer', event.target.value)}
                    />
                  )}
                </div>
              </div>
            );
          })}

          {reconciliationGroups.length > 0 && (
            <div className={cn(
              'surfacePanel flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5',
              reconciliationInvalidCount === 0 ? 'border-emerald-200' : 'border-amber-200',
            )}>
              <div>
                <p className="font-semibold text-slate-900 dark:text-white">
                  {reconciliationInvalidCount === 0 ? 'Validasi rekonsiliasi lengkap' : `${reconciliationInvalidCount} periode perlu dilengkapi`}
                </p>
                <p className="mt-1 text-sm text-slate-500">
                  {reconciliationDeferredCount} ditunda · {formatCurrency(reconciliationIncludedTotal)} akan ditambahkan ke draft periode ini.
                </p>
              </div>
              <Button type="button" onClick={calculateSnapshot} disabled={isMutating || reconciliationInvalidCount > 0}>
                <Save className="h-4 w-4" /> Validasi & simpan draft
              </Button>
            </div>
          )}
        </TabsContent>

        <TabsContent value="payments" className="space-y-4">
          {unpaidPeriods.map(item => (
            <div key={item.id} className="surfacePanel flex flex-wrap items-center justify-between gap-2 p-4 text-sm">
              <span>Belum dibayar · {formatDateKey(item.period_start)} – {formatDateKey(item.period_end)} · <strong>{formatCurrency(Number(item.grand_total)-Number(item.paid_amount || 0))}</strong></span>
              <Button type="button" variant="outline" size="sm" disabled={isMutating} onClick={() => openHistoryRun(item)}>Buka pembayaran</Button>
            </div>
          ))}
          {isLedgerLoading || (run && run.period_start !== period.start) ?
            <div className="surfacePanel flex items-center gap-2 p-5 text-sm"><RefreshCw className="size-4 animate-spin"/>Memuat pembayaran…</div>
          : ledgerNotice ?
            <Button onClick={refreshPayments}>Coba lagi</Button>
          : <>
          {run && finalRun && (
            <CommissionPayments key={run.id} run={run} items={runItems} payments={payments} banks={banks} refresh={refreshPayments}/>
          )}
          <div className="surfacePanel p-5">
            <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
              <div>
                <h2 className="font-bold text-slate-900 dark:text-white">{finalRun ? 'Status periode' : 'Persetujuan sebelum pembayaran'}</h2>
                <p className="mt-1 text-sm text-slate-500">{
                  finalRun ? 'Hak sudah dikunci. Perubahan hak berikutnya masuk ke Rekonsiliasi periode selanjutnya.' :
                  'Periksa hak setiap penerima, ajukan review, lalu kunci periode untuk mencatat transfer.'
                }</p>
              </div>
              <div className="flex flex-wrap gap-2">
                {needsSnapshot && <Button type="button" onClick={calculateSnapshot} disabled={isMutating}>Perbarui draft</Button>}
                {!run && !needsSnapshot && <Button type="button" onClick={calculateSnapshot} disabled={isMutating}>Hitung snapshot</Button>}
                {run?.status === 'draft' && !needsSnapshot && <Button type="button" onClick={() => transitionRun('review')} disabled={isMutating}><FileCheck2 className="h-4 w-4" /> Ajukan review</Button>}
                {run?.status === 'review' && <Button type="button" variant="outline" onClick={() => transitionRun('reopen')} disabled={isMutating}>Buka kembali</Button>}
                {run?.status === 'review' && !needsSnapshot && <Button type="button" onClick={() => transitionRun('lock')} disabled={isMutating}><LockKeyhole className="h-4 w-4" /> Kunci periode</Button>}
              </div>
            </div>
            {run && (
              <dl className="mt-5 grid gap-3 text-sm md:grid-cols-2 xl:grid-cols-4">
                <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-900"><dt className="text-slate-500">Snapshot data</dt><dd className="mt-1 font-semibold">{formatDateTime(run.source_snapshot_at)}</dd></div>
                <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-900"><dt className="text-slate-500">Dihitung oleh</dt><dd className="mt-1 font-semibold">{run.calculated_by_name || '-'}</dd></div>
                <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-900"><dt className="text-slate-500">Dikunci</dt><dd className="mt-1 font-semibold">{run.locked_at ? `${run.locked_by_name} · ${formatDateTime(run.locked_at)}` : '-'}</dd></div>
                <div className="rounded-xl bg-slate-50 p-3 dark:bg-slate-900"><dt className="text-slate-500">Dibayar</dt><dd className="mt-1 font-semibold">{run.paid_at ? `${run.paid_by_name} · ${formatDateKey(run.paid_at.slice(0,10))}` : '-'}</dd></div>
              </dl>
            )}
          </div>

          {run && !finalRun && (
            <div className="surfacePanel p-5 text-sm">
              <h3 className="font-semibold">Hak sebelum dikunci</h3>
              {snapshotRecipients.map(row => <div key={row.key + ':' + row.user} className="flex flex-wrap justify-between gap-2 border-b py-3">
                <span>{row.name}</span><strong>{formatCurrency(row.due)}</strong>
              </div>)}
              <div className="mt-4 flex flex-wrap justify-between gap-2 font-bold"><span>Total hak komisi</span>{formatCurrency(displayedGrandTotal)}</div>
            </div>
          )}
          {runEvents.length > 0 && (
            <OperationalTableCard>
              <div className="border-b border-slate-200 px-5 py-4 dark:border-slate-800"><h2 className="font-bold">Aktivitas periode</h2></div>
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {runEvents.map((event) => (
                  <div key={event.id} className="flex flex-col gap-1 px-5 py-3 text-sm sm:flex-row sm:items-center sm:justify-between">
                    <span><strong>{event.actor_name || 'System'}</strong> · {({payment:'Pembayaran dicatat',paid:'Lunas',review:'Diajukan untuk review',lock:'Periode dikunci',reopen:'Kembali ke draft',calculated:'Draft dihitung'} as Record<string,string>)[event.event_type] || event.event_type}</span>
                    <span className="text-slate-500">{formatDateTime(event.created_at)}</span>
                  </div>
                ))}
              </div>
            </OperationalTableCard>
          )}
          </>}
        </TabsContent>
        <TabsContent value="history" className="space-y-4">
          {run && finalRun && !isLedgerLoading && <PaymentHistory key={run.id} run={run} payments={payments}/>}
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="surfacePanel p-4 sm:p-5">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Periode tersimpan</p>
              <p className="mt-2 text-2xl font-extrabold text-slate-950 dark:text-white">{historyRuns.length}</p>
              <p className="mt-1 text-sm text-slate-500">Snapshot dalam ledger</p>
            </div>
            <div className="surfacePanel p-4 sm:p-5">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Perlu ditindaklanjuti</p>
              <p className="mt-2 text-2xl font-extrabold text-amber-700">{historyOpenCount + historyLockedCount}</p>
              <p className="mt-1 text-sm text-slate-500">{historyOpenCount} draft/review · {historyLockedCount} terkunci</p>
            </div>
            <div className="surfacePanel p-4 sm:p-5">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Komisi telah dibayar</p>
              <p className="mt-2 text-2xl font-extrabold text-emerald-700">{formatCurrency(historyPaidTotal)}</p>
              <p className="mt-1 text-sm text-slate-500">Termasuk pembayaran sebagian pada periode yang ditampilkan</p>
            </div>
          </div>

          <OperationalTableCard>
            <div className="flex flex-col gap-3 border-b border-slate-200 px-5 py-4 sm:flex-row sm:items-center sm:justify-between dark:border-slate-800">
              <div>
                <h2 className="font-bold text-slate-900 dark:text-white">Riwayat rekap komisi</h2>
                <p className="mt-1 text-sm text-slate-500">Buka kembali snapshot periode untuk audit, proses persetujuan, atau export.</p>
              </div>
              <Button type="button" variant="outline" onClick={loadHistory} disabled={isHistoryLoading}>
                <RefreshCw className={cn('h-4 w-4', isHistoryLoading && 'animate-spin')} /> Perbarui riwayat
              </Button>
            </div>

            {historyError ? (
              <div className="flex flex-col items-start gap-3 p-5 text-sm text-rose-800 sm:flex-row sm:items-center sm:justify-between">
                <span>{historyError}</span>
                <Button type="button" variant="outline" onClick={loadHistory}>Coba lagi</Button>
              </div>
            ) : isHistoryLoading && historyRuns.length === 0 ? (
              <div className="flex items-center justify-center gap-2 p-10 text-sm font-medium text-slate-500">
                <RefreshCw className="h-4 w-4 animate-spin" /> Memuat riwayat periode...
              </div>
            ) : historyRuns.length === 0 ? (
              <div className="p-10 text-center">
                <History className="mx-auto h-8 w-8 text-slate-300" />
                <p className="mt-3 font-semibold text-slate-700">Belum ada snapshot tersimpan</p>
                <p className="mt-1 text-sm text-slate-500">Gunakan Hitung & simpan pada periode yang ingin direkap.</p>
              </div>
            ) : (
              <>
                <div className="grid gap-3 p-4 md:hidden">
                  {historyRuns.map((historyRun) => (
                    <div key={historyRun.id} className={cn(
                      'rounded-2xl border bg-white p-4 dark:bg-slate-900',
                      period.start === historyRun.period_start ? 'border-blue-300 ring-2 ring-blue-100' : 'border-slate-200 dark:border-slate-800',
                    )}>
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <p className="font-bold text-slate-950 dark:text-white">{formatDateKey(historyRun.period_start)} – {formatDateKey(historyRun.period_end)}</p>
                          <p className="mt-1 text-xs text-slate-500">Diperbarui {formatDateTime(historyRun.updated_at || historyRun.source_snapshot_at)}</p>
                        </div>
                        <Badge variant="outline" className={runStatusTone(historyRun.status)}>{historyRun.status === 'locked' && Number(historyRun.paid_amount) > 0 ? 'Dibayar sebagian' : RUN_STATUS_LABEL[historyRun.status]}</Badge>
                      </div>
                      <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
                        <div><dt className="text-xs text-slate-500">Omset selesai</dt><dd className="mt-1 font-semibold">{formatCurrency(Number(historyRun.metrics?.eligibleRevenue || 0))}</dd></div>
                        <div className="text-right"><dt className="text-xs text-slate-500">Total komisi</dt><dd className="mt-1 font-bold text-blue-700">{formatCurrency(Number(historyRun.grand_total || 0))}</dd></div>
                      </dl>
                      {paymentProgress(historyRun)}
                      <Button type="button" variant="outline" className="mt-4 w-full" disabled={isMutating} onClick={() => openHistoryRun(historyRun)}>Buka rekap</Button>
                    </div>
                  ))}
                </div>

                <div className="hidden overflow-x-auto md:block">
                  <table className="w-full min-w-[980px] text-sm">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50/80 text-left text-xs font-semibold uppercase tracking-wide text-slate-500 dark:border-slate-800 dark:bg-slate-900/70">
                        <th className="px-5 py-3">Periode lead</th>
                        <th className="px-5 py-3">Status</th>
                        <th className="px-5 py-3 text-right">Omset selesai</th>
                        <th className="px-5 py-3 text-right">CPR Adit</th>
                        <th className="px-5 py-3 text-right">Total komisi</th>
                        <th className="px-5 py-3">Diperbarui</th>
                        <th className="px-5 py-3 text-right">Aksi</th>
                      </tr>
                    </thead>
                    <tbody>
                      {historyRuns.map((historyRun) => (
                        <tr key={historyRun.id} className={cn(
                          'border-b border-slate-100 last:border-0 dark:border-slate-800',
                          period.start === historyRun.period_start && 'bg-blue-50/60 dark:bg-blue-950/20',
                        )}>
                          <td className="px-5 py-4">
                            <p className="font-semibold text-slate-950 dark:text-white">{formatDateKey(historyRun.period_start)} – {formatDateKey(historyRun.period_end)}</p>
                            <p className="mt-1 text-xs text-slate-500">{Number(historyRun.metrics?.eligibleOrderCount || 0)} order selesai</p>
                          </td>
                          <td className="px-5 py-4"><Badge variant="outline" className={runStatusTone(historyRun.status)}>{historyRun.status === 'locked' && Number(historyRun.paid_amount) > 0 ? 'Dibayar sebagian' : RUN_STATUS_LABEL[historyRun.status]}</Badge></td>
                          <td className="px-5 py-4 text-right font-medium">{formatCurrency(Number(historyRun.metrics?.eligibleRevenue || 0))}</td>
                          <td className="px-5 py-4 text-right">{formatCurrency(Number(historyRun.metrics?.aditCprDeal || 0))}</td>
                          <td className="px-5 py-4 text-right font-bold text-blue-700 dark:text-blue-300">{formatCurrency(Number(historyRun.grand_total || 0))}{paymentProgress(historyRun)}</td>
                          <td className="px-5 py-4 text-slate-600 dark:text-slate-300">
                            <p>{formatDateTime(historyRun.updated_at || historyRun.source_snapshot_at)}</p>
                            <p className="mt-1 text-xs text-slate-500">{historyRun.calculated_by_name || 'System'}</p>
                          </td>
                          <td className="px-5 py-4 text-right"><Button type="button" variant="outline" disabled={isMutating} onClick={() => openHistoryRun(historyRun)}>Buka rekap</Button></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </OperationalTableCard>
        </TabsContent>

        <TabsContent value="settings" className="space-y-4">
          <div className="grid gap-4 xl:grid-cols-[1.35fr_1fr]">
            <div className="surfacePanel p-5">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h2 className="font-bold text-slate-900 dark:text-white">Penerima & akad</h2>
                  <p className="mt-1 text-sm text-slate-500">Akad disimpan terpusat dan hanya dapat diubah Owner.</p>
                </div>
                <Button type="button" onClick={saveAgreement} disabled={isMutating || run?.status === 'locked' || run?.status === 'paid'}><Save className="h-4 w-4" /> Simpan akad</Button>
              </div>
              <div className="mt-6 grid gap-5 md:grid-cols-2">
                <label className="space-y-2 md:col-span-2">
                  <span className="block text-sm font-semibold text-slate-700 dark:text-slate-200">Berlaku mulai</span>
                  <Input type="date" value={effectiveFrom} onChange={(event) => setEffectiveFrom(event.target.value)} className="h-11 max-w-xs" />
                </label>
                <SettingsSelect label="Penerima komisi 2%" value={settings.avitUserId} users={activeUsers} onChange={(value) => setSettings((current) => ({ ...current, avitUserId: value }))} placeholder="Pilih akun Avit" />
                <label className="space-y-2">
                  <span className="block text-sm font-semibold text-slate-700 dark:text-slate-200">Rate Avit (%)</span>
                  <Input type="number" min="0" step="0.1" value={settings.avitRate} onChange={(event) => setSettings((current) => ({ ...current, avitRate: Number(event.target.value) || 0 }))} className="h-11" />
                </label>
                <SettingsSelect label="Penerima komisi 1%" value={settings.nidaUserId} users={activeUsers} onChange={(value) => setSettings((current) => ({ ...current, nidaUserId: value }))} placeholder="Pilih akun Nida" />
                <label className="space-y-2">
                  <span className="block text-sm font-semibold text-slate-700 dark:text-slate-200">Rate Nida (%)</span>
                  <Input type="number" min="0" step="0.1" value={settings.nidaRate} onChange={(event) => setSettings((current) => ({ ...current, nidaRate: Number(event.target.value) || 0 }))} className="h-11" />
                </label>
                <div className="md:col-span-2">
                  <SettingsSelect label="Advertiser akad CPR" value={settings.aditAdvertiserId} users={advertisers} onChange={(value) => setSettings((current) => ({ ...current, aditAdvertiserId: value }))} placeholder="Pilih advertiser Adit Pramuji" />
                </div>
              </div>
            </div>

            <div className="surfacePanel p-5">
              <h2 className="font-bold text-slate-900 dark:text-white">Tier CPR Adit Pramuji</h2>
              <p className="mt-1 text-sm text-slate-500">Rate dikunci dari CPR Deal (spend tanpa PPN/fee ÷ seluruh deal Adit).</p>
              <div className="mt-5 space-y-2">
                {DEFAULT_COMMISSION_TIERS.map((tier) => (
                  <div key={tier.label} className={cn(
                    'flex items-center justify-between rounded-xl border px-4 py-3 text-sm',
                    visibleAditRate === tier.rate && visibleAditDealCount > 0
                      ? 'border-blue-300 bg-blue-50 text-blue-900'
                      : 'border-slate-200 bg-white text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200',
                  )}>
                    <span>{tier.label}</span>
                    <strong>{tier.rate}%</strong>
                  </div>
                ))}
              </div>
            </div>
          </div>

        </TabsContent>
      </Tabs>
    </OperationalPageShell>
  );
}
