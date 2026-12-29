import React, { useMemo, useState } from 'react';
import { useMasterData } from '../master-data/context';
import {
  AlertTriangle,
  Calendar as CalendarIcon,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Loader2,
  Star,
  Wrench,
} from 'lucide-react';
import { DeferredTechnicianChart } from './DeferredTechnicianChart';
import { DateRange } from 'react-day-picker';
import {
  eachDayOfInterval,
  endOfMonth,
  format,
  parseISO,
  startOfMonth,
} from 'date-fns';
import { id } from 'date-fns/locale';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/app/components/ui/select';
import { FoundationDateRangePicker } from '@/app/components/ui/period-filter-picker';
import { HorizontalDragScrollArea } from '@/app/components/ui/horizontal-drag-scroll';
import { usePermissions } from '@/app/hooks/usePermissions';
import { isTechnicianRole } from '@/app/data/roleHelpers';
import {
  OperationalEmptyState,
  OperationalKpiCard,
  OperationalKpiGrid,
  OperationalPageHeader,
  OperationalPageShell,
  OperationalTableCard,
} from '@/app/components/ui/operational-page';

export function TechnicianDashboard({ userId }: { userId?: string }) {
  const { currentUser, orders, users, isOperationalDataLoading, ensureOrdersForDateRange } = useMasterData();
  const { hasPermission } = usePermissions();

  // Internal selection state for Owner viewing this dashboard.
  const isOwner = hasPermission('dashboard.view_owner');
  const [selectedTechId, setSelectedTechId] = useState<string>(userId || 'all');

  React.useEffect(() => {
    if (userId) setSelectedTechId(userId);
  }, [userId]);

  const targetId = useMemo(() => {
    if (isOwner) {
      return selectedTechId === 'all' ? undefined : selectedTechId;
    }
    return userId || currentUser?.id;
  }, [isOwner, selectedTechId, userId, currentUser]);

  const [dateRange, setDateRange] = useState<DateRange | undefined>({
    from: startOfMonth(new Date()),
    to: endOfMonth(new Date()),
  });
  const rangeParams = useMemo(() => {
    if (!dateRange?.from) return null;
    return {
      from: format(dateRange.from, 'yyyy-MM-dd'),
      to: format(dateRange.to || dateRange.from, 'yyyy-MM-dd'),
    };
  }, [dateRange]);
  const activeTechnicians = useMemo(
    () => users.filter((user) => isTechnicianRole(user.role) && user.status === 'active'),
    [users],
  );
  const activeTechnicianIds = useMemo(
    () => new Set(activeTechnicians.map((technician) => technician.id)),
    [activeTechnicians],
  );
  const [isScopedOrdersLoading, setIsScopedOrdersLoading] = useState(false);
  const isAppDatabaseEmpty = orders.length === 0;

  // Pagination State
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(10);

  // Reset pagination when date range changes
  React.useEffect(() => {
    setCurrentPage(1);
  }, [dateRange]);

  React.useEffect(() => {
    if (!rangeParams) return;
    if (!isOwner && !targetId) return;

    let isCancelled = false;
    setIsScopedOrdersLoading(true);

    void ensureOrdersForDateRange({
      from: rangeParams.from,
      to: rangeParams.to,
      mode: 'service',
      technicianId: targetId,
    }).finally(() => {
      if (!isCancelled) {
        setIsScopedOrdersLoading(false);
      }
    });

    return () => {
      isCancelled = true;
    };
  }, [ensureOrdersForDateRange, isOwner, rangeParams, targetId]);

  // Filter Orders for Current Technician & Date Range
  const myOrders = useMemo(() => {
    if (!isOwner && !targetId) return [];

    return orders.filter(o => {
      if (targetId && o.technicianId !== targetId) return false;

      if (!rangeParams) return true;
      const orderDate = (o.serviceDate || '').slice(0, 10);
      if (!orderDate) return false;

      return orderDate >= rangeParams.from && orderDate <= rangeParams.to;
    });
  }, [orders, rangeParams, targetId, isOwner]);

  const technicianDataDiagnostics = useMemo(() => {
    const scopedOrders = orders.filter((order) => {
      if (!rangeParams) return true;
      const orderDate = (order.serviceDate || '').slice(0, 10);
      return Boolean(orderDate) && orderDate >= rangeParams.from && orderDate <= rangeParams.to;
    });
    const activeScopedOrders = scopedOrders.filter((order) => !['cancelled', 'batal', 'reschedule'].includes(order.status));
    const unassignedOrders = activeScopedOrders.filter((order) => !order.technicianId);
    const inactiveTechnicianOrders = activeScopedOrders.filter((order) =>
      Boolean(order.technicianId) && !activeTechnicianIds.has(order.technicianId || ''),
    );

    return {
      unassignedOrders,
      inactiveTechnicianOrders,
      isClean: unassignedOrders.length === 0 && inactiveTechnicianOrders.length === 0 && activeTechnicians.length > 0,
    };
  }, [activeTechnicianIds, activeTechnicians.length, orders, rangeParams]);

  const isDashboardLoading = isOperationalDataLoading || isScopedOrdersLoading;
  const hasDashboardData = myOrders.length > 0;
  const dashboardDataHint = isDashboardLoading
    ? 'Data operasional sedang dimuat dari database.'
    : isAppDatabaseEmpty
      ? 'Data order belum masuk ke state lokal. Cek session login atau response 401/403 app-data di Network tab.'
      : hasDashboardData
        ? 'Order teknisi berhasil terbaca untuk filter aktif.'
        : 'Belum ada order teknisi pada filter dan periode ini.';

  // Stats Calculation
  const stats = useMemo(() => {
    const completed = myOrders.filter(o => ['done', 'completed'].includes(o.status));
    const cancelled = myOrders.filter(o => ['cancelled', 'batal'].includes(o.status));
    const issues = myOrders.filter(o => o.notes?.toLowerCase().includes('kendala'));

    const scheduled = myOrders.filter(o =>
      ['pending', 'waiting', 'processing', 'working', 'otw', 'qc', 'teknisi_completed'].includes(o.status)
    );

    const completedUnits = completed.reduce((acc, o) => acc + (o.units || 1), 0);
    const scheduledUnits = scheduled.reduce((acc, o) => acc + (o.units || 1), 0);

    const ratings = completed.map(o => o.rating || 5).filter(r => r > 0);
    const avgRating = ratings.length > 0
      ? (ratings.reduce((a, b) => a + b, 0) / ratings.length).toFixed(1)
      : '5.0';

    return {
      completedCount: completed.length,
      completedUnits,
      scheduledCount: scheduled.length,
      scheduledUnits,
      cancelledCount: cancelled.length,
      issueCount: issues.length,
      rating: avgRating,
    };
  }, [myOrders]);

  // Index the selected visits once for both the chart and the daily report.
  const ordersByDay = useMemo(() => {
    const index = new Map<string, typeof myOrders>();
    for (const order of myOrders) {
      if (!order.serviceDate) continue;
      const day = index.get(order.serviceDate);
      if (day) day.push(order);
      else index.set(order.serviceDate, [order]);
    }
    return index;
  }, [myOrders]);

  // Chart Data: Status Trend
  const trendData = useMemo(() => {
    if (!dateRange?.from) return [];

    const days = eachDayOfInterval({ start: dateRange.from, end: dateRange.to || dateRange.from });
    return days.map(day => {
      const dayStr = format(day, 'yyyy-MM-dd');
      const dayOrders = ordersByDay.get(dayStr) ?? [];

      const selesai = dayOrders.filter(o => ['done', 'completed'].includes(o.status)).length;
      const terjadwal = dayOrders.filter(o => ['pending', 'waiting'].includes(o.status)).length;
      const proses = dayOrders.filter(o => ['processing', 'working', 'otw', 'qc', 'teknisi_completed'].includes(o.status)).length;
      const batal = dayOrders.filter(o => ['cancelled', 'batal'].includes(o.status)).length;

      return {
        date: format(day, 'd MMM'),
        fullDate: dayStr,
        Selesai: selesai,
        Terjadwal: terjadwal,
        Proses: proses,
        Batal: batal,
      };
    });
  }, [ordersByDay, dateRange]);

  // Chart Data: Status Distribution
  const statusDistData = useMemo(() => {
    const counts: Record<string, number> = {};
    myOrders.forEach(o => {
      let s: string = o.status;
      if (['done', 'completed'].includes(s)) s = 'Selesai';
      else if (['pending', 'waiting'].includes(s)) s = 'Terjadwal';
      else if (['processing', 'working', 'otw'].includes(s)) s = 'Proses';
      else if (['qc','teknisi_completed'].includes(s)) s = 'Menunggu QC';
      else if (s === 'reschedule') s = 'Jadwal Ulang';
      else if (['cancelled', 'batal'].includes(s)) s = 'Batal';
      else s = 'Lainnya';

      counts[s] = (counts[s] || 0) + 1;
    });

    return Object.entries(counts).map(([name, value]) => ({ name, value }));
  }, [myOrders]);

  // Table Data: Daily Detail
  const dailyReport = useMemo(() => {
    if (!dateRange?.from) return [];

    const days = eachDayOfInterval({ start: dateRange.from, end: dateRange.to || dateRange.from });
    return days.map(day => {
      const dayStr = format(day, 'yyyy-MM-dd');
      const dayOrders = ordersByDay.get(dayStr) ?? [];

      return {
        date: format(day, 'd MMM yyyy', { locale: id }),
        total: dayOrders.length,
        scheduled: dayOrders.filter(o => ['pending', 'waiting'].includes(o.status)).length,
        otw: dayOrders.filter(o => ['otw'].includes(o.effectiveStatus || o.status)).length,
        working: dayOrders.filter(o => ['working', 'processing'].includes(o.effectiveStatus || o.status)).length,
        qc: dayOrders.filter(o => ['qc', 'teknisi_completed'].includes(o.effectiveStatus || o.status)).length,
        done: dayOrders.filter(o => ['done', 'completed'].includes(o.status)).length,
        cancelled: dayOrders.filter(o => ['cancelled', 'batal'].includes(o.status)).length,
      };
    });
  }, [ordersByDay, dateRange]);

  // Pagination Logic
  const totalPages = hasDashboardData ? Math.max(1, Math.ceil(dailyReport.length / itemsPerPage)) : 1;
  const paginatedData = hasDashboardData
    ? dailyReport.slice(
        (currentPage - 1) * itemsPerPage,
        currentPage * itemsPerPage,
      )
    : [];

  React.useEffect(() => {
    setCurrentPage((page) => Math.min(page, totalPages));
  }, [totalPages]);

  return (
    <OperationalPageShell className="technicianDashboardPage">
      <OperationalPageHeader
        eyebrow="Dashboard"
        icon={Wrench}
        title="Teknisi View"
        subtitle={`Halo, ${currentUser?.name || 'Teknisi'}. Berikut ringkasan aktivitas teknisi.`}
        actions={(
          <div className="technicianDashboardControls">
            {isOwner && (
              <Select value={selectedTechId} onValueChange={setSelectedTechId}>
                <SelectTrigger className="technicianDashboardSelect">
                  <SelectValue placeholder="Pilih Teknisi" />
                </SelectTrigger>
                <SelectContent className="bg-white dark:bg-slate-800">
                  <SelectItem value="all">Semua Teknisi</SelectItem>
                  {users
                    .filter(u => isTechnicianRole(u.role) && u.status === 'active')
                    .map(u => (
                      <SelectItem key={u.id} value={u.id}>{u.name}</SelectItem>
                    ))}
                </SelectContent>
              </Select>
            )}
            <FoundationDateRangePicker
              date={dateRange}
              setDate={setDateRange}
              className="technicianDashboardDatePicker"
              contentClassName="technicianDashboardDatePopover"
            />
          </div>
        )}
      />

      <div className={`technicianDashboardHealth ${
        isDashboardLoading
          ? 'isLoading'
          : technicianDataDiagnostics.isClean || !isOwner
            ? 'isClean'
            : 'hasIssues'
      }`}>
        <div className="technicianDashboardHealthHeader">
          {isDashboardLoading ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : technicianDataDiagnostics.isClean || !isOwner ? (
            <CheckCircle2 className="h-4 w-4" />
          ) : (
            <AlertTriangle className="h-4 w-4" />
          )}
          <div>
            <strong>
              {isDashboardLoading
                ? 'Memuat data teknisi'
                : technicianDataDiagnostics.isClean || !isOwner
                  ? 'Dashboard teknisi normal'
                  : 'Perlu cek assignment teknisi'}
            </strong>
            <span>{dashboardDataHint}</span>
          </div>
        </div>

        <div className="technicianDashboardHealthStats">
          <span>{activeTechnicians.length} teknisi aktif</span>
          <span>{myOrders.length} order terbaca</span>
          {rangeParams && <span>{format(parseISO(`${rangeParams.from}T00:00:00`), 'dd MMM yyyy', { locale: id })} - {format(parseISO(`${rangeParams.to}T00:00:00`), 'dd MMM yyyy', { locale: id })}</span>}
        </div>

        {!isDashboardLoading && isOwner && !technicianDataDiagnostics.isClean && (
          <div className="technicianDashboardHealthIssues">
            {activeTechnicians.length === 0 && (
              <div>
                <strong>Teknisi aktif kosong</strong>
                <span>Tambahkan atau aktifkan user role Teknisi di master data.</span>
              </div>
            )}
            {technicianDataDiagnostics.unassignedOrders.length > 0 && (
              <div>
                <strong>{technicianDataDiagnostics.unassignedOrders.length} order tanpa teknisi</strong>
                <span>
                  {technicianDataDiagnostics.unassignedOrders
                    .slice(0, 3)
                    .map((order) => order.customerName || order.id)
                    .join(', ')}
                  {technicianDataDiagnostics.unassignedOrders.length > 3 && ` +${technicianDataDiagnostics.unassignedOrders.length - 3}`}
                </span>
              </div>
            )}
            {technicianDataDiagnostics.inactiveTechnicianOrders.length > 0 && (
              <div>
                <strong>{technicianDataDiagnostics.inactiveTechnicianOrders.length} order teknisi nonaktif</strong>
                <span>
                  {technicianDataDiagnostics.inactiveTechnicianOrders
                    .slice(0, 3)
                    .map((order) => order.customerName || order.id)
                    .join(', ')}
                  {technicianDataDiagnostics.inactiveTechnicianOrders.length > 3 && ` +${technicianDataDiagnostics.inactiveTechnicianOrders.length - 3}`}
                </span>
              </div>
            )}
          </div>
        )}
      </div>

      <OperationalKpiGrid>
        <OperationalKpiCard
          label="Pekerjaan Selesai"
          value={(
            <div className="leading-tight">
              <span>{stats.completedCount} Order</span>
              <span className="mt-1 block text-sm font-medium text-slate-500">({stats.completedUnits} Unit)</span>
            </div>
          )}
          icon={CheckCircle2}
          tone="blue"
        />
        <OperationalKpiCard
          label="Pekerjaan Terjadwal"
          value={(
            <div className="leading-tight">
              <span>{stats.scheduledCount} Order</span>
              <span className="mt-1 block text-sm font-medium text-slate-500">({stats.scheduledUnits} Unit)</span>
            </div>
          )}
          icon={Clock}
          tone="emerald"
        />
        <OperationalKpiCard
          label="Kendala / Batal"
          value={`${stats.cancelledCount + stats.issueCount} Kasus`}
          icon={AlertTriangle}
          tone="amber"
        />
        <OperationalKpiCard
          label="Rating Kinerja"
          value={`${stats.rating} / 5.0`}
          icon={Star}
          tone="violet"
        />
      </OperationalKpiGrid>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <OperationalTableCard className="technicianDashboardChartCard lg:col-span-2">
          <div className="border-b border-slate-100 p-4">
            <h2 className="text-base font-semibold text-slate-900">Grafik Status Harian</h2>
            <p className="mt-1 text-xs text-slate-500">Aktivitas pekerjaan berdasarkan status.</p>
          </div>
          <div className="p-4 pl-0">
            <div className="h-[300px] w-full">
              {isDashboardLoading ? (
                <div className="technicianDashboardChartSkeleton">
                  <div />
                  <div />
                  <div />
                </div>
              ) : !hasDashboardData ? (
                <OperationalEmptyState
                  icon={CalendarIcon}
                  title="Belum ada aktivitas"
                  description="Tidak ada order teknisi pada filter dan periode ini."
                  className="h-full"
                />
              ) : (
                <DeferredTechnicianChart kind="trend" data={trendData} />
              )}
            </div>
          </div>
        </OperationalTableCard>

        <OperationalTableCard className="technicianDashboardChartCard">
          <div className="border-b border-slate-100 p-4">
            <h2 className="text-base font-semibold text-slate-900">Distribusi Status</h2>
            <p className="mt-1 text-xs text-slate-500">Komposisi status pesanan.</p>
          </div>
          <div className="p-4">
            <div className="relative h-[250px] w-full">
              {isDashboardLoading ? (
                <div className="technicianDashboardPieSkeleton" />
              ) : !hasDashboardData ? (
                <OperationalEmptyState
                  icon={CalendarIcon}
                  title="Belum ada status"
                  description="Komposisi status akan muncul setelah ada order."
                  className="h-full"
                />
              ) : (
                <>
                  <DeferredTechnicianChart kind="distribution" data={statusDistData} />
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center pb-8">
                    <div className="text-center">
                      <span className="block text-2xl font-semibold text-slate-900">{myOrders.length}</span>
                      <span className="text-[10px] uppercase tracking-wide text-slate-400">Total</span>
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        </OperationalTableCard>
      </div>

      <OperationalTableCard className="technicianDashboardTableCard">
        <div className="border-b border-slate-100 p-4">
          <h2 className="text-base font-semibold text-slate-900">Laporan Harian Detail</h2>
          <p className="mt-1 text-xs text-slate-500">Ringkasan status pekerjaan per tanggal.</p>
        </div>
        <HorizontalDragScrollArea className="technicianDashboardTableScroll overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-[10px] font-medium uppercase tracking-wide text-slate-500">
              <tr>
                <th className="sticky left-0 z-20 whitespace-nowrap border-r border-slate-100 bg-slate-50 px-4 py-3">Tanggal</th>
                <th className="whitespace-nowrap px-4 py-3 text-center">Total Job</th>
                <th className="whitespace-nowrap px-4 py-3 text-center text-slate-600">Terjadwal</th>
                <th className="whitespace-nowrap px-4 py-3 text-center text-blue-600">OTW</th>
                <th className="whitespace-nowrap px-4 py-3 text-center text-blue-600">Kerja</th>
                <th className="whitespace-nowrap px-4 py-3 text-center text-yellow-600">QC</th>
                <th className="whitespace-nowrap px-4 py-3 text-center text-emerald-600">Selesai</th>
                <th className="whitespace-nowrap px-4 py-3 text-center text-red-600">Batal</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {isDashboardLoading ? (
                Array.from({ length: 6 }).map((_, index) => (
                  <tr key={index}>
                    {Array.from({ length: 8 }).map((__, cellIndex) => (
                      <td key={cellIndex} className="px-4 py-3">
                        <div className="h-3 w-full animate-pulse rounded bg-slate-100" />
                      </td>
                    ))}
                  </tr>
                ))
              ) : !hasDashboardData ? (
                <tr>
                  <td colSpan={8}>
                    <OperationalEmptyState
                      icon={CalendarIcon}
                      title="Belum ada data aktivitas"
                      description="Tidak ada data pada rentang tanggal ini."
                      className="py-12"
                    />
                  </td>
                </tr>
              ) : (
                paginatedData.map((row) => (
                  <tr key={row.date} className="text-slate-700 transition-colors hover:bg-slate-50">
                    <td className="sticky left-0 z-10 whitespace-nowrap border-r border-slate-100 bg-white px-4 py-3 font-medium">
                      {(() => {
                        const parts = row.date.split(' ');
                        if (parts.length === 3) {
                          return (
                            <div className="flex flex-col">
                              <span>{parts[0]} {parts[1]}</span>
                              <span className="text-[10px] text-slate-400">{parts[2]}</span>
                            </div>
                          );
                        }
                        return row.date;
                      })()}
                    </td>
                    <td className="px-4 py-3 text-center font-semibold">{row.total === 0 ? '-' : row.total}</td>
                    <td className="px-4 py-3 text-center text-slate-400">{row.scheduled === 0 ? '-' : row.scheduled}</td>
                    <td className="px-4 py-3 text-center text-blue-500">{row.otw === 0 ? '-' : row.otw}</td>
                    <td className="px-4 py-3 text-center text-blue-600">{row.working === 0 ? '-' : row.working}</td>
                    <td className="px-4 py-3 text-center text-yellow-500">{row.qc === 0 ? '-' : row.qc}</td>
                    <td className="px-4 py-3 text-center font-semibold text-emerald-600">{row.done === 0 ? '-' : row.done}</td>
                    <td className="px-4 py-3 text-center text-red-500">{row.cancelled === 0 ? '-' : row.cancelled}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </HorizontalDragScrollArea>
        <div className="flex flex-col items-center justify-between gap-4 border-t border-slate-100 bg-white p-4 sm:flex-row">
          <div className="flex items-center gap-2 text-xs text-slate-500">
            <span>Tampilkan</span>
            <Select
              value={String(itemsPerPage)}
              onValueChange={(value) => {
                setItemsPerPage(Number(value));
                setCurrentPage(1);
              }}
            >
              <SelectTrigger className="h-8 w-[76px] bg-white text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="bg-white">
                <SelectItem value="5">5</SelectItem>
                <SelectItem value="10">10</SelectItem>
                <SelectItem value="20">20</SelectItem>
                <SelectItem value="31">31</SelectItem>
              </SelectContent>
            </Select>
            <span>baris</span>
          </div>

          <div className="flex items-center gap-2">
            <span className="mr-2 text-xs text-slate-500">
              Hal {currentPage} dari {totalPages || 1}
            </span>
            <div className="flex gap-1">
              <button
                onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                disabled={currentPage === 1 || !hasDashboardData}
                className="flex h-8 w-8 items-center justify-center rounded-md border border-slate-200 bg-white hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <ChevronLeft className="h-4 w-4 text-slate-600" />
              </button>
              <button
                onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                disabled={currentPage === totalPages || !hasDashboardData}
                className="flex h-8 w-8 items-center justify-center rounded-md border border-slate-200 bg-white hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <ChevronRight className="h-4 w-4 text-slate-600" />
              </button>
            </div>
          </div>
        </div>
      </OperationalTableCard>
    </OperationalPageShell>
  );
}
