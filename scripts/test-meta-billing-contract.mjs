import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const migration = readFileSync(
  new URL('../supabase/migrations/202612071200_meta_billing_monitoring.sql', import.meta.url),
  'utf8',
);
const rahmanshaProjectionMigration = readFileSync(
  new URL('../supabase/migrations/202612121000_rahmansha_bm_projection_template.sql', import.meta.url),
  'utf8',
);
const rahmanshaProjectionReset = readFileSync(
  new URL('../supabase/migrations/202612121100_reset_unverified_rahmansha9_projection.sql', import.meta.url),
  'utf8',
);
const rahmanshaProjectionVerified = readFileSync(
  new URL('../supabase/migrations/202612121200_verify_rahmansha9_projection.sql', import.meta.url),
  'utf8',
);
const backend = readFileSync(new URL('../supabase/functions/server/meta_billing.tsx', import.meta.url), 'utf8');
const server = readFileSync(new URL('../supabase/functions/server/index.tsx', import.meta.url), 'utf8');
const page = readFileSync(new URL('../src/app/pages/ads/MetaBillingMonitoringPage.tsx', import.meta.url), 'utf8');
const service = readFileSync(new URL('../src/app/services/metaBillingService.ts', import.meta.url), 'utf8');
const permissions = readFileSync(new URL('../src/app/data/permissions.ts', import.meta.url), 'utf8');
const routes = readFileSync(new URL('../src/app/routing/appRouteRegistry.ts', import.meta.url), 'utf8');

assert.match(migration, /billing_model in \('spend_cap', 'threshold', 'prepaid_third_party'\)/, 'all billing models must be explicit');
assert.match(migration, /create table if not exists public\.meta_balance_topups/, 'top-up ledger must be persisted');
assert.match(migration, /create table if not exists public\.meta_billing_snapshots/, 'monitoring snapshots must be persisted');
assert.match(migration, /enable row level security/g, 'billing tables must use RLS');
assert.match(migration, /revoke all on public\.meta_billing_configs from anon, authenticated/, 'clients must not bypass the server API');
assert.match(rahmanshaProjectionMigration, /'197294383351924'/, 'Rahmansha 9 must have a durable projection configuration');
assert.match(rahmanshaProjectionMigration, /where source\.ad_account_id = '1665402543989611'/, 'Rahmansha 9 must inherit the reviewed Rahmansha 10 projection template');
assert.match(rahmanshaProjectionMigration, /'rahmanshafashion'/, 'the shared projection template must be limited to the real rahmanshafashion BM');
assert.match(rahmanshaProjectionReset, /billing_threshold = 0/, 'an unverified copied threshold must not remain active');
assert.match(rahmanshaProjectionReset, /billing_day = null/, 'an unverified copied billing day must not remain active');
assert.match(rahmanshaProjectionVerified, /billing_threshold = 7372872/, 'Rahmansha 9 must use its owner-verified payment threshold');
assert.match(rahmanshaProjectionVerified, /billing_day = 14/, 'Rahmansha 9 must use its owner-verified billing date');
assert.doesNotMatch(rahmanshaProjectionVerified, /billing_threshold = 4829350/, 'the Meta daily spending limit must never become the payment threshold');

assert.match(server, /is_prepay_account,balance,amount_spent,spend_cap,funding_source_details/, 'billing fields must be read from Meta on the server');
assert.match(server, /type !== 20/, 'only Meta STORED_BALANCE may be treated as direct prepaid balance');
assert.match(server, /zeroDecimalCurrencies[\s\S]*"IDR"/, 'Meta minor currency amounts must preserve IDR units');
assert.match(server, /fetchMetaInsightsBatch[\s\S]*todayInsights/, 'today spend must be read live');
assert.match(server, /META_BILLING_READ_SNAPSHOT/, 'UAT must support a token-free read snapshot');
assert.match(server, /configuredAccountIds[\s\S]*detailedAccounts\.filter/, 'billing must be limited to configured Meta accounts');
assert.match(server, /activeInternalAccountIds[\s\S]*account\.status === "active"/, 'billing must exclude inactive internal accounts');
assert.match(server, /META_BILLING_VISIBLE_ACCOUNT_STATUSES = new Set\(\[1, 3, 8, 9\]\)/, 'billing must retain actionable settlement states');
assert.match(server, /META_BILLING_VISIBLE_ACCOUNT_STATUSES\.has\(Number\(metaStatus\)\)/, 'billing account filtering must use the reviewed settlement-state allowlist');

