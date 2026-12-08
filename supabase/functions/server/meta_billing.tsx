import type { Hono } from "npm:hono";
import type { PermissionKey } from "../../../src/app/data/permissions.ts";

const VIEW_PERMISSION: PermissionKey = "ads.billing.view";
const MANAGE_PERMISSION: PermissionKey = "ads.billing.manage";
// Billing changes are operationally time-sensitive (for example after a card
// payment), so keep the shared provider cache short. The browser polls once a
// minute while the page is visible; this shared cache prevents every open tab
// from multiplying Meta Graph calls.
const CACHE_TTL_MS = 60 * 1000;

type AuthResult = {
  requester: {
    authUser: { id: string };
    actorName: string;
  } | null;
  response: Response | null;
};

export type MetaBillingLiveAccount = {
  id: string;
  accountId: string;
  name: string;
  businessId: string | null;
  businessName: string;
  accountStatus: number | null;
  currency: string;
  isPrepayAccount: boolean | null;
  apiBalance: number | null;
  apiAmountSpent: number | null;
  apiSpendCap: number | null;
  apiStoredBalance: number | null;
  spendLast7Days: number;
  spendToday: number;
  error: string | null;
};

type Dependencies = {
  supabase: any;
  requireAuthorizedRequester: (
    c: any,
    permissions?: readonly PermissionKey[],
    mode?: "any" | "all",
  ) => Promise<AuthResult>;
  loadLiveAccounts: () => Promise<MetaBillingLiveAccount[]>;
};

