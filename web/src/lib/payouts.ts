// Instructor payout documents, built in the browser from a stored statement (jsPDF loads only when
// needed): the activity statement (lessons in the fortnight), the commission tax invoice (SafeLearners'
// service fee to the instructor, with GST) and the payout summary (what is transferred).
import { SELLER, type PayoutStatement } from '@shared/payouts';
import { LESSON_TYPES, type LessonType } from '@shared/domain';

export type StatementDoc = PayoutStatement & { id?: string; billingName?: string | null; billingAbn?: string | null };

const aud = (n: number) => `$${(Math.round(n * 100) / 100).toFixed(2)}`;
const auDate = (iso: string | null | undefined) => (iso ? iso.split('-').reverse().join('/') : '—');
const lessonLabel = (t: string | null, kind: string) => (kind === 'late_fee' ? 'Late-cancellation fee' : (t && LESSON_TYPES[t as LessonType]?.label) || 'Lesson');

async function start(title: string, st: StatementDoc, meta: [string, string][]) {
  const { jsPDF } = await import('jspdf');
  const pdf = new jsPDF({ unit: 'pt', format: 'a4' });
  const W = pdf.internal.pageSize.getWidth();
  const M = 48;
  pdf.setFont('helvetica', 'bold').setFontSize(18).setTextColor(20).text(SELLER.brand, M, 56);
  pdf.setFontSize(title.length > 18 ? 16 : 20).text(title, W - M, 56, { align: 'right' });
  pdf.setFont('helvetica', 'normal').setFontSize(9).setTextColor(90).text([SELLER.name, `ABN ${SELLER.abn}`, SELLER.email], M, 72);
  let ry = 76;
  for (const [k, v] of meta) { pdf.setTextColor(110).text(k, W - M - 170, ry); pdf.setTextColor(20).text(v, W - M, ry, { align: 'right' }); ry += 14; }
  let y = Math.max(122, ry + 14);
  pdf.setTextColor(110).setFontSize(9).text(title === 'TAX INVOICE' ? 'BILL TO' : 'INSTRUCTOR', M, y);
  pdf.setTextColor(20).setFontSize(11).setFont('helvetica', 'bold').text(st.billingName || st.instructorName, M, y + 15);
  pdf.setFont('helvetica', 'normal').setFontSize(9.5).setTextColor(90);
  const who = [st.billingName && st.billingName !== st.instructorName ? st.instructorName : '', st.billingAbn ? `ABN ${st.billingAbn}` : ''].filter(Boolean);
  if (who.length) pdf.text(who, M, y + 29);
  y += 58;
  return { pdf, W, M, y };
}

function table(pdf: any, M: number, W: number, y: number, head: string[], rows: string[][], align: ('l' | 'r')[], widths: number[]) {
  const xs: number[] = [];
  let x = M;
  for (const w of widths) { xs.push(x); x += w * (W - 2 * M); }
  const at = (i: number) => (align[i] === 'r' ? xs[i] + widths[i] * (W - 2 * M) : xs[i]);
  pdf.setDrawColor(200).line(M, y, W - M, y);
  y += 14;
  pdf.setFontSize(8.5).setTextColor(110).setFont('helvetica', 'bold');
  head.forEach((h, i) => pdf.text(h, at(i), y, { align: align[i] === 'r' ? 'right' : 'left' }));
  y += 7; pdf.line(M, y, W - M, y);
  pdf.setFont('helvetica', 'normal').setTextColor(20).setFontSize(9);
  for (const r of rows) {
    y += 14;
    if (y > 780) { pdf.addPage(); y = 56; }
    r.forEach((c, i) => pdf.text(c, at(i), y, { align: align[i] === 'r' ? 'right' : 'left' }));
  }
  y += 8; pdf.line(M, y, W - M, y);
  return y;
}

function sums(pdf: any, W: number, M: number, y: number, rows: [string, string, boolean?][]) {
  for (const [k, v, bold] of rows) {
    y += 16;
    pdf.setFont('helvetica', bold ? 'bold' : 'normal').setFontSize(bold ? 10.5 : 9.5).setTextColor(20).text(k, W - M - 110, y, { align: 'right' }).text(v, W - M, y, { align: 'right' });
  }
  return y;
}

const period = (st: StatementDoc) => `${auDate(st.periodStart)} – ${auDate(st.periodEnd)}`;
const fileBase = (st: StatementDoc) => `${st.instructorName.replace(/[^A-Za-z0-9]+/g, '_')}_${st.periodStart}`;

