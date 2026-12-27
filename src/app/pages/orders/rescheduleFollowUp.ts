export const outcomes = {
  unanswered: 'Belum merespons',
  callback: 'Minta dihubungi kembali',
  undecided: 'Menunggu kepastian jadwal',
} as const;

export interface FollowUpOrder {
  id: string;
  customer_name: string;
  cs_id: string | null;
  cs_name: string | null;
  cs_status: string | null;
  price: number;
  service_date: string | null;
  service_time: string | null;
  cancel_reason: string | null;
  cancel_reason_note: string | null;
  cycle_id: string;
  started_at: string | null;
  source: 'transition' | 'audit' | 'legacy_contact' | 'appointment';
  latest_id: string | null;
  recorded_at: string | null;
  next_at: string | null;
  outcome: keyof typeof outcomes | null;
}

export const levels = {
  critical: { label: 'Kritis', color: 'text-red-700 dark:text-red-400', priority: 4 },
  urgent: { label: 'Mendesak', color: 'text-orange-700 dark:text-orange-400', priority: 3 },
  due: { label: 'Perlu follow-up', color: 'text-yellow-700 dark:text-yellow-400', priority: 2 },
  fresh: { label: 'Baru', color: 'text-blue-700 dark:text-blue-400', priority: 1 },
  planned: { label: 'Terencana', color: 'text-blue-700 dark:text-blue-400', priority: 0 },
};

const day = 86400000;
const format = new Intl.DateTimeFormat('id-ID', {
  timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
});
const shortAppointment = new Intl.DateTimeFormat('id-ID', {
  timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
});
export const formatWib = (iso: string) => format.format(new Date(iso)) + ' WIB';
export const parseWib = (value: string) => Date.parse(value + '+07:00');
export const inputWib = (now: number) => new Date(now + 7 * 3600000).toISOString().slice(0, 16);

export function followUpState(row: FollowUpOrder, now: number) {
  const estimate = !row.next_at && !row.started_at;
  const time = row.service_time?.match(/^([01]\d|2[0-3]):[0-5]\d/)?.[0] || '00:00';
  const anchor = row.next_at || row.started_at;
  const since = anchor ? Date.parse(anchor) : parseWib(row.service_date + 'T' + time);
  const days = Math.floor((now - since) / day);
  let level: keyof typeof levels;
  let detail: string;
  let shortTime: string;
  if (!Number.isFinite(days) || (estimate && days < 0)) {
    level = 'due';
    detail = 'Riwayat belum tercatat';
    shortTime = '';
  } else if (row.next_at && since > now) {
    level = 'planned';
    detail = formatWib(row.next_at);
    shortTime = shortAppointment.format(since).replace(',', '');
  } else {
    level = days >= 7 ? 'critical' : days >= 3 ? 'urgent' : days >= 1 || row.next_at ? 'due' : 'fresh';
    const age = days < 1 ? '< 1 hari' : days + ' hari';
    shortTime = estimate ? 'Est. ' + age : age;
    detail = row.next_at ? 'Terlambat ' + age : estimate ? 'Est. ' + age + ' dari jadwal' :
      row.source === 'legacy_contact' ? age + ' sejak kontak' : age + ' tanpa follow-up';
  }
  return {
    ...row, level, detail, shortTime, ...levels[level], needsAction: levels[level].priority >= 2,
    since: Number.isFinite(since) ? since : now,
  };
}

export type FollowUpRow = ReturnType<typeof followUpState>;
export function prioritize(rows: FollowUpOrder[], now: number) {
  return rows.map(row => followUpState(row, now))
    .sort((a, b) => b.priority - a.priority || a.since - b.since || a.id.localeCompare(b.id));
}

export function summarize(rows: FollowUpRow[]) {
  return rows.reduce((sum, row) => {
    if (row.needsAction) {
      sum.due++;
      sum.amount += Number(row.price) || 0;
      if (row.level === 'critical') sum.critical++;
    }
    return sum;
  }, { due: 0, critical: 0, amount: 0 });
}