type BillingConfig = {
  id: string;
  adAccountId: string;
  adAccountName: string;
  businessManagerId: string | null;
  businessManagerName: string;
  billingModel: "spend_cap" | "threshold" | "prepaid_third_party";
  balanceSource: "meta_api" | "ledger";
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

const toNumber = (value: unknown) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

const toNullableNumber = (value: unknown) => {
  if (value === null || typeof value === "undefined" || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

const normalizeAccountId = (value: unknown) => String(value || "").trim().replace(/^act_/, "");

const jakartaDateKey = (value = new Date()) => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(value);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
};

const mapConfig = (row: any): BillingConfig => ({
  id: row.id,
  adAccountId: normalizeAccountId(row.ad_account_id),
  adAccountName: row.ad_account_name || "",
  businessManagerId: row.business_manager_id || null,
  businessManagerName: row.business_manager_name || "",
  billingModel: row.billing_model,
  balanceSource: row.balance_source,
  billingThreshold: toNumber(row.billing_threshold),
  billingDay: row.billing_day == null ? null : Math.min(31, Math.max(1, Math.trunc(toNumber(row.billing_day)))),
  openingBalance: toNumber(row.opening_balance),
  trackingStartedAt: row.tracking_started_at,
  minimumBalance: toNumber(row.minimum_balance),
  warningDays: toNumber(row.warning_days),
  criticalDays: toNumber(row.critical_days),
  enabled: row.enabled !== false,
  notes: row.notes || "",
  updatedAt: row.updated_at,
});

const calculateHealth = ({
  remainingAmount,
  estimatedDays,
  minimumBalance,
  warningDays,
  criticalDays,
  configured,
}: {
  remainingAmount: number | null;
  estimatedDays: number | null;
  minimumBalance: number;
  warningDays: number;
  criticalDays: number;
  configured: boolean;
}) => {
  if (!configured) return "unconfigured" as const;
  if (remainingAmount === null) return "unknown" as const;
  if (remainingAmount <= 0 || (estimatedDays !== null && estimatedDays <= criticalDays)) {
    return "critical" as const;
  }
  if (remainingAmount <= minimumBalance || (estimatedDays !== null && estimatedDays <= warningDays)) {
    return "warning" as const;
  }
  return "safe" as const;
};

const addDaysToDateKey = (dateKey: string, days: number) => {
  const [year, month, day] = dateKey.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  date.setUTCDate(date.getUTCDate() + Math.max(0, Math.ceil(days)));
  return date.toISOString().slice(0, 10);
};

const nextMonthlyBillingDate = (dateKey: string, billingDay: number | null) => {
  if (!billingDay) return null;
  const [year, month, day] = dateKey.split("-").map(Number);
  const buildDate = (targetYear: number, targetMonth: number) => {
    const lastDay = new Date(Date.UTC(targetYear, targetMonth, 0)).getUTCDate();
    return `${targetYear}-${String(targetMonth).padStart(2, "0")}-${String(Math.min(billingDay, lastDay)).padStart(2, "0")}`;
  };
  const thisMonth = buildDate(year, month);
  if (Number(thisMonth.slice(-2)) >= day) return thisMonth;
  const nextMonth = month === 12 ? 1 : month + 1;
  return buildDate(month === 12 ? year + 1 : year, nextMonth);
};

let dashboardCache: { expiresAt: number; value: any } | null = null;

async function buildDashboard(deps: Dependencies, force = false) {
  if (!force && dashboardCache && dashboardCache.expiresAt > Date.now()) {
    return { ...dashboardCache.value, cacheStatus: "hit" };
  }

  const [liveResult, configResult, topupResult] = await Promise.all([
    deps.loadLiveAccounts()
      .then((accounts) => ({ accounts, error: null as string | null }))
      .catch((error) => ({
        accounts: [] as MetaBillingLiveAccount[],
        error: error instanceof Error ? error.message : "Meta Graph API tidak dapat dibaca.",
      })),
    deps.supabase.from("meta_billing_configs").select("*").order("ad_account_name"),
    deps.supabase.from("meta_balance_topups").select("*").order("topup_date", { ascending: false }),
  ]);
  if (configResult.error) throw new Error(configResult.error.message);
  if (topupResult.error) throw new Error(topupResult.error.message);

  const liveAccounts = liveResult.accounts;
  const providerError = liveResult.error;
  const configs = (configResult.data || []).map(mapConfig);
  const configsByAccount = new Map(configs.map((config: BillingConfig) => [config.adAccountId, config]));
  const earliestTrackingDate = configs.reduce(
    (earliest: string | null, config: BillingConfig) =>
      !earliest || config.trackingStartedAt < earliest ? config.trackingStartedAt : earliest,
    null,
  );
  const configuredIds = configs.map((config: BillingConfig) => config.adAccountId);
  let spendRows: any[] = [];
  if (earliestTrackingDate && configuredIds.length > 0) {
    const variants = Array.from(new Set(configuredIds.flatMap((id: string) => [id, `act_${id}`])));
    const spendResult = await deps.supabase
      .from("ads_live_daily_snapshots")
      .select("external_account_id,snapshot_date,spend")
      .eq("platform_key", "meta")
      .in("external_account_id", variants)
      .gte("snapshot_date", earliestTrackingDate)
      .order("snapshot_date", { ascending: true })
      .limit(10000);
    if (spendResult.error) throw new Error(spendResult.error.message);
    spendRows = spendResult.data || [];
  }

  const topupsByAccount = new Map<string, any[]>();
  for (const row of topupResult.data || []) {
    const accountId = normalizeAccountId(row.ad_account_id);
    topupsByAccount.set(accountId, [...(topupsByAccount.get(accountId) || []), row]);
  }

  const liveById = new Map(liveAccounts.map((account) => [normalizeAccountId(account.accountId), account]));
  // A healthy provider response is authoritative for the active-account list.
  // Ledger-backed prepaid accounts are intentionally local, so keep enabled
  // ones alongside the live Meta registry. Other saved configs are only a
  // fallback when Meta cannot return any live account.
  const manualLedgerIds = configs
    .filter(
      (config: BillingConfig) =>
        config.enabled &&
        config.billingModel === "prepaid_third_party" &&
        config.balanceSource === "ledger",
    )
    .map((config: BillingConfig) => config.adAccountId);
  const accountIds = liveById.size > 0
    ? Array.from(new Set([...liveById.keys(), ...manualLedgerIds]))
    : configs.filter((config: BillingConfig) => config.enabled).map((config: BillingConfig) => config.adAccountId);
  const accounts = accountIds.map((accountId) => {
    const live = liveById.get(accountId) || null;
    const config = configsByAccount.get(accountId) || null;
    const relevantTopups = (topupsByAccount.get(accountId) || []).filter(
      (row) => !config || row.topup_date >= config.trackingStartedAt,
    );
    const topupTotal = relevantTopups.reduce((sum, row) => sum + toNumber(row.amount), 0);
    const today = jakartaDateKey();
    const historicalSpendSinceTracking = config
      ? spendRows
          .filter(
            (row) =>
              normalizeAccountId(row.external_account_id) === accountId &&
              row.snapshot_date >= config.trackingStartedAt &&
              row.snapshot_date < today,
          )
          .reduce((sum, row) => sum + toNumber(row.spend), 0)
      : 0;
    const spendSinceTracking = config
      ? historicalSpendSinceTracking + (config.trackingStartedAt <= today ? live?.spendToday || 0 : 0)
      : 0;
    const averageDailySpend = live ? live.spendLast7Days / 7 : 0;

    const billingModel: BillingConfig["billingModel"] = config?.billingModel ||
      ((live?.apiSpendCap || 0) > 0 ? "spend_cap" : "threshold");
    let remainingAmount: number | null = null;
    let balanceSource: "meta_api" | "ledger" | "unconfigured" = "unconfigured";
    if (billingModel === "spend_cap") {
      remainingAmount = live?.apiSpendCap == null || live?.apiAmountSpent == null
        ? null
        : Math.max(live.apiSpendCap - live.apiAmountSpent, 0);
      balanceSource = "meta_api";
    } else if (billingModel === "threshold") {
      // Meta exposes the current bill (`balance`) in realtime, but it does not
      // expose the card payment threshold through the Marketing API. Live
      // payment health therefore must not depend on an optional local
      // threshold used only for projection.
      balanceSource = live?.apiBalance == null ? "unconfigured" : "meta_api";
      if (config?.billingThreshold && live?.apiBalance != null) {
        remainingAmount = Math.max(config.billingThreshold - live.apiBalance, 0);
      }
    } else if (billingModel === "prepaid_third_party" && config) {
      if (config.balanceSource === "meta_api" && live?.apiStoredBalance != null) {
        remainingAmount = live.apiStoredBalance;
        balanceSource = "meta_api";
      } else {
        remainingAmount = Math.max(config.openingBalance + topupTotal - spendSinceTracking, 0);
        balanceSource = "ledger";
      }
    }

    const estimatedDays =
      remainingAmount !== null && averageDailySpend > 0
        ? remainingAmount / averageDailySpend
        : null;
    const projectionReady = billingModel === "spend_cap"
      ? remainingAmount !== null
      : billingModel === "threshold"
        ? Boolean(config?.enabled && config.billingThreshold > 0 && remainingAmount !== null)
        : Boolean(config?.enabled);
    const monitoringReady = billingModel === "threshold"
      ? live?.apiBalance != null
      : billingModel === "spend_cap"
        ? remainingAmount !== null
        : Boolean(config?.enabled);
    const todayKey = jakartaDateKey();
    const thresholdDate = billingModel === "threshold" && estimatedDays !== null
      ? addDaysToDateKey(todayKey, estimatedDays)
      : null;
    const monthlyDate = billingModel === "threshold"
      ? nextMonthlyBillingDate(todayKey, config?.billingDay || null)
      : null;
    const projectedPaymentDate = thresholdDate && monthlyDate
      ? (thresholdDate <= monthlyDate ? thresholdDate : monthlyDate)
      : thresholdDate || monthlyDate;
    const projectedPaymentReason = !projectedPaymentDate
      ? null
      : projectedPaymentDate === thresholdDate
        ? "threshold" as const
        : "monthly_billing" as const;
    const healthStatus = billingModel === "threshold"
      ? live?.apiBalance == null
        ? "unknown" as const
        : live.accountStatus === 3 || live.accountStatus === 9
          ? "critical" as const
          : live.accountStatus === 8
            ? "warning" as const
            : projectionReady
              ? calculateHealth({
                  remainingAmount,
                  estimatedDays,
                  minimumBalance: config?.minimumBalance || 0,
                  warningDays: config?.warningDays || 3,
                  criticalDays: config?.criticalDays || 1,
                  configured: true,
                })
              : live.accountStatus === 1
                ? "safe" as const
                : "unknown" as const
      : calculateHealth({
          remainingAmount,
          estimatedDays,
          minimumBalance: config?.minimumBalance || 0,
          warningDays: config?.warningDays || 3,
          criticalDays: config?.criticalDays || 1,
          configured: monitoringReady,
        });

    return {
      accountId,
      accountName: live?.name || config?.adAccountName || accountId,
      businessManagerId: live?.businessId || config?.businessManagerId || null,
      businessManagerName: live?.businessName || config?.businessManagerName || "Tanpa BM",
      accountStatus: live?.accountStatus ?? null,
      currency: live?.currency || "IDR",
      isPrepayAccount: live?.isPrepayAccount ?? null,
      apiBalance: live?.apiBalance ?? null,
      apiAmountSpent: live?.apiAmountSpent ?? null,
      apiSpendCap: live?.apiSpendCap ?? null,
      apiStoredBalance: live?.apiStoredBalance ?? null,
      spendLast7Days: live?.spendLast7Days || 0,
      averageDailySpend,
      spendSinceTracking,
      topupTotal,
      lastTopup: relevantTopups[0]
        ? {
            id: relevantTopups[0].id,
            date: relevantTopups[0].topup_date,
            amount: toNumber(relevantTopups[0].amount),
            provider: relevantTopups[0].provider || "",
          }
        : null,
      remainingAmount,
      estimatedDays,
      projectedPaymentDate,
      projectedPaymentReason,
      healthStatus,
      balanceSource,
      billingModel,
      monitoringReady,
      projectionReady,
      liveError: live?.error || providerError,
      config,
    };
  });

  const summary = accounts.reduce(
    (acc, account) => {
      if (account.healthStatus === "critical") acc.critical += 1;
      if (account.healthStatus === "warning") acc.warning += 1;
      if (account.healthStatus === "safe") acc.safe += 1;
      if (account.healthStatus === "unconfigured") acc.unconfigured += 1;
      if (account.remainingAmount !== null) acc.totalRemaining += account.remainingAmount;
      acc.spendLast7Days += account.spendLast7Days;
      return acc;
    },
    { safe: 0, warning: 0, critical: 0, unconfigured: 0, totalRemaining: 0, spendLast7Days: 0 },
  );

  const value = {
    generatedAt: new Date().toISOString(),
    source: "meta-billing-monitor",
    cacheStatus: "miss",
    providerError,
    accounts,
    summary,
  };
  dashboardCache = { expiresAt: Date.now() + CACHE_TTL_MS, value };
  return value;
}

export function registerMetaBillingRoutes(app: Hono, deps: Dependencies) {
  app.get("/make-server-f781cd00/meta/billing/dashboard", async (c) => {
    try {
      const auth = await deps.requireAuthorizedRequester(c, [VIEW_PERMISSION]);
      if (auth.response) return auth.response;
      const force = ["1", "true"].includes(String(c.req.query("fresh") || "").toLowerCase());
      c.header("Cache-Control", "private, no-store, max-age=0");
      return c.json(await buildDashboard(deps, force));
    } catch (error) {
      console.error("Meta billing dashboard error:", error);
      return c.json({ error: error instanceof Error ? error.message : "Gagal membaca saldo Meta." }, 500);
    }
  });

  app.post("/make-server-f781cd00/meta/billing/sync", async (c) => {
    try {
      const auth = await deps.requireAuthorizedRequester(c, [VIEW_PERMISSION]);
      if (auth.response) return auth.response;
      const dashboard = await buildDashboard(deps, true);
      const snapshots = dashboard.accounts
        .filter((account: any) => account.monitoringReady)
        .map((account: any) => ({
          ad_account_id: account.accountId,
          ad_account_name: account.accountName,
          business_manager_id: account.businessManagerId,
          business_manager_name: account.businessManagerName,
          billing_model: account.billingModel,
          currency: account.currency,
          captured_at: dashboard.generatedAt,
          source: account.balanceSource === "unconfigured" ? "meta_api" : account.balanceSource,
          api_balance: account.apiBalance,
          api_amount_spent: account.apiAmountSpent,
          api_spend_cap: account.apiSpendCap,
          spend_last_7_days: account.spendLast7Days,
          average_daily_spend: account.averageDailySpend,
          remaining_amount: account.remainingAmount,
          estimated_days: account.estimatedDays,
          health_status: account.healthStatus,
          error_message: account.liveError,
        }));
      if (snapshots.length > 0) {
        const { error } = await deps.supabase.from("meta_billing_snapshots").insert(snapshots);
        if (error) throw new Error(error.message);
      }
      return c.json({ ...dashboard, snapshotCount: snapshots.length });
    } catch (error) {
      console.error("Meta billing sync error:", error);
      return c.json({ error: error instanceof Error ? error.message : "Gagal sinkron saldo Meta." }, 500);
    }
  });

  app.post("/make-server-f781cd00/meta/billing/configs/:accountId", async (c) => {
    try {
      const auth = await deps.requireAuthorizedRequester(c, [MANAGE_PERMISSION]);
      if (auth.response) return auth.response;
      const accountId = normalizeAccountId(c.req.param("accountId"));
      if (!/^\d+$/.test(accountId)) return c.json({ error: "ID akun Meta tidak valid." }, 400);
      const body = await c.req.json().catch(() => ({}));
      const billingModel = ["spend_cap", "prepaid_third_party"].includes(body.billingModel)
        ? body.billingModel
        : "threshold";
      const balanceSource = body.balanceSource === "ledger" ? "ledger" : "meta_api";
      const trackingStartedAt = String(body.trackingStartedAt || "").trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(trackingStartedAt)) {
        return c.json({ error: "Tanggal mulai pelacakan wajib diisi." }, 400);
      }
      const payload = {
        ad_account_id: accountId,
        ad_account_name: String(body.adAccountName || "").trim(),
        business_manager_id: String(body.businessManagerId || "").trim() || null,
        business_manager_name: String(body.businessManagerName || "").trim(),
        billing_model: billingModel,
        balance_source: billingModel === "threshold" || billingModel === "spend_cap" ? "meta_api" : balanceSource,
        billing_threshold: Math.max(0, toNumber(body.billingThreshold)),
        billing_day: body.billingDay == null || body.billingDay === ""
          ? null
          : Math.min(31, Math.max(1, Math.trunc(toNumber(body.billingDay)))),
        opening_balance: Math.max(0, toNumber(body.openingBalance)),
        tracking_started_at: trackingStartedAt,
        minimum_balance: Math.max(0, toNumber(body.minimumBalance)),
        warning_days: Math.max(0, toNumber(body.warningDays || 3)),
        critical_days: Math.max(0, toNumber(body.criticalDays || 1)),
        enabled: body.enabled !== false,
        notes: String(body.notes || "").trim(),
        updated_by: auth.requester?.authUser.id || null,
      };
      const { data, error } = await deps.supabase
        .from("meta_billing_configs")
        .upsert(
          { ...payload, created_by: auth.requester?.authUser.id || null },
          { onConflict: "ad_account_id" },
        )
        .select("*")
        .single();
      if (error) throw new Error(error.message);
      dashboardCache = null;
      return c.json({ config: mapConfig(data) });
    } catch (error) {
      console.error("Meta billing config save error:", error);
      return c.json({ error: error instanceof Error ? error.message : "Gagal menyimpan konfigurasi." }, 500);
    }
  });

  app.post("/make-server-f781cd00/meta/billing/topups", async (c) => {
    try {
      const auth = await deps.requireAuthorizedRequester(c, [MANAGE_PERMISSION]);
      if (auth.response) return auth.response;
      const body = await c.req.json().catch(() => ({}));
      const accountId = normalizeAccountId(body.adAccountId);
      const amount = toNumber(body.amount);
      const topupDate = String(body.topupDate || "").trim();
      if (!/^\d+$/.test(accountId) || !/^\d{4}-\d{2}-\d{2}$/.test(topupDate) || amount <= 0) {
        return c.json({ error: "Akun, tanggal, dan nominal top-up wajib valid." }, 400);
      }
      const { data, error } = await deps.supabase
        .from("meta_balance_topups")
        .insert({
          ad_account_id: accountId,
          topup_date: topupDate,
          amount,
          provider: String(body.provider || "").trim(),
          reference: String(body.reference || "").trim(),
          notes: String(body.notes || "").trim(),
          created_by: auth.requester?.authUser.id || null,
          created_by_name: auth.requester?.actorName || "",
        })
        .select("*")
        .single();
      if (error) throw new Error(error.message);
      dashboardCache = null;
      return c.json({ topup: data }, 201);
    } catch (error) {
      console.error("Meta balance top-up error:", error);
      return c.json({ error: error instanceof Error ? error.message : "Gagal mencatat top-up." }, 500);
    }
  });

  app.get("/make-server-f781cd00/meta/billing/history/:accountId", async (c) => {
    try {
      const auth = await deps.requireAuthorizedRequester(c, [VIEW_PERMISSION]);
      if (auth.response) return auth.response;
      const accountId = normalizeAccountId(c.req.param("accountId"));
      const [snapshotResult, topupResult] = await Promise.all([
        deps.supabase
          .from("meta_billing_snapshots")
          .select("*")
          .eq("ad_account_id", accountId)
          .order("captured_at", { ascending: false })
          .limit(120),
        deps.supabase
          .from("meta_balance_topups")
          .select("*")
          .eq("ad_account_id", accountId)
          .order("topup_date", { ascending: false })
          .limit(120),
      ]);
      if (snapshotResult.error) throw new Error(snapshotResult.error.message);
      if (topupResult.error) throw new Error(topupResult.error.message);
      return c.json({ snapshots: snapshotResult.data || [], topups: topupResult.data || [] });
    } catch (error) {
      console.error("Meta billing history error:", error);
      return c.json({ error: error instanceof Error ? error.message : "Gagal membaca riwayat saldo." }, 500);
    }
  });
}