/** Every lesson (and kept late-cancellation fee) in the fortnight, with the split of each. */
export async function downloadActivityStatement(st: StatementDoc) {
  const { pdf, W, M, y: y0 } = await start('ACTIVITY STATEMENT', st, [['Period', period(st)], ['Lessons', String(st.totals.lessons)], ['Status', st.status === 'paid' ? 'Paid' : st.status === 'approved' ? 'Approved' : 'Draft']]);
  let y = table(pdf, M, W, y0, ['Date', 'Booking', 'Learner', 'Lesson', 'Price', 'Fee', 'GST', 'You earn'],
    st.lines.map(l => [auDate(l.lessonDay), l.ref ?? '—', (l.learnerName ?? '—').slice(0, 22), lessonLabel(l.lessonType, l.kind).slice(0, 26), aud(l.price), `${aud(l.commission)} (${l.rate}%${l.gstIncluded ? ' incl. GST' : ''})`, aud(l.commissionGst), aud(l.earnings)]),
    ['l', 'l', 'l', 'l', 'r', 'r', 'r', 'r'], [0.1, 0.12, 0.16, 0.2, 0.1, 0.13, 0.08, 0.11]);
  y = sums(pdf, W, M, y, [['Lesson value', aud(st.totals.gross)], ['Service fee', `-${aud(st.totals.commission)}`], ['GST on service fee', `-${aud(st.totals.commissionGst)}`], ['Your earnings', aud(st.totals.net), true]]);
  if (st.held?.length) {
    y += 26;
    pdf.setFont('helvetica', 'bold').setFontSize(10).text('On hold (paid in a later fortnight once the learner has paid)', M, y);
    table(pdf, M, W, y + 6, ['Date', 'Booking', 'Learner', 'Reason', 'Your earnings'],
      st.held.map(h => [auDate(h.lessonDay), h.ref ?? '—', (h.learnerName ?? '—').slice(0, 22), h.reason.slice(0, 48), aud(h.earnings)]), ['l', 'l', 'l', 'l', 'r'], [0.12, 0.14, 0.2, 0.4, 0.14]);
  }
  pdf.save(`Activity_statement_${fileBase(st)}.pdf`);
}

/** SafeLearners' service fee (commission) charged to the instructor for the fortnight, with GST. */
export async function downloadCommissionInvoice(st: StatementDoc) {
  const gst = st.totals.commissionGst > 0;
  const { pdf, W, M, y: y0 } = await start(gst ? 'TAX INVOICE' : 'INVOICE', st, [['Invoice number', st.invoiceNumber ?? 'Issued on approval'], ['Period', period(st)], ['Status', 'Paid by deduction from payout']]);
  const byRate = new Map<string, { rate: number; incl: boolean; n: number; fee: number; gst: number }>();
  for (const l of st.lines) {
    const k = `${l.rate}|${l.gstIncluded === true}`;
    const r = byRate.get(k) ?? { rate: l.rate, incl: l.gstIncluded === true, n: 0, fee: 0, gst: 0 };
    r.n++; r.fee += l.commission; r.gst += l.commissionGst; byRate.set(k, r);
  }
  let y = table(pdf, M, W, y0, ['Description', 'Lessons', 'Amount', 'GST', 'Total'],
    [...byRate.values()].map(r => [`Safe Learners service fee (${r.rate}% of lesson value${r.incl ? ', including GST' : ''}), ${period(st)}`, String(r.n), aud(r.fee), aud(r.gst), aud(r.fee + r.gst)]),
    ['l', 'r', 'r', 'r', 'r'], [0.52, 0.1, 0.13, 0.12, 0.13]);
  y = sums(pdf, W, M, y, [['Subtotal', aud(st.totals.commission)], [gst ? 'GST (10%)' : 'Tax', aud(st.totals.commissionGst)], ['Total (AUD)', aud(st.totals.commission + st.totals.commissionGst), true], ['Amount due', '$0.00']]);
  pdf.setFont('helvetica', 'normal').setFontSize(8.5).setTextColor(110).text(['Nothing to pay: this fee was deducted from the lesson payments Safe Learners collected for you in this period.', 'Lesson-by-lesson details are in your activity statement.'], M, y + 30);
  pdf.save(`Tax_invoice_${st.invoiceNumber ?? fileBase(st)}.pdf`);
}

