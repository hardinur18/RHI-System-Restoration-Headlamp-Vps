import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  CircleDollarSign,
  Clock3,
  History,
  Pencil,
  Plus,
  Radio,
  Settings2,
  WalletCards,
} from 'lucide-react';
import { format } from 'date-fns';
import { id as idLocale } from 'date-fns/locale';
import { toast } from 'sonner';

import { usePermissions } from '@/app/hooks/usePermissions';
import { Badge } from '@/app/components/ui/badge';
import { Button } from '@/app/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/app/components/ui/dialog';
import { Input } from '@/app/components/ui/input';
import { Label } from '@/app/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/app/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/app/components/ui/table';
import { DataTable, createDataTableColumns } from '@/app/components/ui/data-table';
import {
  OperationalEmptyState,
  OperationalKpiCard,
  OperationalKpiGrid,
  OperationalPageHeader,
  OperationalPageShell,
  OperationalTableCard,
} from '@/app/components/ui/operational-page';
import {
  createMetaBalanceTopup,
  fetchMetaBillingDashboard,
  fetchMetaBillingHistory,
  saveMetaBillingConfig,
  syncMetaBillingDashboard,
  type MetaBalanceSource,
  type MetaBillingAccount,
  type MetaBillingDashboard,
  type MetaBillingHealth,
  type MetaBillingHistory,
  type MetaBillingModel,
} from '@/app/services/metaBillingService';

const formatCurrency = (value: number | null | undefined, currency = 'IDR') =>
  value == null
    ? '-'
    : new Intl.NumberFormat('id-ID', {
        style: 'currency',
        currency,
        maximumFractionDigits: 0,
      }).format(value);

const formatDays = (value: number | null | undefined) =>
  value == null ? 'Belum dapat dihitung' : `${Math.max(value, 0).toFixed(value < 10 ? 1 : 0)} hari`;

const formatDateKey = (value: string | null | undefined) => {
  if (!value) return 'Belum dapat dihitung';
  const [year, month, day] = value.split('-').map(Number);
  return format(new Date(year, month - 1, day), 'dd MMM yyyy', { locale: idLocale });
};

const getAccountMetricLabels = (account: MetaBillingAccount) => {
  if (account.billingModel === 'spend_cap') {
    return {
      model: 'Whitelist · Spending limit',
      currentLabel: 'Sudah terpakai',
      currentValue: account.apiAmountSpent,
      limitLabel: 'Batas pengeluaran',
      limitValue: account.apiSpendCap,
      remainingLabel: 'Sisa limit',
    };
  }
  if (account.billingModel === 'prepaid_third_party') {
    return {
      model: 'Top-up pihak ketiga',
      currentLabel: 'Spend sejak pelacakan',
      currentValue: account.spendSinceTracking,
      limitLabel: 'Saldo awal + top-up',
      limitValue: (account.config?.openingBalance || 0) + account.topupTotal,
      remainingLabel: 'Sisa saldo',
    };
  }
  return {
    model: 'Threshold · Tagihan otomatis',
    currentLabel: 'Tagihan berjalan',
    currentValue: account.apiBalance,
    limitLabel: 'Threshold pembayaran',
    limitValue: account.config?.billingThreshold ?? null,
    remainingLabel: 'Sisa ke threshold',
  };
};

const healthMeta: Record<MetaBillingHealth, { label: string; className: string }> = {
  safe: {
    label: 'Normal',
    className: 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300',
  },
  warning: {
    label: 'Segera top-up',
    className: 'border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300',
  },
  critical: {
    label: 'Kritis',
    className: 'border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300',
  },
  unknown: {
    label: 'Belum terbaca',
    className: 'border-slate-200 bg-slate-50 text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300',
  },
  unconfigured: {
    label: 'Belum diatur',
    className: 'border-blue-200 bg-blue-50 text-blue-700 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-300',
  },
};

const billingAccountStatusMeta: Partial<Record<number, { label: string; className: string }>> = {
  3: {
    label: 'Tagihan belum diselesaikan',
    className: 'border-rose-200 bg-rose-50 text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300',
  },
  8: {
    label: 'Menunggu penyelesaian',
    className: 'border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300',
  },
  9: {
    label: 'Masa tenggang pembayaran',
    className: 'border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-300',
  },
};

type ConfigForm = {
  billingModel: MetaBillingModel;
  balanceSource: MetaBalanceSource;
  billingThreshold: string;
  billingDay: string;
  openingBalance: string;
  trackingStartedAt: string;
  minimumBalance: string;
  warningDays: string;
  criticalDays: string;
  notes: string;
};

const todayKey = () => {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
};

