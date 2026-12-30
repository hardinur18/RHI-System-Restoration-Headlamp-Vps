import React from 'react';
import { Banknote, CheckCircle2, ImageIcon, Loader2, ReceiptText } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/app/components/ui/button';
import { Input } from '@/app/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/app/components/ui/dialog';
import {
  getCommissionProof,
  recordCommissionPayment,
  type CommissionBank,
  type CommissionPayment,
  type CommissionRun,
  type CommissionRunItem,
} from '@/app/services/internalCommissionService';
import { commissionBalances, type Balance } from './commissionBalances';

const money = (n: number) => 'Rp' + n.toLocaleString('id-ID', { maximumFractionDigits: 2 });
const dateLabel = (day: string) =>
  new Date(day + 'T12:00:00+07:00').toLocaleDateString('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Jakarta',
  });
const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Jakarta' });
const field =
  'block w-full min-w-0 rounded-xl border border-slate-200 dark:border-slate-700 bg-transparent px-3 py-2.5 text-sm';
const label = 'grid min-w-0 gap-1.5 text-sm font-medium';

async function photoData(file: File) {
  if (!['image/jpeg', 'image/png'].includes(file.type) || file.size > 1572864)
    throw new Error('Pilih JPG atau PNG maksimal 1,5 MB.');
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Bukti tidak terbaca.'));
    reader.readAsDataURL(file);
  });
}

