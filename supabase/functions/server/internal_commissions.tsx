import { paymentError, sameCommissionDeltas } from "./commission_payments.ts";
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

function calculateAggregatePeriod(
  historicalOrders: any[],
  historicalAds: any[],
  start: string,
  end: string,
  agreement: ReturnType<typeof normalizeAgreement>,
  recognizedBeforeOrOn: string,
) {
  const orders = historicalOrders.filter((order: any) => order.lead_date >= start && order.lead_date <= end);
  const ads = historicalAds.filter((ad: any) =>
    ad.date >= start && ad.date <= end && String(ad.advertiser_id || "") === agreement.aditAdvertiserId
  );
  const cutoffTime = Date.parse(`${addDays(recognizedBeforeOrOn, 1)}T00:00:00+07:00`);
  const eligible = (orders || []).filter((order: any) => {
    if (order.status !== "done") return false;
    if (!order.finished_at) return true;
    const finishedTime = Date.parse(String(order.finished_at));
    return Number.isFinite(finishedTime) && finishedTime < cutoffTime;
  });
  const aditDeals = (orders || []).filter((order: any) =>
    String(order.advertiser_id || "") === agreement.aditAdvertiserId
  );
  const aditDone = eligible.filter((order: any) =>
    String(order.advertiser_id || "") === agreement.aditAdvertiserId
  );
  const eligibleRevenue = eligible.reduce((sum: number, order: any) => sum + toAmount(order.income || order.price), 0);
  const aditRevenue = aditDone.reduce((sum: number, order: any) => sum + toAmount(order.income || order.price), 0);
  const aditSpendDashboard = (ads || []).reduce((sum: number, ad: any) => sum + toAmount(ad.amount_spent), 0);
  const aditDealCount = aditDeals.length;
  const aditCprDeal = aditDealCount ? aditSpendDashboard / aditDealCount : 0;
  const aditRate = aditDealCount ? getTierRate(aditCprDeal, agreement.aditTiers) : 0;
  const avitCommission = roundMoney(eligibleRevenue * agreement.avitRate / 100);
  const nidaCommission = roundMoney(eligibleRevenue * agreement.nidaRate / 100);
  const aditCommission = roundMoney(aditRevenue * aditRate / 100);
  return {
    eligibleRevenue: roundMoney(eligibleRevenue), eligibleOrderCount: eligible.length,
    aditRevenue: roundMoney(aditRevenue), aditSpendDashboard: roundMoney(aditSpendDashboard),
    aditDealCount, aditCprDeal: roundMoney(aditCprDeal), aditRate,
    avitCommission, nidaCommission, aditCommission,
    totalCommission: roundMoney(avitCommission + nidaCommission + aditCommission),
  };
}

const emptyAggregate = () => ({
  eligibleRevenue: 0, eligibleOrderCount: 0, aditRevenue: 0, aditSpendDashboard: 0,
  aditDealCount: 0, aditCprDeal: 0, aditRate: 0, avitCommission: 0,
  nidaCommission: 0, aditCommission: 0, totalCommission: 0,
});

const aggregateDelta = (locked: any, updated: any) => ({
  eligibleRevenue: roundMoney(updated.eligibleRevenue - locked.eligibleRevenue),
  eligibleOrderCount: updated.eligibleOrderCount - locked.eligibleOrderCount,
  aditRevenue: roundMoney(updated.aditRevenue - locked.aditRevenue),
  aditSpendDashboard: roundMoney(updated.aditSpendDashboard - locked.aditSpendDashboard),
  aditDealCount: updated.aditDealCount - locked.aditDealCount,
  aditCprDeal: roundMoney(updated.aditCprDeal - locked.aditCprDeal),
  aditRate: roundMoney(updated.aditRate - locked.aditRate),
  avitCommission: roundMoney(updated.avitCommission - locked.avitCommission),
  nidaCommission: roundMoney(updated.nidaCommission - locked.nidaCommission),
  aditCommission: roundMoney(updated.aditCommission - locked.aditCommission),
  totalCommission: roundMoney(updated.totalCommission - locked.totalCommission),
});

