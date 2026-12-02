import { Hono } from "npm:hono";
import { createClient } from "npm:@supabase/supabase-js@2";
import { getRequesterAccessContext } from "./requester_access.ts";

const app = new Hono();
app.options("/*", () => new Response(null, { status: 204 }));

const DEFAULT_TIERS = [
  { min: 100000, max: null, rate: 1, minExclusive: false, maxInclusive: false },
  { min: 80000, max: 100000, rate: 2, minExclusive: false, maxInclusive: false },
  { min: 60000, max: 80000, rate: 3, minExclusive: false, maxInclusive: false },
  { min: 30000, max: 60000, rate: 4, minExclusive: true, maxInclusive: false },
  { min: 0, max: 30000, rate: 5, minExclusive: false, maxInclusive: true },
];

const createAdminClient = () => createClient(
  Deno.env.get("SUPABASE_URL") || "",
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "",
);

const toDate = (value: unknown) => /^\d{4}-\d{2}-\d{2}$/.test(String(value || "")) ? String(value) : "";
const toAmount = (value: unknown) => Math.max(0, Number(value) || 0);
const toText = (value: unknown) => String(value || "").trim();
const roundMoney = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
const errorMessage = (error: unknown, fallback: string) => {
  if (error instanceof Error) return error.message;
  if (error && typeof error === "object" && "message" in error && typeof (error as any).message === "string") {
    return (error as any).message;
  }
  return fallback;
};
const fetchAllPages = async <T,>(loadPage: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: any }>) => {
  const rows: T[] = [];
  const pageSize = 1000;
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await loadPage(from, from + pageSize - 1);
    if (error) throw error;
    const page = data || [];
    rows.push(...page);
    if (page.length < pageSize) return rows;
  }
};
const addDays = (dateKey: string, days: number) => {
  const date = new Date(`${dateKey}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};
const getPeriodForDate = (dateKey: string) => {
  const date = new Date(`${dateKey}T00:00:00Z`);
  const start = new Date(Date.UTC(
    date.getUTCFullYear(),
    date.getUTCDate() >= 28 ? date.getUTCMonth() : date.getUTCMonth() - 1,
    28,
  ));
  const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 27));
  return { start: start.toISOString().slice(0, 10), end: end.toISOString().slice(0, 10) };
};
const getTierRate = (cpr: number, tiers: any[]) => {
  if (!Number.isFinite(cpr) || cpr < 0) return 0;
  return Number((tiers || DEFAULT_TIERS).find((tier) => {
    const min = Number(tier.min) || 0;
    const max = tier.max === null || tier.max === undefined ? null : Number(tier.max);
    const minOk = tier.minExclusive ? cpr > min : cpr >= min;
    const maxOk = max === null ? true : tier.maxInclusive ? cpr <= max : cpr < max;
    return minOk && maxOk;
  })?.rate || 0);
};

async function requireOwner(req: Request) {
  const requester = await getRequesterAccessContext(req.headers);
  if (!requester) return { requester: null, response: { error: "Session login tidak valid.", status: 401 as const } };
  if (!requester.isOwner || requester.role !== "Owner") {
    return { requester, response: { error: "Fitur Komisi Internal hanya dapat diakses Owner.", status: 403 as const } };
  }
  return { requester, response: null };
}

function normalizeAgreement(input: any) {
  const tiers = Array.isArray(input?.aditTiers || input?.adit_tiers) && (input.aditTiers || input.adit_tiers).length
    ? (input.aditTiers || input.adit_tiers)
    : DEFAULT_TIERS;
  return {
    id: toText(input?.id),
    effectiveFrom: toDate(input?.effectiveFrom || input?.effective_from),
    effectiveTo: toDate(input?.effectiveTo || input?.effective_to) || null,
    avitUserId: toText(input?.avitUserId || input?.avit_user_id),
    nidaUserId: toText(input?.nidaUserId || input?.nida_user_id),
    aditAdvertiserId: toText(input?.aditAdvertiserId || input?.adit_advertiser_id),
    avitRate: toAmount(input?.avitRate ?? input?.avit_rate ?? 2),
    nidaRate: toAmount(input?.nidaRate ?? input?.nida_rate ?? 1),
    aditTiers: tiers,
  };
}

async function loadAgreement(supabase: ReturnType<typeof createAdminClient>, dateKey: string) {
  const { data, error } = await supabase
    .from("internal_commission_agreements")
    .select("*")
    .eq("status", "active")
    .lte("effective_from", dateKey)
    .or(`effective_to.is.null,effective_to.gte.${dateKey}`)
    .order("effective_from", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data ? normalizeAgreement(data) : null;
}

async function resolveNames(supabase: ReturnType<typeof createAdminClient>, agreement: ReturnType<typeof normalizeAgreement>) {
  const ids = [agreement.avitUserId, agreement.nidaUserId, agreement.aditAdvertiserId].filter(Boolean);
  if (!ids.length) return new Map<string, string>();
  const { data, error } = await supabase.from("profiles").select("id,name").in("id", ids);
  if (error) throw error;
  return new Map((data || []).map((item: any) => [String(item.id), String(item.name || "")]));
}

async function periodCpr(
  supabase: ReturnType<typeof createAdminClient>,
  start: string,
  end: string,
  advertiserId: string,
  tiers: any[],
) {
  const { data: locked } = await supabase
    .from("internal_commission_runs")
    .select("metrics")
    .eq("period_start", start)
    .eq("period_end", end)
    .in("status", ["locked", "paid"])
    .maybeSingle();
  const lockedRate = Number((locked?.metrics as any)?.aditRate);
  if (Number.isFinite(lockedRate)) return lockedRate;

  const [deals, ads] = await Promise.all([
    fetchAllPages<any>((from, to) => supabase.from("orders").select("id").gte("lead_date", start).lte("lead_date", end).eq("advertiser_id", advertiserId).range(from, to)),
    fetchAllPages<any>((from, to) => supabase.from("daily_ads").select("amount_spent").gte("date", start).lte("date", end).eq("advertiser_id", advertiserId).range(from, to)),
  ]);
  const spend = (ads || []).reduce((sum: number, row: any) => sum + toAmount(row.amount_spent), 0);
  const dealCount = (deals || []).length;
  return dealCount ? getTierRate(spend / dealCount, tiers) : 0;
}

async function calculateRun(
  supabase: ReturnType<typeof createAdminClient>,
  periodStart: string,
  periodEnd: string,
  agreement: ReturnType<typeof normalizeAgreement>,
  includeReconciliation = true,
) {
  const names = await resolveNames(supabase, agreement);
  const [orders, ads, settlements] = await Promise.all([
    fetchAllPages<any>((from, to) => supabase.from("orders")
      .select("id,lead_date,finished_at,status,advertiser_id,income,price,customer_name")
      .gte("lead_date", periodStart).lte("lead_date", periodEnd).range(from, to)),
    fetchAllPages<any>((from, to) => supabase.from("daily_ads")
      .select("amount_spent,ppn_amount,fee_amount")
      .gte("date", periodStart).lte("date", periodEnd)
      .eq("advertiser_id", agreement.aditAdvertiserId).range(from, to)),
    fetchAllPages<any>((from, to) => supabase.from("internal_commission_settlements").select("recipient_key,order_id").range(from, to)),
  ]);

  const settled = new Set((settlements || []).map((item: any) => `${item.recipient_key}:${item.order_id}`));
  const periodOrders = orders || [];
  const eligible = periodOrders.filter((order: any) => order.status === "done");
  const aditDeals = periodOrders.filter((order: any) => String(order.advertiser_id || "") === agreement.aditAdvertiserId);
  const aditDone = aditDeals.filter((order: any) => order.status === "done");
  const eligibleRevenue = eligible.reduce((sum: number, order: any) => sum + toAmount(order.income || order.price), 0);
  const pendingRevenue = periodOrders.filter((order: any) => !["done", "cancelled"].includes(order.status))
    .reduce((sum: number, order: any) => sum + toAmount(order.income || order.price), 0);
  const aditRevenue = aditDone.reduce((sum: number, order: any) => sum + toAmount(order.income || order.price), 0);
  const aditSpendDashboard = (ads || []).reduce((sum: number, ad: any) => sum + toAmount(ad.amount_spent), 0);
  const aditSpendTotal = (ads || []).reduce((sum: number, ad: any) =>
    sum + toAmount(ad.amount_spent) + toAmount(ad.ppn_amount) + toAmount(ad.fee_amount), 0);
  const aditDealCount = aditDeals.length;
  const aditCprDeal = aditDealCount ? aditSpendDashboard / aditDealCount : 0;
  const aditRate = aditDealCount ? getTierRate(aditCprDeal, agreement.aditTiers) : 0;
  const items: any[] = [];

  const addItem = (recipientKey: string, recipientUserId: string, recipientName: string, order: any, rate: number, itemKind = "base", sourcePeriod = { start: periodStart, end: periodEnd }) => {
    if (settled.has(`${recipientKey}:${order.id}`)) return;
    const basisAmount = toAmount(order.income || order.price);
    items.push({
      recipientKey, recipientUserId, recipientName, orderId: String(order.id), itemKind,
      sourcePeriodStart: sourcePeriod.start, sourcePeriodEnd: sourcePeriod.end,
      leadDate: String(order.lead_date).slice(0, 10), completedDate: String(order.finished_at || "").slice(0, 10),
      advertiserId: String(order.advertiser_id || ""), orderStatus: String(order.status || ""),
      basisAmount, rate, commissionAmount: roundMoney(basisAmount * rate / 100),
      calculationBasis: recipientKey === "adit" ? "Omset selesai atribusi Adit × tier CPR Deal" : "Seluruh omset selesai × rate akad",
    });
  };

  eligible.forEach((order: any) => {
    addItem("avit", agreement.avitUserId, names.get(agreement.avitUserId) || "Avit", order, agreement.avitRate);
    addItem("nida", agreement.nidaUserId, names.get(agreement.nidaUserId) || "Nida", order, agreement.nidaRate);
    if (String(order.advertiser_id || "") === agreement.aditAdvertiserId) {
      addItem("adit", agreement.aditAdvertiserId, names.get(agreement.aditAdvertiserId) || "Adit Pramuji", order, aditRate);
    }
  });

  const historyFloor = addDays(periodStart, -366);
  const lateOrders = includeReconciliation
    ? await fetchAllPages<any>((from, to) => supabase.from("orders")
      .select("id,lead_date,finished_at,status,advertiser_id,income,price")
      .gte("lead_date", historyFloor).lt("lead_date", periodStart)
      .eq("status", "done").gte("finished_at", `${periodStart}T00:00:00`).lt("finished_at", `${addDays(periodEnd, 1)}T00:00:00`).range(from, to))
    : [];

  const rateBySourcePeriod = new Map<string, number>();
  for (const order of lateOrders || []) {
    const sourcePeriod = getPeriodForDate(String(order.lead_date).slice(0, 10));
    addItem("avit", agreement.avitUserId, names.get(agreement.avitUserId) || "Avit", order, agreement.avitRate, "reconciliation", sourcePeriod);
    addItem("nida", agreement.nidaUserId, names.get(agreement.nidaUserId) || "Nida", order, agreement.nidaRate, "reconciliation", sourcePeriod);
    if (String(order.advertiser_id || "") === agreement.aditAdvertiserId) {
      const key = `${sourcePeriod.start}:${sourcePeriod.end}`;
      if (!rateBySourcePeriod.has(key)) {
        rateBySourcePeriod.set(key, await periodCpr(supabase, sourcePeriod.start, sourcePeriod.end, agreement.aditAdvertiserId, agreement.aditTiers));
      }
      addItem("adit", agreement.aditAdvertiserId, names.get(agreement.aditAdvertiserId) || "Adit Pramuji", order, rateBySourcePeriod.get(key) || 0, "reconciliation", sourcePeriod);
    }
  }

  const baseTotal = roundMoney(items.filter((item) => item.itemKind === "base").reduce((sum, item) => sum + item.commissionAmount, 0));
  const reconciliationTotal = roundMoney(items.filter((item) => item.itemKind === "reconciliation").reduce((sum, item) => sum + item.commissionAmount, 0));
  return {
    sourceSnapshotAt: new Date().toISOString(), agreement, items, baseTotal, reconciliationTotal,
    orderRows: periodOrders.map((order: any) => ({
      id: String(order.id),
      leadDate: String(order.lead_date || '').slice(0, 10),
      customerName: String(order.customer_name || ''),
      advertiserId: String(order.advertiser_id || ''),
      status: String(order.status || ''),
      revenue: toAmount(order.income || order.price),
    })),
    metrics: {
      eligibleRevenue, pendingRevenue, eligibleOrderCount: eligible.length,
      pendingOrderCount: periodOrders.filter((order: any) => !["done", "cancelled"].includes(order.status)).length,
      cancelledOrderCount: periodOrders.filter((order: any) => order.status === "cancelled").length,
      unattributedOrderCount: eligible.filter((order: any) => !order.advertiser_id).length,
      aditRevenue, aditSpendDashboard, aditSpendTotal, aditDealCount, aditCprDeal, aditRate,
      lateOrderCount: new Set(items.filter((item) => item.itemKind === "reconciliation").map((item) => item.orderId)).size,
    },
  };
}

app.get("/history", async (c) => {
  try {
    const auth = await requireOwner(c.req.raw);
    if (auth.response) return c.json({ error: auth.response.error }, auth.response.status);
    const requestedLimit = Math.floor(Number(c.req.query("limit")) || 24);
    const limit = Math.min(60, Math.max(1, requestedLimit));
    const supabase = createAdminClient();
    const { data, error } = await supabase
      .from("internal_commission_runs")
      .select("id,period_start,period_end,status,source_snapshot_at,metrics,base_commission_total,reconciliation_total,grand_total,calculated_by_name,locked_at,locked_by_name,paid_at,paid_by_name,created_at,updated_at")
      .order("period_start", { ascending: false })
      .limit(limit);
    if (error) throw error;
    return c.json({ runs: data || [] });
  } catch (error) {
    console.error("[InternalCommission] history failed", error);
    return c.json({ error: errorMessage(error, "Gagal memuat riwayat komisi.") }, 500);
  }
});

app.get("/data", async (c) => {
  try {
    const auth = await requireOwner(c.req.raw);
    if (auth.response) return c.json({ error: auth.response.error }, auth.response.status);
    const supabase = createAdminClient();
    const periodStart = toDate(c.req.query("periodStart"));
    const periodEnd = toDate(c.req.query("periodEnd"));
    if (!periodStart || !periodEnd) return c.json({ error: "Periode tidak valid." }, 400);
    const [agreement, runResult] = await Promise.all([
      loadAgreement(supabase, periodStart),
      supabase.from("internal_commission_runs").select("*").eq("period_start", periodStart).eq("period_end", periodEnd).maybeSingle(),
    ]);
    if (runResult.error) throw runResult.error;
    const run = runResult.data;
    const [items, events] = run ? await Promise.all([
      fetchAllPages<any>((from, to) => supabase.from("internal_commission_run_items").select("*").eq("run_id", run.id).order("recipient_key").range(from, to)),
      fetchAllPages<any>((from, to) => supabase.from("internal_commission_run_events").select("*").eq("run_id", run.id).order("created_at", { ascending: false }).range(from, to)),
    ]) : [[], []];
    const calculation = !run && agreement
      ? await calculateRun(supabase, periodStart, periodEnd, agreement, false)
      : null;
    const preview = calculation ? {
      sourceSnapshotAt: calculation.sourceSnapshotAt,
      metrics: calculation.metrics,
      baseTotal: calculation.baseTotal,
      reconciliationTotal: calculation.reconciliationTotal,
      grandTotal: calculation.baseTotal + calculation.reconciliationTotal,
      recipientTotals: calculation.items.reduce((totals: Record<string, number>, item: any) => {
        totals[item.recipientKey] = roundMoney((totals[item.recipientKey] || 0) + item.commissionAmount);
        return totals;
      }, {}),
      orders: calculation.orderRows,
    } : null;
    return c.json({ agreement, run, items, events, preview });
  } catch (error) {
    console.error("[InternalCommission] data failed", error);
    return c.json({ error: errorMessage(error, "Gagal memuat komisi.") }, 500);
  }
});

app.put("/agreement", async (c) => {
  try {
    const auth = await requireOwner(c.req.raw);
    if (auth.response || !auth.requester) return c.json({ error: auth.response?.error || "Forbidden" }, auth.response?.status || 403);
    const agreement = normalizeAgreement(await c.req.json());
    if (!agreement.effectiveFrom || !agreement.avitUserId || !agreement.nidaUserId || !agreement.aditAdvertiserId) {
      return c.json({ error: "Penerima dan tanggal berlaku akad wajib lengkap." }, 400);
    }
    const supabase = createAdminClient();
    const payload = {
      effective_from: agreement.effectiveFrom, effective_to: agreement.effectiveTo,
      avit_user_id: agreement.avitUserId, nida_user_id: agreement.nidaUserId,
      adit_advertiser_id: agreement.aditAdvertiserId, avit_rate: agreement.avitRate,
      nida_rate: agreement.nidaRate, adit_tiers: agreement.aditTiers, status: "active",
      updated_by: auth.requester.authUser.id, updated_by_name: auth.requester.actorName,
      created_by: auth.requester.authUser.id, created_by_name: auth.requester.actorName,
    };
    const { data, error } = await supabase.from("internal_commission_agreements")
      .upsert(payload, { onConflict: "effective_from" }).select("*").single();
    if (error) throw error;
    return c.json({ agreement: normalizeAgreement(data) });
  } catch (error) {
    return c.json({ error: errorMessage(error, "Gagal menyimpan akad.") }, 500);
  }
});

app.post("/runs/calculate", async (c) => {
  try {
    const auth = await requireOwner(c.req.raw);
    if (auth.response || !auth.requester) return c.json({ error: auth.response?.error || "Forbidden" }, auth.response?.status || 403);
    const body = await c.req.json();
    const periodStart = toDate(body?.periodStart);
    const periodEnd = toDate(body?.periodEnd);
    if (!periodStart || !periodEnd || periodEnd < periodStart) return c.json({ error: "Periode tidak valid." }, 400);
    const supabase = createAdminClient();
    const agreement = await loadAgreement(supabase, periodStart);
    if (!agreement) return c.json({ error: "Akad aktif belum disimpan untuk periode ini." }, 409);
    const calculation = await calculateRun(supabase, periodStart, periodEnd, agreement);
    const { data: runId, error: rpcError } = await supabase.rpc("fn_internal_commission_save_draft", {
      p_period_start: periodStart, p_period_end: periodEnd,
      p_source_snapshot_at: calculation.sourceSnapshotAt,
      p_agreement_snapshot: calculation.agreement, p_metrics: calculation.metrics,
      p_items: calculation.items, p_base_total: calculation.baseTotal,
      p_reconciliation_total: calculation.reconciliationTotal, p_notes: toText(body?.notes),
      p_actor_id: auth.requester.authUser.id, p_actor_name: auth.requester.actorName,
    });
    if (rpcError) throw rpcError;
    const { data: run, error: runError } = await supabase.from("internal_commission_runs").select("*").eq("id", runId).single();
    if (runError) throw runError;
    return c.json({ run, calculation });
  } catch (error) {
    console.error("[InternalCommission] calculate failed", error);
    return c.json({ error: errorMessage(error, "Gagal menghitung snapshot.") }, 500);
  }
});

app.post("/runs/:runId/transition", async (c) => {
  try {
    const auth = await requireOwner(c.req.raw);
    if (auth.response || !auth.requester) return c.json({ error: auth.response?.error || "Forbidden" }, auth.response?.status || 403);
    const action = toText((await c.req.json())?.action);
    if (!["review", "reopen", "lock", "paid"].includes(action)) return c.json({ error: "Aksi tidak valid." }, 400);
    const supabase = createAdminClient();
    const { data, error } = await supabase.rpc("fn_internal_commission_transition", {
      p_run_id: c.req.param("runId"), p_action: action,
      p_actor_id: auth.requester.authUser.id, p_actor_name: auth.requester.actorName, p_note: "",
    });
    if (error) throw error;
    return c.json({ run: data });
  } catch (error) {
    return c.json({ error: errorMessage(error, "Gagal mengubah status.") }, 500);
  }
});

export default app;
