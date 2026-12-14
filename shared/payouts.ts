// Instructor payouts: fortnightly payout periods, statement shapes and the documents produced for
// each instructor (activity statement, commission tax invoice, payout summary). Agreed with
// SafeLearners on 3 December 2026: paid every fortnight by bank transfer, each run approved by an
// administrator with Finance approval access (Bik Singh or Mandeep Singh).

/** First day of the first fortnightly period (a Monday, Sydney). Periods run Monday to Sunday, 14 days. */
export const PAYOUT_ANCHOR = '2026-11-30';
export const PAYOUT_PERIOD_DAYS = 14;

const DAY_MS = 86_400_000;
const toMs = (day: string) => Date.parse(`${day}T00:00:00Z`);
const toDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** The fortnight (YYYY-MM-DD start and end, inclusive) that contains `day`. */
export function payoutPeriodOf(day: string): { start: string; end: string } {
  const n = Math.floor((toMs(day) - toMs(PAYOUT_ANCHOR)) / (PAYOUT_PERIOD_DAYS * DAY_MS));
  const start = toMs(PAYOUT_ANCHOR) + n * PAYOUT_PERIOD_DAYS * DAY_MS;
  return { start: toDay(start), end: toDay(start + (PAYOUT_PERIOD_DAYS - 1) * DAY_MS) };
}

/** The most recent fortnight that has fully ended before `today`. */
export function lastCompletedPeriod(today: string): { start: string; end: string } {
  const current = payoutPeriodOf(today);
  return payoutPeriodOf(toDay(toMs(current.start) - DAY_MS));
}

export type PayoutRunStatus = 'draft' | 'approved' | 'paid' | 'cancelled';
export const PAYOUT_RUN_STATUS: Record<PayoutRunStatus, { label: string; tone: 'slate' | 'amber' | 'blue' | 'green' | 'red' }> = {
  draft: { label: 'Awaiting approval', tone: 'amber' },
  approved: { label: 'Approved – to transfer', tone: 'blue' },
  paid: { label: 'Paid', tone: 'green' },
  cancelled: { label: 'Cancelled', tone: 'slate' },
};

export type StatementStatus = 'draft' | 'approved' | 'paid';

export interface PayoutLine {
  bookingId: string;
  ref: string | null;
  lessonDay: string;
  learnerName: string | null;
  lessonType: string | null;
  /** completed lesson, or a kept late-cancellation fee (shared like a normal lesson). */
  kind: 'completed' | 'late_fee';
  price: number;
  rate: number;
  /** The rate includes GST (10% incl. GST) rather than GST added on top. */
  gstIncluded?: boolean;
  commission: number;
  commissionGst: number;
  earnings: number;
}

export interface HeldLine extends PayoutLine {
  /** Why it is not paid in this run (it is picked up automatically by a later run once resolved). */
  reason: string;
  received: number;
}

export interface PayoutTotals { lessons: number; gross: number; commission: number; commissionGst: number; net: number }

export interface PayoutStatement {
  instructorId: string;
  instructorName: string;
  runId: string;
  periodStart: string;
  periodEnd: string;
  status: StatementStatus;
  lines: PayoutLine[];
  held: HeldLine[];
  totals: PayoutTotals;
  /** Commission tax invoice number, given when the run is approved. */
  invoiceNumber: string | null;
  /** Masked bank details for the payout summary (e.g. BSB 062-*** account ****789). */
  bankMasked: string | null;
  bankMissing: boolean;
  paidDate?: string | null;
  paidReference?: string | null;
}

const money = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export function totalsOf(lines: PayoutLine[]): PayoutTotals {
  return {
    lessons: lines.length,
    gross: money(lines.reduce((s, l) => s + l.price, 0)),
    commission: money(lines.reduce((s, l) => s + l.commission, 0)),
    commissionGst: money(lines.reduce((s, l) => s + l.commissionGst, 0)),
    net: money(lines.reduce((s, l) => s + l.earnings, 0)),
  };
}

/** Business details printed on the documents. */
export const SELLER = { brand: 'Safe Learners', name: 'AM & BN Group Pty Ltd t/as Safe Learners Driver Education', abn: '74 679 772 840', email: 'info@safelearners.com.au' };