async function buildAggregateReconciliationGroups(
  supabase: ReturnType<typeof createAdminClient>,
  currentPeriodStart: string,
  currentPeriodEnd: string,
  decisions: Array<any> = [],
) {
  // Start from the earliest locked period, including late completions beyond 550 days.
  const priorRuns = await fetchAllPages<any>((from, to) => supabase
    .from("internal_commission_runs")
    .select("id,period_start,period_end,status,source_snapshot_at,agreement_snapshot,metrics,locked_at")
    .lt("period_start", currentPeriodStart)
    .in("status", ["locked", "paid"])
    .order("period_start", { ascending: true }).order("id", { ascending: true }).range(from, to));
  if (!priorRuns.length) return [];

  const runIds = priorRuns.map((run: any) => run.id);
  const agreementByPeriod = new Map(priorRuns.map((run: any) => [
    String(run.period_start), normalizeAgreement(run.agreement_snapshot || {}),
  ]));
  const recipientIds = [...new Set([...agreementByPeriod.values()].flatMap((agreement: any) => [
    agreement.avitUserId, agreement.nidaUserId, agreement.aditAdvertiserId,
  ]).filter(Boolean))];
  const earliestPeriodStart = String(priorRuns[0].period_start);
  const [recognizedItems, historicalOrders, historicalAds, profileResult] = await Promise.all([
    fetchAllPages<any>((from, to) => supabase
      .from("internal_commission_run_items")
      .select("run_id,recipient_key,source_period_start,source_period_end,basis_amount,commission_amount")
      .in("run_id", runIds).order("id", { ascending: true }).range(from, to)),
    fetchAllPages<any>((from, to) => supabase.from("orders")
      .select("id,lead_date,finished_at,status,advertiser_id,income,price")
      .gte("lead_date", earliestPeriodStart).lt("lead_date", currentPeriodStart).order("id", { ascending: true }).range(from, to)),
    fetchAllPages<any>((from, to) => supabase.from("daily_ads")
      .select("date,advertiser_id,amount_spent")
      .gte("date", earliestPeriodStart).lt("date", currentPeriodStart).order("id", { ascending: true }).range(from, to)),
    recipientIds.length
      ? supabase.from("profiles").select("id,name").in("id", recipientIds)
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (profileResult.error) throw profileResult.error;
  const names = new Map((profileResult.data || []).map((item: any) => [String(item.id), String(item.name || "")]));
  const decisionByPeriod = new Map(decisions.map((item: any) => [toDate(item?.sourcePeriodStart), item]));
  const sourceRunByPeriod = new Map<string, any>();
  for (const run of priorRuns) sourceRunByPeriod.set(String(run.period_start), run);

  const recognizedByPeriod = new Map<string, any>();
  for (const item of recognizedItems) {
    const key = String(item.source_period_start);
    const totals = recognizedByPeriod.get(key) || {
      eligibleRevenue: 0, aditRevenue: 0, avitCommission: 0, nidaCommission: 0, aditCommission: 0,
    };
    const recipient = String(item.recipient_key);
    if (recipient === "avit") {
      totals.eligibleRevenue += toAmount(item.basis_amount);
      totals.avitCommission += toAmount(item.commission_amount);
    } else if (recipient === "nida") {
      totals.nidaCommission += toAmount(item.commission_amount);
    } else if (recipient === "adit") {
      totals.aditRevenue += toAmount(item.basis_amount);
      totals.aditCommission += toAmount(item.commission_amount);
    }
    recognizedByPeriod.set(key, totals);
  }

  const latestOperationalBySource = new Map<string, any>();
  for (const run of priorRuns) {
    for (const group of Array.isArray(run?.metrics?.reconciliationGroups) ? run.metrics.reconciliationGroups : []) {
      if (group?.decision === "include" && group?.sourcePeriodStart && group?.updated) {
        latestOperationalBySource.set(String(group.sourcePeriodStart), group.updated);
      }
    }
  }

  const groups: any[] = [];
  for (const [sourceStart, sourceRun] of sourceRunByPeriod) {
    const sourceEnd = String(sourceRun.period_end);
    const agreement = agreementByPeriod.get(sourceStart) as ReturnType<typeof normalizeAgreement>;
    if (!agreement.avitUserId || !agreement.nidaUserId || !agreement.aditAdvertiserId) continue;
    const updated = calculateAggregatePeriod(historicalOrders, historicalAds, sourceStart, sourceEnd, agreement, currentPeriodEnd);
    const recognized = recognizedByPeriod.get(sourceStart) || {};
    const lastOperational = latestOperationalBySource.get(sourceStart) || sourceRun.metrics || {};
    const locked = {
      ...emptyAggregate(),
      eligibleRevenue: roundMoney(recognized.eligibleRevenue || 0),
      eligibleOrderCount: Number(lastOperational.eligibleOrderCount || 0),
      aditRevenue: roundMoney(recognized.aditRevenue || 0),
      aditSpendDashboard: toAmount(lastOperational.aditSpendDashboard),
      aditDealCount: Number(lastOperational.aditDealCount || 0),
      aditCprDeal: toAmount(lastOperational.aditCprDeal),
      aditRate: toAmount(lastOperational.aditRate),
      avitCommission: roundMoney(recognized.avitCommission || 0),
      nidaCommission: roundMoney(recognized.nidaCommission || 0),
      aditCommission: roundMoney(recognized.aditCommission || 0),
      totalCommission: roundMoney((recognized.avitCommission || 0) + (recognized.nidaCommission || 0) + (recognized.aditCommission || 0)),
    };
    const delta = aggregateDelta(locked, updated);
    const hasCommissionMovement = [delta.avitCommission, delta.nidaCommission, delta.aditCommission]
      .some((value) => Math.abs(Number(value) || 0) >= 0.5);
    if (!hasCommissionMovement) continue;
    const previous = decisionByPeriod.get(sourceStart);
    const canInclude = delta.totalCommission > 0 &&
      delta.avitCommission >= 0 && delta.nidaCommission >= 0 && delta.aditCommission >= 0;
    const savedDecision = previous && sameCommissionDeltas([previous], [
      { sourcePeriodStart: sourceStart, locked, delta, canInclude },
    ]) ? previous : {};
    groups.push({
      key: `${sourceStart}:${sourceEnd}`,
      sourcePeriodStart: sourceStart, sourcePeriodEnd: sourceEnd,
      sourceStatus: sourceRun.status, lockedSnapshotAt: sourceRun.locked_at || sourceRun.source_snapshot_at,
      locked, updated, delta,
      decision: savedDecision.decision === "include" || savedDecision.decision === "defer" ? savedDecision.decision : "pending",
      note: toText(savedDecision.note).slice(0, 240), canInclude,
      recipients: {
        avit: { id: agreement.avitUserId, name: names.get(agreement.avitUserId) || "Avit" },
        nida: { id: agreement.nidaUserId, name: names.get(agreement.nidaUserId) || "Nida" },
        adit: { id: agreement.aditAdvertiserId, name: names.get(agreement.aditAdvertiserId) || "Adit Pramuji" },
      },
    });
  }
  return groups.sort((left, right) => right.sourcePeriodStart.localeCompare(left.sourcePeriodStart));
}

async function calculateRun(
  supabase: ReturnType<typeof createAdminClient>,
  periodStart: string,
  periodEnd: string,
  agreement: ReturnType<typeof normalizeAgreement>,
  reconciliationGroups: any[] = [],
) {
  const names = await resolveNames(supabase, agreement);
  const [orders, ads, settlements] = await Promise.all([
    fetchAllPages<any>((from, to) => supabase.from("orders")
      .select("id,lead_date,finished_at,status,advertiser_id,income,price,customer_name")
      .gte("lead_date", periodStart).lte("lead_date", periodEnd).order("id", { ascending: true }).range(from, to)),
    fetchAllPages<any>((from, to) => supabase.from("daily_ads")
      .select("amount_spent,ppn_amount,fee_amount")
      .gte("date", periodStart).lte("date", periodEnd)
      .eq("advertiser_id", agreement.aditAdvertiserId).order("id", { ascending: true }).range(from, to)),
    fetchAllPages<any>((from, to) => supabase.from("internal_commission_settlements").select("recipient_key,order_id").order("id", { ascending: true }).range(from, to)),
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

  for (const group of reconciliationGroups.filter((item: any) => item.decision === "include" && item.canInclude)) {
    const values = [
      ["avit", group.delta.avitCommission, group.delta.eligibleRevenue, group.updated.avitCommission, group.recipients.avit],
      ["nida", group.delta.nidaCommission, group.delta.eligibleRevenue, group.updated.nidaCommission, group.recipients.nida],
      ["adit", group.delta.aditCommission, group.delta.aditRevenue, group.updated.aditCommission, group.recipients.adit],
    ];
    for (const [recipientKey, commissionAmount, basisAmount, updatedCommission, recipient] of values as any[]) {
      if (Number(commissionAmount) <= 0) continue;
      items.push({
        recipientKey,
        recipientUserId: recipient.id,
        recipientName: recipient.name,
        orderId: `recon:${group.sourcePeriodStart}:${periodStart}:${recipientKey}`,
        itemKind: "reconciliation",
        sourcePeriodStart: group.sourcePeriodStart,
        sourcePeriodEnd: group.sourcePeriodEnd,
        leadDate: group.sourcePeriodEnd,
        completedDate: periodEnd,
        advertiserId: recipientKey === "adit" ? recipient.id : "",
        orderStatus: "aggregate_reconciliation",
        basisAmount: Math.max(0, Number(basisAmount) || 0),
        rate: recipientKey === "adit" ? group.updated.aditRate : recipientKey === "avit" ? agreement.avitRate : agreement.nidaRate,
        commissionAmount: roundMoney(Number(commissionAmount)),
        calculationBasis: `Total terbaru ${roundMoney(Number(updatedCommission))} dikurangi total yang pernah dikunci`,
      });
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
      reconciliationPeriodCount: reconciliationGroups.filter((item: any) => item.decision === "include").length,
      reconciliationGroups: reconciliationGroups.map(({ recipients: _recipients, ...group }: any) => group),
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
    const payments = data?.length ? await fetchAllPages<any>((from, to) => supabase
      .from("internal_commission_payments").select("run_id,amount").in("run_id", data.map(run => run.id))
      .order("id").range(from,to)) : [];
    c.header("Cache-Control", "private, no-store");
    return c.json({ runs: (data || []).map(run => ({
      ...run, paid_amount: run.status === "paid" ? Number(run.grand_total) : roundMoney(payments
        .filter(row => row.run_id === run.id).reduce((sum,row) => sum + Number(row.amount),0)),
    })) });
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
      fetchAllPages<any>((from, to) => supabase.from("internal_commission_run_items").select("*").eq("run_id", run.id).order("recipient_key").order("id", { ascending: true }).range(from, to)),
      fetchAllPages<any>((from, to) => supabase.from("internal_commission_run_events").select("*").eq("run_id", run.id).order("created_at", { ascending: false }).order("id", { ascending: true }).range(from, to)),
    ]) : [[], []];
    const savedDecisions = Array.isArray(run?.metrics?.reconciliationGroups)
      ? run.metrics.reconciliationGroups
      : [];
    const reconciliationGroups = run && ["locked", "paid"].includes(run.status)
      ? run.metrics?.reconciliationGroups || []
      : await buildAggregateReconciliationGroups(supabase, periodStart, periodEnd, savedDecisions);
    const calculation = !run && agreement
      ? await calculateRun(supabase, periodStart, periodEnd, agreement, [])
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
      reconciliationGroups,
    } : null;
    const payments = run && ["locked","paid"].includes(run.status)
      ? await fetchAllPages<any>((from, to) => supabase.from("internal_commission_payments")
        .select("id,run_id,recipient_key,recipient_user_id,recipient_name,amount,paid_on,account_label,note,has_proof,actor_name,created_at")
        .eq("run_id",run.id).order("created_at",{ascending:false}).order("id").range(from,to)) : [];
    const accounts = run?.status === "locked" ? await supabase.from("payment_methods")
      .select("id,bank_name,account_number").eq("status","active").eq("account_type","bank").order("bank_name")
      : { data: [], error: null };
    if (accounts.error) throw accounts.error;
    const banks = (accounts.data || []).map(bank => ({
      id: bank.id, label: bank.bank_name + " ••••" + String(bank.account_number || "").slice(-4),
    }));
    c.header("Cache-Control","private, no-store");
    return c.json({ agreement, run, items, events, preview, reconciliationGroups, payments, banks });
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
    const decisions = Array.isArray(body?.reconciliationDecisions) ? body.reconciliationDecisions : [];
    const reconciliationGroups = await buildAggregateReconciliationGroups(supabase, periodStart, periodEnd, decisions);
    if (!sameCommissionDeltas(decisions, reconciliationGroups))
      return c.json({error:"Selisih berubah. Muat ulang dan periksa rekonsiliasi."},409);
    const invalidGroup = reconciliationGroups.find((group: any) =>
      !["include", "defer"].includes(group.decision) ||
      (group.decision === "include" && !group.canInclude) ||
      (group.decision === "defer" && !group.note)
    );
    if (invalidGroup) {
      return c.json({
        error: invalidGroup.decision === "defer" && !invalidGroup.note
          ? "Alasan wajib diisi untuk rekonsiliasi yang ditunda."
          : "Validasi semua selisih periode lama sebelum menyimpan draft.",
      }, 409);
    }
    const calculation = await calculateRun(supabase, periodStart, periodEnd, agreement, reconciliationGroups);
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

app.post("/runs/:runId/payments", async (c) => {
  try {
    const auth = await requireOwner(c.req.raw);
    if (auth.response || !auth.requester) return c.json({ error: auth.response?.error || "Forbidden" }, auth.response?.status || 403);
    const body = await c.req.json();
    const invalid = paymentError(body);
    if (invalid) return c.json({ error: invalid }, 422);
    const { data, error } = await createAdminClient().rpc("record_internal_commission_payment", {
      p_run_id: c.req.param("runId"), p_request_id: body.requestId, p_key: body.key,
      p_user: body.user, p_amount: body.amount, p_expected_paid: body.expectedPaid,
      p_date: body.date, p_account: body.account, p_note: body.note.trim(), p_proof: body.proof ?? null,
      p_actor: auth.requester.authUser.id, p_actor_name: auth.requester.actorName,
    });
    if (error) return c.json({error: error.code === "P0001" ? error.message : "Gagal mencatat pembayaran. Periksa riwayat sebelum mencoba lagi."}, 409);
    return c.json({ id: data });
  } catch {
    return c.json({error:"Status pembayaran belum bisa dipastikan. Periksa riwayat."}, 500);
  }
});

app.get("/payments/:id/proof", async (c) => {
  const auth = await requireOwner(c.req.raw);
  if (auth.response) return c.json({ error: auth.response.error }, auth.response.status);
  const { data, error } = await createAdminClient().from("internal_commission_payments")
    .select("proof").eq("id", c.req.param("id")).single();
  c.header("Cache-Control", "private, no-store");
  if (error || !data?.proof) return c.json({error:"Bukti tidak tersedia."}, 404);
  return c.json({ proof: data.proof });
});

app.post("/runs/:runId/transition", async (c) => {
  try {
    const auth = await requireOwner(c.req.raw);
    if (auth.response || !auth.requester) return c.json({ error: auth.response?.error || "Forbidden" }, auth.response?.status || 403);
    const body = await c.req.json();
    const action = toText(body.action);
    if (!["review", "reopen", "lock"].includes(action)) return c.json({ error: "Aksi tidak valid." }, 400);
    const supabase = createAdminClient();
    if (action === "review" || action === "lock") {
      const { data: pendingRun, error: pendingRunError } = await supabase
        .from("internal_commission_runs").select("period_start,period_end,metrics").eq("id", c.req.param("runId")).single();
      if (pendingRunError) throw pendingRunError;
      const groups = Array.isArray(pendingRun?.metrics?.reconciliationGroups)
        ? pendingRun.metrics.reconciliationGroups
        : [];
      const live = await buildAggregateReconciliationGroups(supabase, pendingRun.period_start, pendingRun.period_end);
      if (!sameCommissionDeltas(groups,live))
        return c.json({error:"Selisih periode sebelumnya berubah. Perbarui draft dan tinjau ulang."},409);
      if (groups.some((group: any) =>
        !["include", "defer"].includes(group.decision) ||
        (group.decision === "include" && !group.canInclude) ||
        (group.decision === "defer" && !toText(group.note))
      )) {
        return c.json({ error: "Rekonsiliasi periode sebelumnya belum divalidasi." }, 409);
      }
    }
    const { data, error } = await supabase.rpc("transition_commission_snapshot", {
      p_updated_at: body.updatedAt,
      p_run_id: c.req.param("runId"), p_action: action,
      p_actor_id: auth.requester.authUser.id, p_actor_name: auth.requester.actorName,
    });
    if (error) throw error;
    return c.json({ run: data });
  } catch (error) {
    return c.json({ error: errorMessage(error, "Gagal mengubah status.") }, 500);
  }
});

export default app;