assert.match(backend, /config\.billingThreshold - live\.apiBalance/, 'threshold remaining must use threshold minus current bill');
assert.match(backend, /billingModel === "threshold"[\s\S]*live\?\.apiBalance != null/, 'live threshold monitoring must not require a manual threshold');
assert.match(backend, /live\.accountStatus === 1[\s\S]*"safe"/, 'an active threshold account with a live balance must be treated as normal');
assert.match(backend, /projectionReady/, 'manual threshold values must be isolated to optional payment projection');
assert.match(backend, /live\.apiSpendCap - live\.apiAmountSpent/, 'whitelist remaining must use spend cap minus amount spent');
assert.match(backend, /config\.openingBalance \+ topupTotal - spendSinceTracking/, 'prepaid remaining must use ledger arithmetic');
assert.match(backend, /manualLedgerIds[\s\S]*new Set\(\[\.\.\.liveById\.keys\(\), \.\.\.manualLedgerIds\]\)/, 'enabled manual ledger accounts must remain visible beside live Meta accounts');
assert.match(backend, /nextMonthlyBillingDate/, 'threshold monitoring must calculate the next monthly billing date');
assert.match(backend, /row\.snapshot_date < today/, 'historical spend must not double count live today spend');
assert.match(backend, /VIEW_PERMISSION: PermissionKey = "ads\.billing\.view"/, 'dashboard reads require billing permission');
assert.match(backend, /MANAGE_PERMISSION: PermissionKey = "ads\.billing\.manage"/, 'config and top-up writes require manage permission');
assert.match(backend, /meta\/billing\/history/, 'history endpoint must exist');
assert.match(backend, /CACHE_TTL_MS = 60 \* 1000/, 'provider cache must refresh at near-realtime cadence');
assert.match(backend, /c\.req\.query\("fresh"\)/, 'dashboard must support an authenticated forced refresh');
assert.match(backend, /Cache-Control[\s\S]*no-store/, 'billing responses must not be cached by browsers or proxies');

assert.match(page, /Sistem tidak pernah menganggap account spend cap sebagai payment threshold/, 'UI must explain the safe threshold model');
assert.match(page, /Ledger top-up internal/, 'prepaid fallback must be explicit');
assert.match(page, /Owner & Finance/, 'sensitive billing scope must be visible');
assert.match(page, /OperationalPageShell/, 'billing page must use the operational UI foundation');
assert.match(page, /OperationalKpiGrid/, 'billing KPIs must use the operational UI foundation');
assert.match(page, /OperationalTableCard/, 'billing account list must use the operational table foundation');
assert.match(page, /Belum tersedia/, 'missing projections must not present the current bill as remaining balance');
assert.match(page, /Threshold tidak tersedia dari API/, 'missing provider threshold must be explained without implying a payment failure');
assert.match(page, /Tagihan berjalan/, 'paid threshold accounts must not be mislabeled as overdue');
assert.match(page, /Jadwal belum tersedia/, 'unconfigured threshold accounts must use a compact estimate fallback');
assert.match(page, /item\.api_balance/, 'threshold history must display the live Meta bill instead of an empty remaining amount');
assert.match(page, /setInterval\(refreshVisiblePage, 60_000\)/, 'visible billing page must refresh every minute');
assert.match(page, /visibilitychange/, 'billing must refresh after returning from background');
assert.match(page, /Tagihan belum diselesaikan/, 'unsettled Meta accounts must be visibly actionable');
assert.match(page, /Akun Meta dipantau/, 'billing copy must not describe unsettled accounts as active');
assert.match(page, /businessManagerGroups/, 'accounts must be grouped by their real Meta Business Manager');
assert.match(page, /Filter Business Manager/, 'the real Business Manager grouping must be user-filterable');
assert.match(page, /group\.name/, 'Business Manager labels must come from provider data, not hard-coded aliases');
assert.doesNotMatch(page, /BM Whitelist|BM Internal/, 'synthetic Business Manager names must not replace the real provider names');
assert.doesNotMatch(page, /VITE_META_ACCESS_TOKEN|graph\.facebook\.com/, 'browser page must never call Meta directly');
assert.match(service, /getSessionApiHeaders/, 'all billing API calls must be authenticated');
assert.match(service, /\?fresh=1/, 'the client must be able to bypass the shared cache after focus or initial load');
assert.match(service, /cache: 'no-store'/, 'the browser must not reuse a stale billing response');
assert.match(routes, /path: '\/ads\/monitoring\/billing'[\s\S]*permission: 'ads\.billing\.view'/, 'route must be permission protected');

for (const permission of ['ads.billing.view', 'ads.billing.manage']) {
  assert.ok(permissions.includes(permission), `${permission} must be declared`);
}

const thresholdRemaining = (threshold, currentBill) => Math.max(threshold - currentBill, 0);
const spendCapRemaining = (spendCap, amountSpent) => Math.max(spendCap - amountSpent, 0);
const prepaidRemaining = (opening, topups, spend) => Math.max(opening + topups - spend, 0);
assert.equal(thresholdRemaining(5_000_000, 3_200_000), 1_800_000);
assert.equal(spendCapRemaining(43_500_000, 42_546_994), 953_006);
assert.equal(prepaidRemaining(2_000_000, 5_000_000, 4_250_000), 2_750_000);
assert.equal(prepaidRemaining(0, 1_000_000, 1_500_000), 0, 'remaining balance may not become negative');

console.log('Meta billing monitoring contract tests passed.');