/** What is paid to the instructor for the fortnight, and how. */
export async function downloadPayoutSummary(st: StatementDoc) {
  const { pdf, W, M, y: y0 } = await start('PAYOUT SUMMARY', st, [['Period', period(st)], ['Tax invoice', st.invoiceNumber ?? '—'], ['Status', st.status === 'paid' ? `Paid ${auDate(st.paidDate)}` : 'To be transferred']]);
  let y = sums(pdf, W, M, y0 - 10, [
    [`Lesson value (${st.totals.lessons} lesson${st.totals.lessons === 1 ? '' : 's'})`, aud(st.totals.gross)],
    ['Less service fee', `-${aud(st.totals.commission)}`],
    ['Less GST on service fee', `-${aud(st.totals.commissionGst)}`],
    ['Payout', aud(st.totals.net), true],
  ]);
  y += 30;
  pdf.setFont('helvetica', 'normal').setFontSize(9.5).setTextColor(40);
  const lines = [
    `Paid by bank transfer to ${st.bankMasked ?? 'your bank account (not yet provided – please add it in Settings)'}.`,
    st.status === 'paid' ? `Transferred on ${auDate(st.paidDate)}, reference ${st.paidReference}.` : 'Payouts are made every fortnight after approval by Safe Learners.',
    st.held?.length ? `${st.held.length} lesson(s) are on hold until the learner has paid; they will be included in a later payout.` : '',
  ].filter(Boolean);
  pdf.text(lines, M, y);
  pdf.save(`Payout_summary_${fileBase(st)}.pdf`);
}

/** All statements of a run as a spreadsheet (CSV) for the transfer and for the accountant. */
export function downloadRunCsv(runId: string, statements: StatementDoc[]) {
  const head = ['Instructor', 'Billing name', 'ABN', 'Lessons', 'Lesson value', 'Service fee', 'GST on fee', 'Payout', 'On hold', 'Bank', 'Invoice', 'Status', 'Paid date', 'Reference'];
  const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = statements.map(s => [s.instructorName, s.billingName ?? '', s.billingAbn ?? '', s.totals.lessons, s.totals.gross.toFixed(2), s.totals.commission.toFixed(2), s.totals.commissionGst.toFixed(2), s.totals.net.toFixed(2), s.held?.length ?? 0, s.bankMasked ?? 'MISSING', s.invoiceNumber ?? '', s.status, s.paidDate ?? '', s.paidReference ?? '']);
  const csv = [head, ...rows].map(r => r.map(esc).join(',')).join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
  a.download = `Payout_run_${runId}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}

/** A ledger line as the instructor can read it (commissionLedger). */
export interface PeriodLine { lessonDay: string; ref?: string | null; price: number; rate: number; gstIncluded?: boolean; commission: number; commissionGst?: number; earnings: number; status: string }

/**
 * Monthly, quarterly or annual statement (Independent Contractor Agreement, clause 2(c)): every lesson
 * and kept late-cancellation fee in the period, with the commission and the instructor's earnings.
 */
export async function downloadPeriodStatement(o: { kind: 'Monthly' | 'Quarterly' | 'Annual'; label: string; from: string; to: string; instructorName: string; billingName?: string | null; billingAbn?: string | null; lines: PeriodLine[] }) {
  const lines = [...o.lines].sort((a, b) => a.lessonDay.localeCompare(b.lessonDay));
  const sum = (f: (l: PeriodLine) => number) => Math.round(lines.reduce((a, l) => a + f(l), 0) * 100) / 100;
  const totals = { gross: sum(l => l.price), commission: sum(l => l.commission), gst: sum(l => l.commissionGst ?? 0), net: sum(l => l.earnings) };
  const st = { instructorName: o.instructorName, billingName: o.billingName, billingAbn: o.billingAbn } as StatementDoc;
  const { pdf, W, M, y: y0 } = await start(`${o.kind.toUpperCase()} STATEMENT`, st, [['Period', o.label], ['Dates', `${auDate(o.from)} – ${auDate(o.to)}`], ['Lessons', String(lines.length)]]);
  let y = lines.length
    ? table(pdf, M, W, y0, ['Date', 'Booking', 'Lesson value', 'Commission', 'GST', 'You earn'],
      lines.map(l => [auDate(l.lessonDay), `${l.ref ?? '—'}${l.status === 'late_fee' ? ' (late fee)' : ''}`, aud(l.price), `${aud(l.commission)} (${l.rate}%${l.gstIncluded ? ' incl. GST' : ''})`, aud(l.commissionGst ?? 0), aud(l.earnings)]),
      ['l', 'l', 'r', 'r', 'r', 'r'], [0.14, 0.26, 0.14, 0.2, 0.11, 0.15])
    : (pdf.setFontSize(10).setTextColor(90).text('No lessons in this period.', M, y0 + 10), y0 + 16);
  y = sums(pdf, W, M, y, [['Lesson value', aud(totals.gross)], ['Commission', `-${aud(totals.commission)}`], ['GST on commission', `-${aud(totals.gst)}`], ['Your earnings', aud(totals.net), true]]);
  pdf.setFont('helvetica', 'normal').setFontSize(8.5).setTextColor(110).text(['Payouts, tax invoices and bank transfers are shown on your fortnightly payout documents.', 'This statement is provided under clause 2(c) of your Independent Contractor Agreement.'], M, y + 30);
  pdf.save(`${o.kind}_statement_${o.instructorName.replace(/[^A-Za-z0-9]+/g, '_')}_${o.from}.pdf`);
}