function PaymentForm({
  run,
  row,
  banks,
  close,
  refresh,
}: {
  run: CommissionRun;
  row: Balance;
  banks: CommissionBank[];
  close: () => void;
  refresh: () => Promise<void>;
}) {
  const [requestId] = React.useState(() => crypto.randomUUID());
  const [date, setDate] = React.useState(today);
  const [amount, setAmount] = React.useState(String(row.remaining));
  const [account, setAccount] = React.useState('');
  const [note, setNote] = React.useState('');
  const [file, setFile] = React.useState<File | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const valid = Number(amount) > 0 && Number(amount) <= row.remaining && /^\d+(\.\d{1,2})?$/.test(amount);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!valid || !account || busy) return;
    setBusy(true);
    setError('');
    try {
      const proof = file ? await photoData(file) : null;
      await recordCommissionPayment(run.id, {
        requestId,
        key: row.key,
        user: row.user,
        expectedPaid: row.paid,
        amount: Number(amount),
        date,
        account,
        note,
        proof,
      });
      toast.success('Pembayaran ' + row.name + ' tercatat.');
      close();
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Periksa riwayat pembayaran sebelum mencoba lagi.');
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogContent className="max-h-[92dvh] w-[calc(100%-2rem)] overflow-y-auto rounded-2xl p-5 sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Catat pembayaran</DialogTitle>
          <DialogDescription>Gunakan setelah transfer. Aplikasi hanya mencatat pembayaran.</DialogDescription>
        </DialogHeader>
        <div className="rounded-xl bg-slate-50 p-3 text-sm dark:bg-slate-900">
          <strong>{row.name}</strong>
          <p className="mt-1 text-xs text-slate-500">
            {dateLabel(run.period_start)} – {dateLabel(run.period_end)}
          </p>
          <div className="mt-3 flex justify-between gap-2">
            <span>Sisa hak</span>
            <strong>{money(row.remaining)}</strong>
          </div>
        </div>
        <form onSubmit={submit}>
          <fieldset disabled={busy} className="grid min-w-0 gap-4">
            <label className={label}>
              Nominal dibayar (Rp)
              <Input
                type="number"
                inputMode="decimal"
                step="0.01"
                min="0.01"
                max={row.remaining}
                required
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
              <span className={valid ? 'text-xs text-slate-500' : 'text-xs text-rose-600'}>
                {valid
                  ? 'Sisa setelah dicatat ' + money(row.remaining - Number(amount))
                  : 'Masukkan nominal positif hingga ' + money(row.remaining)}
              </span>
            </label>
            <label className={label}>
              Tanggal transfer
              <input
                type="date"
                required
                className={field}
                value={date}
                min={run.period_start}
                max={today()}
                onChange={(e) => setDate(e.target.value)}
              />
            </label>
            <label className={label}>
              Rekening sumber
              <select required className={field} value={account} onChange={(e) => setAccount(e.target.value)}>
                <option value="">Pilih rekening bank</option>
                {banks.map((bank) => (
                  <option key={bank.id} value={bank.id}>
                    {bank.label}
                  </option>
                ))}
              </select>
            </label>
            <label className={label}>
              Bukti transfer (opsional)
              <input
                className="w-full min-w-0 text-xs file:mr-2 file:rounded-lg file:bg-slate-100 file:px-3 file:py-2 file:text-slate-800"
                type="file"
                accept="image/png,image/jpeg"
                onChange={(e) => setFile(e.target.files?.[0] || null)}
              />
              <span className="text-xs text-slate-500">JPG atau PNG hingga 1,5 MB</span>
            </label>
            <label className={label}>
              Catatan (opsional)
              <textarea
                rows={2}
                className={field}
                placeholder="Misalnya nomor referensi transfer"
                maxLength={500}
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </label>
            {error && (
              <p role="alert" className="text-sm text-rose-600">
                {error}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={close}>
                Batal
              </Button>
              <Button type="submit" disabled={!valid || !account || !date || busy}>
                {busy && <Loader2 className="size-4 animate-spin" />} Simpan pembayaran
              </Button>
            </div>
          </fieldset>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Proof({ id }: { id: string }) {
  const [proof, setProof] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            setProof((await getCommissionProof(id)).proof);
          } catch {
            toast.error('Bukti tidak dapat dimuat.');
          } finally {
            setBusy(false);
          }
        }}
      >
        <ImageIcon className="size-4" /> Lihat bukti
      </Button>
      <Dialog
        open={!!proof}
        onOpenChange={(open) => {
          if (!open) setProof('');
        }}
      >
        <DialogContent className="w-[calc(100%-2rem)] rounded-2xl">
          <DialogTitle>Bukti transfer</DialogTitle>
          <DialogDescription>Dokumentasi pembayaran komisi</DialogDescription>
          {proof && (
            <img src={proof} alt="Bukti transfer komisi" className="max-h-[70dvh] w-full object-contain" />
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

export function PaymentHistory({ payments, run }: { payments: CommissionPayment[]; run: CommissionRun }) {
  const [filter, setFilter] = React.useState('');
  const names = new Map(payments.map((item) => [item.recipient_user_id, item.recipient_name]));
  const entries = payments.filter((item) => !filter || item.recipient_user_id === filter);
  return (
    <section className="surfacePanel min-w-0 p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-semibold">Riwayat pembayaran</h3>
          <p className="mt-1 text-xs text-slate-500">
            {dateLabel(run.period_start)} – {dateLabel(run.period_end)}
          </p>
        </div>
        {names.size > 1 && (
          <select
            aria-label="Filter penerima"
            className={field + ' sm:w-auto'}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          >
            <option value="">Semua penerima</option>
            {Array.from(names, ([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        )}
      </div>
      {!entries.length && (
        <div className="mt-4 flex items-center gap-3 rounded-xl border border-dashed p-4 text-sm text-slate-500">
          <ReceiptText className="size-5 shrink-0" />
          {run.status === 'paid'
            ? 'Periode lama ditandai lunas sekaligus. Rincian transfer tidak tersedia.'
            : 'Belum ada pembayaran yang dicatat pada periode ini.'}
        </div>
      )}
      <div className="mt-3 divide-y divide-slate-200 dark:divide-slate-700">
        {entries.map((item) => (
          <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
            <div className="min-w-0 flex-1 basis-56 break-words">
              <strong>{item.recipient_name}</strong>
              <p className="mt-1 text-xs text-slate-500">
                {dateLabel(item.paid_on)} · {item.account_label} · Dicatat oleh {item.actor_name}
              </p>
              {item.note && <p className="mt-1 break-all text-xs">{item.note}</p>}
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <strong className="tabular-nums">{money(Number(item.amount))}</strong>
              {item.has_proof && <Proof id={item.id} />}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

export function CommissionPayments({
  run,
  items,
  banks,
  payments,
  refresh,
}: {
  run: CommissionRun;
  items: CommissionRunItem[];
  banks: CommissionBank[];
  payments: CommissionPayment[];
  refresh: () => Promise<void>;
}) {
  const [selected, setSelected] = React.useState<Balance | null>(null);
  const rows = commissionBalances(items, payments, run.status === 'paid');
  const paid = rows.reduce((sum, row) => sum + row.paid, 0);
  const total = Number(run.grand_total);
  const locked = run.status === 'locked';
  const verified =
    Math.round(rows.reduce((sum, row) => sum + row.due, 0) * 100) === Math.round(total * 100) &&
    rows.every((row) => row.remaining >= 0) &&
    (!payments.length ||
      Math.round(paid * 100) === Math.round(payments.reduce((sum, p) => sum + Number(p.amount), 0) * 100));

  return (
    <>
      <section className="surfacePanel min-w-0 p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-bold">Pembayaran per penerima</h2>
            <p className="mt-1 text-sm text-slate-500">
              Catat transfer penuh atau sebagian. Sisa pembayaran tetap di periode asal.
            </p>
          </div>
          <Button type="button" variant="outline" size="sm" onClick={refresh}>
            Perbarui riwayat
          </Button>
        </div>
        <div className="my-5 grid gap-3 rounded-xl bg-slate-50 p-4 text-sm sm:grid-cols-3 dark:bg-slate-900">
          {['Hak komisi', 'Sudah dibayar', 'Sisa pembayaran'].map((name, i) => (
            <div key={name} className="flex flex-wrap justify-between gap-1 sm:grid">
              <span className="text-slate-500">{name}</span>
              <strong className={'tabular-nums sm:text-lg ' + ['', 'text-emerald-700', 'text-blue-700'][i]}>
                {money([total, paid, total - paid][i])}
              </strong>
            </div>
          ))}
        </div>
        {!verified && (
          <p role="alert" className="text-sm text-rose-600">
            Rincian belum cocok. Muat ulang sebelum mencatat pembayaran.
          </p>
        )}
        {locked && !banks.length && (
          <p className="text-sm text-amber-700">
            Aktifkan rekening bank di master metode pembayaran terlebih dahulu.
          </p>
        )}
        <div className="divide-y divide-slate-200 dark:divide-slate-700">
          {rows.map((row) => (
            <div
              key={row.key + ':' + row.user}
              className="grid items-center gap-3 py-4 text-sm lg:grid-cols-[1.5fr_1fr_1fr_1fr_auto]"
            >
              <div className="min-w-0">
                <p className="font-semibold">{row.name}</p>
                <span className={'text-xs ' + (row.remaining === 0 ? 'text-emerald-700' : 'text-amber-700')}>
                  {row.due === 0
                    ? 'Tanpa komisi'
                    : row.remaining === 0
                      ? 'Lunas'
                      : row.paid
                        ? 'Dibayar sebagian'
                        : 'Belum dibayar'}
                </span>
                {row.adjustment > 0 && (
                  <p className="mt-1 text-xs text-blue-700">Termasuk selisih {money(row.adjustment)}</p>
                )}
              </div>
              {['Hak', 'Dibayar', 'Sisa'].map((name, i) => (
                <div key={name} className="flex flex-wrap justify-between gap-1 tabular-nums lg:grid">
                  <span className="text-xs text-slate-500">{name}</span>
                  <strong>{money([row.due, row.paid, row.remaining][i])}</strong>
                </div>
              ))}
              {locked && row.remaining > 0 ? (
                <Button
                  size="sm"
                  type="button"
                  disabled={!verified || !banks.length}
                  onClick={() => setSelected(row)}
                >
                  <Banknote className="size-4" /> Catat bayar
                </Button>
              ) : (
                <span className="flex items-center gap-1 text-xs text-emerald-700">
                  <CheckCircle2 className="size-4" /> Tuntas
                </span>
              )}
            </div>
          ))}
        </div>
      </section>
      <PaymentHistory payments={payments} run={run} />
      {selected && (
        <PaymentForm
          run={run}
          row={selected}
          banks={banks}
          close={() => setSelected(null)}
          refresh={refresh}
        />
      )}
    </>
  );
}