const buildConfigForm = (account: MetaBillingAccount): ConfigForm => ({
  billingModel: account.config?.billingModel || account.billingModel,
  balanceSource: account.config?.balanceSource || 'ledger',
  billingThreshold: String(account.config?.billingThreshold || ''),
  billingDay: String(account.config?.billingDay || ''),
  openingBalance: String(account.config?.openingBalance || ''),
  trackingStartedAt: account.config?.trackingStartedAt || todayKey(),
  minimumBalance: String(account.config?.minimumBalance || ''),
  warningDays: String(account.config?.warningDays ?? 3),
  criticalDays: String(account.config?.criticalDays ?? 1),
  notes: account.config?.notes || '',
});

export function MetaBillingMonitoringPage() {
  const { hasPermission } = usePermissions();
  const canManage = hasPermission('ads.billing.manage');
  const [dashboard, setDashboard] = React.useState<MetaBillingDashboard | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [syncing, setSyncing] = React.useState(false);
  const [selectedAccount, setSelectedAccount] = React.useState<MetaBillingAccount | null>(null);
  const [configOpen, setConfigOpen] = React.useState(false);
  const [topupOpen, setTopupOpen] = React.useState(false);
  const [historyOpen, setHistoryOpen] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [history, setHistory] = React.useState<MetaBillingHistory | null>(null);
  const [historyLoading, setHistoryLoading] = React.useState(false);
  const [selectedBusinessManager, setSelectedBusinessManager] = React.useState('all');
  const [configForm, setConfigForm] = React.useState<ConfigForm | null>(null);
  const [topupForm, setTopupForm] = React.useState({
    topupDate: todayKey(),
    amount: '',
    provider: '',
    reference: '',
    notes: '',
  });
  const refreshInFlightRef = React.useRef(false);

  const load = React.useCallback(async ({
    fresh = false,
    initial = false,
    notifyOnError = false,
  }: {
    fresh?: boolean;
    initial?: boolean;
    notifyOnError?: boolean;
  } = {}) => {
    if (refreshInFlightRef.current) return;
    refreshInFlightRef.current = true;
    if (initial) setLoading(true);
    try {
      setDashboard(await fetchMetaBillingDashboard({ fresh }));
    } catch (error) {
      if (notifyOnError || initial) {
        toast.error(error instanceof Error ? error.message : 'Gagal memuat saldo Meta.');
      }
    } finally {
      refreshInFlightRef.current = false;
      if (initial) setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void load({ fresh: true, initial: true });

    const refreshVisiblePage = () => {
      if (document.visibilityState === 'visible') void load();
    };
    const refreshFocusedPage = () => {
      if (document.visibilityState === 'visible') void load({ fresh: true });
    };
    const interval = window.setInterval(refreshVisiblePage, 60_000);
    document.addEventListener('visibilitychange', refreshFocusedPage);
    window.addEventListener('focus', refreshFocusedPage);
    window.addEventListener('online', refreshFocusedPage);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', refreshFocusedPage);
      window.removeEventListener('focus', refreshFocusedPage);
      window.removeEventListener('online', refreshFocusedPage);
    };
  }, [load]);

  const handleSync = async () => {
    setSyncing(true);
    try {
      const result = await syncMetaBillingDashboard();
      setDashboard(result);
      toast.success(`Saldo Meta diperbarui. ${result.snapshotCount || 0} snapshot tersimpan.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Sinkron saldo Meta gagal.');
    } finally {
      setSyncing(false);
    }
  };

  const openConfig = (account: MetaBillingAccount) => {
    setSelectedAccount(account);
    setConfigForm(buildConfigForm(account));
    setConfigOpen(true);
  };

  const openTopup = (account: MetaBillingAccount) => {
    setSelectedAccount(account);
    setTopupForm({ topupDate: todayKey(), amount: '', provider: '', reference: '', notes: '' });
    setTopupOpen(true);
  };

  const openHistory = async (account: MetaBillingAccount) => {
    setSelectedAccount(account);
    setHistoryOpen(true);
    setHistoryLoading(true);
    setHistory(null);
    try {
      setHistory(await fetchMetaBillingHistory(account.accountId));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Gagal membaca riwayat saldo.');
    } finally {
      setHistoryLoading(false);
    }
  };

  const handleSaveConfig = async () => {
    if (!selectedAccount || !configForm) return;
    const threshold = Number(configForm.billingThreshold || 0);
    if (configForm.billingModel === 'threshold' && threshold <= 0) {
      toast.error('Nominal threshold wajib diisi agar sisa tagihan dapat dihitung.');
      return;
    }
    setSaving(true);
    try {
      await saveMetaBillingConfig(selectedAccount.accountId, {
        adAccountName: selectedAccount.accountName,
        businessManagerId: selectedAccount.businessManagerId,
        businessManagerName: selectedAccount.businessManagerName,
        billingModel: configForm.billingModel,
        balanceSource:
          configForm.billingModel === 'threshold' ? 'meta_api' : configForm.balanceSource,
        billingThreshold: threshold,
        billingDay: configForm.billingDay ? Number(configForm.billingDay) : null,
        openingBalance: Number(configForm.openingBalance || 0),
        trackingStartedAt: configForm.trackingStartedAt,
        minimumBalance: Number(configForm.minimumBalance || 0),
        warningDays: Number(configForm.warningDays || 3),
        criticalDays: Number(configForm.criticalDays || 1),
        enabled: true,
        notes: configForm.notes,
      });
      setConfigOpen(false);
      await handleSync();
      toast.success('Konfigurasi billing tersimpan.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Konfigurasi gagal disimpan.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveTopup = async () => {
    if (!selectedAccount) return;
    const amount = Number(topupForm.amount || 0);
    if (amount <= 0) {
      toast.error('Nominal top-up harus lebih dari nol.');
      return;
    }
    setSaving(true);
    try {
      await createMetaBalanceTopup({
        adAccountId: selectedAccount.accountId,
        topupDate: topupForm.topupDate,
        amount,
        provider: topupForm.provider,
        reference: topupForm.reference,
        notes: topupForm.notes,
      });
      setTopupOpen(false);
      await handleSync();
      toast.success('Top-up tercatat dan estimasi saldo diperbarui.');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Top-up gagal dicatat.');
    } finally {
      setSaving(false);
    }
  };

  const summary = dashboard?.summary;
  const activeAccounts = React.useMemo(() => {
    const priority: Record<MetaBillingHealth, number> = {
      critical: 0,
      warning: 1,
      safe: 2,
      unknown: 3,
      unconfigured: 4,
    };
    return [...(dashboard?.accounts || [])].sort(
      (left, right) =>
        priority[left.healthStatus] - priority[right.healthStatus] ||
        left.accountName.localeCompare(right.accountName, 'id'),
    );
  }, [dashboard?.accounts]);
  const calculatedAccountCount = activeAccounts.filter((account) => account.projectionReady).length;
  const businessManagerGroups = React.useMemo(() => {
    const groups = new Map<string, { id: string; name: string; accountCount: number }>();
    for (const account of activeAccounts) {
      const id = account.businessManagerId || `name:${account.businessManagerName || 'Tanpa BM'}`;
      const current = groups.get(id);
      groups.set(id, {
        id,
        name: account.businessManagerName || 'Tanpa BM',
        accountCount: (current?.accountCount || 0) + 1,
      });
    }
    return Array.from(groups.values()).sort((left, right) => left.name.localeCompare(right.name, 'id'));
  }, [activeAccounts]);
  const visibleAccounts = React.useMemo(
    () => selectedBusinessManager === 'all'
      ? activeAccounts
      : activeAccounts.filter(
          (account) =>
            (account.businessManagerId || `name:${account.businessManagerName || 'Tanpa BM'}`) === selectedBusinessManager,
        ),
    [activeAccounts, selectedBusinessManager],
  );

  React.useEffect(() => {
    if (
      selectedBusinessManager !== 'all' &&
      !businessManagerGroups.some((group) => group.id === selectedBusinessManager)
    ) {
      setSelectedBusinessManager('all');
    }
  }, [businessManagerGroups, selectedBusinessManager]);

  const totalRunningBill = activeAccounts
    .filter((account) => account.billingModel === 'threshold')
    .reduce((total, account) => total + (account.apiBalance || 0), 0);
  const totalDailySpend = activeAccounts.reduce((total, account) => total + (account.averageDailySpend || 0), 0);
  const accountNeedsAction = (summary?.warning || 0) + (summary?.critical || 0);
  const lastUpdatedLabel = dashboard?.generatedAt
    ? format(new Date(dashboard.generatedAt), 'dd MMM yyyy, HH:mm', { locale: idLocale })
    : '-';

  return (
    <OperationalPageShell className="metaBillingPage space-y-4">
      <OperationalPageHeader
        eyebrow="AKUISISI & IKLAN"
        icon={WalletCards}
        title="Saldo & Billing Meta"
        subtitle="Khusus Owner & Finance: sisa limit akun whitelist serta tagihan berjalan dan jadwal bayar akun threshold."
        onRefresh={handleSync}
        isRefreshing={syncing || loading}
        refreshLabel="Perbarui saldo"
        refreshPlacement="actions"
      />

      {dashboard?.providerError ? (
        <div className="surfacePanel border-amber-200 bg-amber-50/80 p-4 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
            <div>
              <p className="font-semibold">Koneksi live Meta sedang tidak tersedia</p>
              <p className="mt-1 leading-6 text-amber-800/80 dark:text-amber-300/80">
                Ledger top-up dan riwayat tetap dapat dibuka. Tagihan, spend, dan estimasi hari tidak diperbarui sampai koneksi Meta pulih.
              </p>
            </div>
          </div>
        </div>
      ) : null}

      {(summary?.unconfigured || 0) > 0 ? (
        <div className="metaBillingSetupNotice">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-3">
              <span className="metaBillingSetupIcon">
                <Settings2 className="h-4 w-4" />
              </span>
              <div>
                <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">Konfigurasi belum lengkap</p>
                <p className="mt-0.5 text-sm leading-5 text-slate-600 dark:text-slate-300">
                  Lengkapi threshold dan tanggal billing untuk {summary?.unconfigured} akun. Akun whitelist dihitung otomatis dari Meta.
                </p>
              </div>
            </div>
            <Badge variant="outline" className="metaBillingSetupBadge">
              {calculatedAccountCount}/{activeAccounts.length} siap diproyeksikan
            </Badge>
          </div>
        </div>
      ) : null}

      <OperationalKpiGrid className="metaBillingKpiGrid">
        <OperationalKpiCard
          icon={WalletCards}
          label="Total sisa limit/threshold"
          value={calculatedAccountCount ? formatCurrency(summary?.totalRemaining || 0) : 'Belum tersedia'}
          description={`${calculatedAccountCount} dari ${activeAccounts.length} akun memiliki dasar proyeksi`}
          tone="blue"
          className="metaBillingKpiCard"
        />
        <OperationalKpiCard
          icon={CircleDollarSign}
          label="Total tagihan berjalan"
          value={formatCurrency(totalRunningBill)}
          description="Saldo terbaru Rahmansha 9 dan 10 dari Meta"
          tone="amber"
          className="metaBillingKpiCard"
        />
        <OperationalKpiCard
          icon={Clock3}
          label="Rata-rata spend per hari"
          value={formatCurrency(totalDailySpend)}
          description="Rata-rata dari pengeluaran 7 hari terakhir"
          tone="violet"
          className="metaBillingKpiCard"
        />
        <OperationalKpiCard
          icon={accountNeedsAction ? AlertTriangle : CheckCircle2}
          label="Perlu tindakan"
          value={String(accountNeedsAction)}
          description={accountNeedsAction ? 'Akun mendekati batas bayar atau top-up' : 'Belum ada akun yang melewati batas peringatan'}
          tone={accountNeedsAction ? 'rose' : 'emerald'}
          className="metaBillingKpiCard"
        />
      </OperationalKpiGrid>

      <OperationalTableCard className="metaBillingAccountsCard">
        <div className="flex flex-col gap-3 border-b border-slate-100 px-5 py-4 dark:border-slate-800 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-base font-semibold text-slate-950 dark:text-white">Akun Meta dipantau</h2>
              <Badge variant="outline" className="metaBillingCountBadge">
                {visibleAccounts.length === activeAccounts.length
                  ? `${activeAccounts.length} akun`
                  : `${visibleAccounts.length} dari ${activeAccounts.length} akun`}
              </Badge>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
              <span>Data Meta terakhir diperbarui {lastUpdatedLabel} WIB</span>
              <span className="inline-flex items-center gap-1.5 font-medium text-emerald-700 dark:text-emerald-300">
                <Radio className="h-3 w-3" /> Otomatis 60 detik
              </span>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {summary?.unconfigured ? (
              <Badge variant="outline" className={healthMeta.unconfigured.className}>
                {summary.unconfigured} perlu konfigurasi
              </Badge>
            ) : null}
            <Select value={selectedBusinessManager} onValueChange={setSelectedBusinessManager}>
              <SelectTrigger className="h-9 min-w-[240px] bg-white text-sm dark:bg-slate-950" aria-label="Filter Business Manager">
                <SelectValue placeholder="Semua Business Manager" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Semua Business Manager ({activeAccounts.length})</SelectItem>
                {businessManagerGroups.map((group) => (
                  <SelectItem key={group.id} value={group.id}>
                    {group.name} ({group.accountCount})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className="grid gap-3 p-4 md:hidden">
          {loading ? (
            <div className="py-12 text-center text-sm text-slate-500">Memuat billing Meta…</div>
          ) : !visibleAccounts.length ? (
            <OperationalEmptyState title="Belum ada akun dipantau" description="Tidak ada akun Meta yang terhubung ke monitoring billing RHI." />
          ) : visibleAccounts.map((account) => {
            const health = healthMeta[account.healthStatus];
            const accountStatus = account.accountStatus == null ? null : billingAccountStatusMeta[account.accountStatus];
            const metrics = getAccountMetricLabels(account);
            return (
              <div key={account.accountId} className="metaBillingMobileCard">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-slate-950 dark:text-white">{account.accountName}</p>
                    <p className="mt-0.5 truncate text-xs text-slate-500">BM · {account.businessManagerName}</p>
                    <p className="mt-1 text-xs font-medium text-slate-600 dark:text-slate-300">{metrics.model}</p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1.5">
                    <Badge variant="outline" className={health.className}>{health.label}</Badge>
                    {accountStatus ? <Badge variant="outline" className={accountStatus.className}>{accountStatus.label}</Badge> : null}
                  </div>
                </div>
                <div className="mt-4 grid grid-cols-2 gap-3 text-sm">
                  <div>
                    <p className="text-xs text-slate-500">{metrics.currentLabel}</p>
                    <p className="mt-1 font-semibold text-slate-900 dark:text-slate-100">{formatCurrency(metrics.currentValue, account.currency)}</p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">{metrics.remainingLabel}</p>
                    <p className="mt-1 font-semibold text-slate-900 dark:text-slate-100">
                      {account.projectionReady ? formatCurrency(account.remainingAmount, account.currency) : 'Belum tersedia'}
                    </p>
                    {!account.projectionReady ? <p className="mt-0.5 text-xs text-slate-500">Threshold tidak tersedia dari API</p> : null}
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">{metrics.limitLabel}</p>
                    <p className="mt-1 font-medium text-slate-700 dark:text-slate-200">
                      {formatCurrency(metrics.limitValue, account.currency)}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-slate-500">{account.billingModel === 'threshold' ? 'Perkiraan payment' : 'Estimasi tersisa'}</p>
                    <p className="mt-1 font-medium text-slate-700 dark:text-slate-200">
                      {account.billingModel === 'threshold' && !account.projectionReady
                        ? 'Jadwal belum tersedia'
                        : account.billingModel === 'threshold'
                          ? formatDateKey(account.projectedPaymentDate)
                          : formatDays(account.estimatedDays)}
                    </p>
                  </div>
                </div>
                {canManage ? (
                  <div className="mt-4 flex flex-wrap justify-end gap-2 border-t border-slate-100 pt-3 dark:border-slate-800">
                    {account.monitoringReady ? <Button variant="outline" size="sm" onClick={() => void openHistory(account)}><History className="h-4 w-4" /> Riwayat</Button> : null}
                    {account.config?.billingModel === 'prepaid_third_party' ? <Button variant="outline" size="sm" onClick={() => openTopup(account)}><Plus className="h-4 w-4" /> Top-up</Button> : null}
                    {account.billingModel !== 'spend_cap' ? (
                      <Button variant="outline" size="sm" onClick={() => openConfig(account)}>
                        {account.config ? <Pencil className="h-4 w-4" /> : <Settings2 className="h-4 w-4" />}
                        {account.config ? 'Atur proyeksi' : 'Tambah proyeksi'}
                      </Button>
                    ) : null}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>

        <DataTable
          className="hidden md:block"
          aria-label="Daftar saldo dan billing akun Meta aktif"
          columns={createDataTableColumns([
            { preset: 'name', minWidth: 260, width: 280 },
            { preset: 'money', minWidth: 170, width: 180 },
            { preset: 'money', minWidth: 170, width: 180 },
            { preset: 'money', minWidth: 170, width: 180 },
            { preset: 'text', minWidth: 210, width: 220 },
            { preset: 'action', minWidth: 220, width: 230 },
          ])}
          minWidth={1240}
          rowMinHeight={104}
        >
          <Table>
            <TableHeader>
              <TableRow className="bg-slate-50/80 dark:bg-slate-950/40">
                <TableHead>Akun & metode</TableHead>
                <TableHead className="text-right">Terpakai / tagihan</TableHead>
                <TableHead className="text-right">Limit / threshold</TableHead>
                <TableHead className="text-right">Sisa</TableHead>
                <TableHead>Spend & estimasi</TableHead>
                <TableHead className="text-right">Status & aksi</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableRow><TableCell colSpan={6} className="h-32 text-center text-slate-500">Memuat billing Meta…</TableCell></TableRow>
              ) : !visibleAccounts.length ? (
                <TableRow><TableCell colSpan={6}><OperationalEmptyState title="Belum ada akun dipantau" description="Tidak ada akun Meta yang terhubung ke monitoring billing RHI." /></TableCell></TableRow>
              ) : visibleAccounts.map((account) => {
                const health = healthMeta[account.healthStatus];
                const accountStatus = account.accountStatus == null ? null : billingAccountStatusMeta[account.accountStatus];
                const metrics = getAccountMetricLabels(account);
                return (
                  <TableRow key={account.accountId} className="hover:bg-slate-50/70 dark:hover:bg-slate-950/40">
                    <TableCell className="py-4">
                      <div className="font-semibold text-slate-950 dark:text-white">{account.accountName}</div>
                      <div className="mt-1 text-xs text-slate-500">BM · {account.businessManagerName}</div>
                      <div className="mt-2 text-xs font-medium text-slate-600 dark:text-slate-300">{metrics.model}</div>
                      {accountStatus ? <Badge variant="outline" className={`mt-2 ${accountStatus.className}`}>{accountStatus.label}</Badge> : null}
                      <div className="mt-0.5 font-mono text-[11px] text-slate-400">ID {account.accountId}</div>
                      {account.liveError ? <div className="mt-1 text-xs text-rose-600">{account.liveError}</div> : null}
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="font-semibold text-slate-950 dark:text-white">
                        {formatCurrency(metrics.currentValue, account.currency)}
                      </div>
                      <div className="mt-1 text-xs text-slate-500">{metrics.currentLabel}</div>
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="font-medium text-slate-800 dark:text-slate-200">
                        {formatCurrency(metrics.limitValue, account.currency)}
                      </div>
                      <div className="mt-1 text-xs text-slate-500">
                        {metrics.limitLabel}
                      </div>
                    </TableCell>
                    <TableCell className="metaBillingRemainingCell text-right">
                      <div className="metaBillingMetricValue font-semibold text-slate-950 dark:text-white">
                        {account.projectionReady ? formatCurrency(account.remainingAmount, account.currency) : 'Belum tersedia'}
                      </div>
                      <div className="mt-1 text-xs text-slate-500">
                        {account.projectionReady ? metrics.remainingLabel : 'Threshold tidak tersedia dari API'}
                      </div>
                    </TableCell>
                    <TableCell className="metaBillingSpendCell">
                      <div className="metaBillingMetricValue font-medium text-slate-800 dark:text-slate-200">{formatCurrency(account.averageDailySpend, account.currency)}<span className="font-normal text-slate-400"> / hari</span></div>
                      <div className="metaBillingEstimateValue mt-2 text-sm font-medium text-slate-700 dark:text-slate-200">
                        {account.billingModel === 'threshold' && !account.projectionReady
                          ? 'Jadwal belum tersedia'
                          : account.billingModel === 'threshold'
                            ? formatDateKey(account.projectedPaymentDate)
                            : formatDays(account.estimatedDays)}
                      </div>
                      {account.billingModel === 'threshold' && account.projectedPaymentDate ? (
                        <div className="mt-0.5 text-xs text-slate-500">
                          {account.projectedPaymentReason === 'threshold' ? 'Estimasi threshold tercapai' : 'Tanggal billing bulanan'}
                        </div>
                      ) : (
                        <div className="mt-0.5 text-xs text-slate-500">
                          {account.billingModel === 'threshold' && !account.projectionReady
                            ? 'Menunggu threshold billing'
                            : 'Rata-rata 7 hari terakhir'}
                        </div>
                      )}
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-col items-end gap-3">
                        <Badge variant="outline" className={health.className}>{health.label}</Badge>
                        <div className="flex justify-end gap-2">
                        <Button variant="outline" size="sm" className="h-9" onClick={() => void openHistory(account)} disabled={!account.monitoringReady}>
                          <History className="h-4 w-4" />
                          <span className="sr-only">Riwayat</span>
                        </Button>
                        {canManage && account.config?.billingModel === 'prepaid_third_party' ? (
                          <Button variant="outline" size="sm" className="h-9 gap-1.5" onClick={() => openTopup(account)}>
                            <Plus className="h-4 w-4" /> Top-up
                          </Button>
                        ) : null}
                        {canManage && account.billingModel !== 'spend_cap' ? (
                          <Button variant="outline" size="sm" className="h-9 gap-1.5" onClick={() => openConfig(account)}>
                            {account.config ? <Pencil className="h-4 w-4" /> : <Settings2 className="h-4 w-4" />}
                            {account.config ? 'Atur' : 'Proyeksi'}
                          </Button>
                        ) : null}
                        </div>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </DataTable>
      </OperationalTableCard>

      <div className="metaBillingMethodNote">
        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
        <p>
          <span className="font-semibold text-slate-700 dark:text-slate-200">Dasar perhitungan:</span> Arifin 56/57 memakai spending limit dikurangi amount spent; Rahmansha 9/10 memakai tagihan berjalan dan payment threshold. Sistem tidak pernah menganggap account spend cap sebagai payment threshold.
        </p>
      </div>

      <Dialog open={configOpen} onOpenChange={setConfigOpen}>
        <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Konfigurasi Billing Meta</DialogTitle>
            <DialogDescription>{selectedAccount?.accountName} · {selectedAccount?.businessManagerName}</DialogDescription>
          </DialogHeader>
          {configForm ? (
            <div className="grid gap-5 py-2 md:grid-cols-2">
              <div className="space-y-2 md:col-span-2">
                <Label>Model pembayaran</Label>
                <Select value={configForm.billingModel} onValueChange={(value: MetaBillingModel) => setConfigForm({ ...configForm, billingModel: value, balanceSource: value === 'threshold' ? 'meta_api' : 'ledger' })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="spend_cap">Whitelist / account spending limit</SelectItem>
                    <SelectItem value="threshold">Threshold / kartu ditagih Meta</SelectItem>
                    <SelectItem value="prepaid_third_party">Top-up ke penyedia BM</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {configForm.billingModel === 'threshold' ? (
                <>
                  <div className="space-y-2">
                    <Label>Payment threshold saat ini</Label>
                    <Input type="number" min="0" value={configForm.billingThreshold} onChange={(event) => setConfigForm({ ...configForm, billingThreshold: event.target.value })} placeholder="Contoh: 5366340" />
                    <p className="text-xs text-slate-500">Isi nilai “Jangkauan saldo Anda” di Billing Meta.</p>
                  </div>
                  <div className="space-y-2">
                    <Label>Tanggal billing bulanan</Label>
                    <Input type="number" min="1" max="31" value={configForm.billingDay} onChange={(event) => setConfigForm({ ...configForm, billingDay: event.target.value })} placeholder="Contoh: 31" />
                    <p className="text-xs text-slate-500">Isi angka tanggal pada bagian “Dan pada tanggal ini”.</p>
                  </div>
                </>
              ) : configForm.billingModel === 'spend_cap' ? (
                <div className="surfacePanel md:col-span-2 p-4 text-sm text-slate-600 dark:text-slate-300">
                  Batas, jumlah terpakai, dan sisa limit dibaca otomatis dari spending limit Meta. Tidak perlu memasukkan saldo manual.
                </div>
              ) : (
                <>
                  <div className="space-y-2">
                    <Label>Sumber saldo</Label>
                    <Select value={configForm.balanceSource} onValueChange={(value: MetaBalanceSource) => setConfigForm({ ...configForm, balanceSource: value })}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="ledger">Ledger top-up internal</SelectItem>
                        <SelectItem value="meta_api" disabled={selectedAccount?.apiStoredBalance == null}>Stored balance Meta API</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label>Saldo awal saat mulai</Label>
                    <Input type="number" min="0" value={configForm.openingBalance} onChange={(event) => setConfigForm({ ...configForm, openingBalance: event.target.value })} />
                  </div>
                </>
              )}

              <div className="space-y-2">
                <Label>Tanggal mulai pelacakan</Label>
                <Input type="date" value={configForm.trackingStartedAt} onChange={(event) => setConfigForm({ ...configForm, trackingStartedAt: event.target.value })} />
              </div>
              <div className="space-y-2">
                <Label>Batas minimum rupiah</Label>
                <Input type="number" min="0" value={configForm.minimumBalance} onChange={(event) => setConfigForm({ ...configForm, minimumBalance: event.target.value })} placeholder="Contoh: 1000000" />
              </div>
              <div className="space-y-2">
                <Label>Peringatan saat tersisa</Label>
                <Input type="number" min="0" step="0.5" value={configForm.warningDays} onChange={(event) => setConfigForm({ ...configForm, warningDays: event.target.value })} />
                <p className="text-xs text-slate-500">Dalam hari berdasarkan rata-rata spend 7 hari.</p>
              </div>
              <div className="space-y-2">
                <Label>Kritis saat tersisa</Label>
                <Input type="number" min="0" step="0.5" value={configForm.criticalDays} onChange={(event) => setConfigForm({ ...configForm, criticalDays: event.target.value })} />
              </div>
              <div className="space-y-2 md:col-span-2">
                <Label>Catatan</Label>
                <Input value={configForm.notes} onChange={(event) => setConfigForm({ ...configForm, notes: event.target.value })} placeholder="Nama penyedia, PIC, atau aturan pembayaran" />
              </div>
            </div>
          ) : null}
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfigOpen(false)}>Batal</Button>
            <Button onClick={handleSaveConfig} disabled={saving}>{saving ? 'Menyimpan…' : 'Simpan konfigurasi'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={topupOpen} onOpenChange={setTopupOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Catat Top-up</DialogTitle>
            <DialogDescription>{selectedAccount?.accountName}. Catatan ini menjadi audit saldo prepaid.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 py-2 sm:grid-cols-2">
            <div className="space-y-2"><Label>Tanggal top-up</Label><Input type="date" value={topupForm.topupDate} onChange={(event) => setTopupForm({ ...topupForm, topupDate: event.target.value })} /></div>
            <div className="space-y-2"><Label>Nominal</Label><Input type="number" min="0" value={topupForm.amount} onChange={(event) => setTopupForm({ ...topupForm, amount: event.target.value })} placeholder="5000000" /></div>
            <div className="space-y-2"><Label>Penyedia</Label><Input value={topupForm.provider} onChange={(event) => setTopupForm({ ...topupForm, provider: event.target.value })} placeholder="Nama pihak ketiga" /></div>
            <div className="space-y-2"><Label>Referensi</Label><Input value={topupForm.reference} onChange={(event) => setTopupForm({ ...topupForm, reference: event.target.value })} placeholder="Invoice / bukti transfer" /></div>
            <div className="space-y-2 sm:col-span-2"><Label>Catatan</Label><Input value={topupForm.notes} onChange={(event) => setTopupForm({ ...topupForm, notes: event.target.value })} /></div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setTopupOpen(false)}>Batal</Button>
            <Button onClick={handleSaveTopup} disabled={saving}>{saving ? 'Menyimpan…' : 'Simpan top-up'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={historyOpen} onOpenChange={setHistoryOpen}>
        <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Riwayat Saldo & Top-up</DialogTitle>
            <DialogDescription>{selectedAccount?.accountName}</DialogDescription>
          </DialogHeader>
          {historyLoading ? <div className="py-16 text-center text-sm text-slate-500">Memuat riwayat…</div> : (
            <div className="grid gap-6 py-2 md:grid-cols-2">
              <div>
                <h3 className="mb-3 text-sm font-semibold text-slate-900 dark:text-white">Top-up</h3>
                <div className="space-y-2">
                  {history?.topups.length ? history.topups.map((item) => (
                    <div key={item.id} className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
                      <div className="flex justify-between gap-3"><span className="text-sm font-medium">{formatCurrency(Number(item.amount))}</span><span className="text-xs text-slate-500">{item.topup_date}</span></div>
                      <p className="mt-1 text-xs text-slate-500">{item.provider || 'Tanpa penyedia'}{item.reference ? ` · ${item.reference}` : ''}</p>
                    </div>
                  )) : <p className="text-sm text-slate-500">Belum ada top-up tercatat.</p>}
                </div>
              </div>
              <div>
                <h3 className="mb-3 text-sm font-semibold text-slate-900 dark:text-white">Snapshot monitoring</h3>
                <div className="space-y-2">
                  {history?.snapshots.length ? history.snapshots.map((item) => {
                    const snapshotValue = item.billing_model === 'threshold'
                      ? item.api_balance
                      : item.remaining_amount;
                    const snapshotLabel = item.billing_model === 'threshold'
                      ? 'Tagihan berjalan'
                      : 'Sisa saldo/limit';
                    return (
                      <div key={item.id} className="rounded-xl border border-slate-200 p-3 dark:border-slate-800">
                        <div className="flex items-center justify-between gap-3">
                          <div>
                            <span className="text-sm font-medium">{formatCurrency(snapshotValue, item.currency)}</span>
                            <p className="mt-0.5 text-xs text-slate-500">{snapshotLabel}</p>
                          </div>
                          <Badge variant="outline" className={healthMeta[item.health_status].className}>{healthMeta[item.health_status].label}</Badge>
                        </div>
                        <p className="mt-2 text-xs text-slate-500">{format(new Date(item.captured_at), 'dd MMM yyyy, HH:mm', { locale: idLocale })}{item.estimated_days != null ? ` · ${formatDays(item.estimated_days)}` : ''}</p>
                      </div>
                    );
                  }) : <p className="text-sm text-slate-500">Belum ada snapshot. Klik Perbarui saldo.</p>}
                </div>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </OperationalPageShell>
  );
}
