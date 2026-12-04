import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const migration = readFileSync(
  new URL('../supabase/migrations/202612030900_operational_expense_accounting_foundation.sql', import.meta.url),
  'utf8',
);
const backend = readFileSync(new URL('../supabase/functions/server/index.tsx', import.meta.url), 'utf8');
const payrollBackend = readFileSync(new URL('../supabase/functions/server/payroll.tsx', import.meta.url), 'utf8');
const page = readFileSync(new URL('../src/app/pages/Kas.tsx', import.meta.url), 'utf8');
const permissions = readFileSync(new URL('../src/app/data/permissions.ts', import.meta.url), 'utf8');
const permissionBackfill = readFileSync(new URL('../src/app/data/permissionBackfill.ts', import.meta.url), 'utf8');

assert.match(migration, /finance_account_id text/, 'ledger must keep the canonical finance account id');
assert.match(migration, /account_code text not null/, 'ledger must snapshot account code for immutable reporting');
assert.match(migration, /account_type in \('expense', 'cogs'\)/, 'only P&L expense account types may be posted');
assert.match(migration, /create table if not exists public\.operational_expense_events/, 'immutable audit history must exist');
assert.match(migration, /Riwayat biaya operasional bersifat immutable/, 'audit events must reject update and delete');
assert.match(migration, /create or replace function public\.lock_finance_period/, 'period lock must be atomic');
assert.match(migration, /create or replace function public\.review_finance_period/, 'period review must be an atomic database transition');
assert.match(migration, /pg_advisory_xact_lock/, 'period changes and ledger writes must be serialized against close races');
assert.match(migration, /harus masuk tahap review sebelum dikunci/, 'an open period may not skip the review workflow');
assert.match(migration, /approval_status not in \('approved', 'locked'\)/, 'unapproved rows must block period close');
assert.match(migration, /source_type in \([\s\S]*'payroll'[\s\S]*'internal_commission'/, 'all integrated expense sources must remain valid');
assert.match(migration, /before insert or update or delete on public\.operational_expense_ledger/, 'locked periods must also reject late inserts');
assert.match(migration, /trg_post_internal_commission_to_operational_expense/, 'locked internal commission runs must post to the expense ledger');
assert.match(migration, /new\.status = 'paid' and old\.status = 'locked'[\s\S]*payment_date = coalesce\(new\.paid_at::date/, 'paid commission runs must update their ledger payment date');
assert.match(migration, /internal_commission:\s*' \|\| new\.id::text|internal_commission:' \|\| new\.id::text/, 'commission posting needs an idempotent source reference');
assert.match(migration, /trg_sync_recurring_payment_to_operational_expense/, 'recurring payment date and evidence must stay linked to the ledger');

assert.match(backend, /resolveOperationalExpenseAccount/, 'the API must resolve a canonical chart-of-accounts row');
assert.match(backend, /operational_expense_categories[\s\S]*\.in\("account_type", \["expense", "cogs"\]\)/, 'expense category choices must exclude income accounts');
assert.match(backend, /account_code: account\.accountCode/, 'the API must save the account snapshot');
assert.match(backend, /operational-expenses\/export/, 'full filtered export endpoint must exist');
assert.match(backend, /operational-expenses\/:id\/history/, 'history endpoint must exist');
assert.match(backend, /registerOperationalExpenseReviewAction\("approve"/, 'approval action must require its own permission');
assert.match(backend, /lock_finance_period/, 'period lock endpoint must use the atomic database function');
assert.match(backend, /approvedAmount/, 'summary must separate final amounts from drafts');
assert.match(backend, /cogsAmount/, 'summary must separate COGS from operating expenses');
assert.match(backend, /offset < 100000[\s\S]*operational expense summary/, 'summary must paginate beyond the database default row cap');
assert.match(backend, /OPERATIONAL_EXPENSE_PROOFS_BUCKET = "operational-expense-proofs"/, 'expense evidence must use its own bucket');
assert.match(backend, /public: false[\s\S]*operational-expense-proof\/upload/, 'expense evidence must stay private and use a guarded upload');
assert.match(backend, /createSignedUrl\(objectPath, 300\)/, 'private evidence must be opened through a short-lived URL');
assert.match(backend, /Alasan void wajib diisi/, 'voids must always carry an audit reason');
assert.match(backend, /\.order\("id", \{ ascending: true \}\)[\s\S]*\.range\(offset, offset \+ pageSize - 1\)/, 'paginated summary reads must use a stable order');

assert.match(payrollBackend, /source_type:\s*'payroll'/, 'posted payroll must enter the operational expense ledger');
assert.match(payrollBackend, /operational_expense_id:\s*ledgerResult\.data\.id/, 'payroll runs must retain their ledger link');

assert.doesNotMatch(page, /from ['"]@\/app\/lib\/supabase['"]/, 'page must not bypass the authenticated finance API');
assert.match(page, /Kontrol periode akuntansi/, 'the owner must see period controls');
assert.match(page, /Kunci Periode/, 'period lock must be available in the UI');
assert.match(page, /Status_Persetujuan/, 'export must include approval status');
assert.match(page, /Riwayat perubahan/, 'transaction history must be visible');
assert.match(page, /Bukti Transaksi/, 'the form must accept transaction evidence');
assert.match(page, /Beban Operasional/, 'dashboard must expose operating expense totals');
assert.match(page, /HPP \/ COGS/, 'dashboard must expose COGS totals');
assert.match(page, /recordStatus:\s*'active'/, 'void transactions must be excluded from the default accounting view');
assert.match(page, /Data Void/, 'void transactions must remain discoverable for audit');
assert.match(page, /tanggal 1 sampai akhir bulan/, 'period actions must require a complete calendar month in the UI');
assert.doesNotMatch(page, /window\.(prompt|confirm)/, 'accounting decisions must use auditable in-app dialogs');

for (const permission of [
  'operational_expenses.review',
  'operational_expenses.export',
  'operational_expenses.lock_period',
]) {
  assert.ok(permissions.includes(permission), `${permission} must be declared in role permissions`);
}
assert.match(permissionBackfill, /finance\.manage[\s\S]*operational_expenses\.review[\s\S]*operational_expenses\.export/, 'stored Finance roles must receive the new review and export permissions');

console.log('Operational expense accounting contract tests passed.');
