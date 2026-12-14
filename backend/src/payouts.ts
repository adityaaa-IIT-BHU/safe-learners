// Instructor payouts (fortnightly). After each fortnight ends, a draft payout run is prepared from
// the commission ledger: completed lessons and kept late-cancellation fees not yet paid out, with the
// commission and GST fixed when each lesson was confirmed. Only lessons the learner has paid for
// through SafeLearners are included; anything else is listed as "on hold" and picked up by a later run
// once paid. An administrator with Finance approval access approves the run (this assigns the
// commission tax invoice numbers and shows the documents to instructors), then records each bank
// transfer. Nothing here moves money: transfers are made from SafeLearners' bank, as today.
//
//   payoutRuns/{periodStart}                       run summary                      Finance view
//   payoutRuns/{periodStart}/statements/{uid}      one instructor's statement       Finance view
//   users/{uid}/payoutStatements/{periodStart}     the instructor's copy (approved) that instructor
import { onCall, type CallableRequest } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { lastCompletedPeriod, totalsOf, type HeldLine, type PayoutLine, type PayoutStatement } from '../../shared/payouts';
import { DEFAULT_TIMEZONE, dayKey } from '../../shared/time';
import { FieldValue, db, fail, notify, notifyAdmins, requirePermission } from './core';
import { audit } from './finance';

const REGION = 'australia-southeast1';
const opts = { region: REGION, cors: true, timeoutSeconds: 120 };
const runRef = (id: string) => db.doc(`payoutRuns/${id}`);
const money = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const today = () => dayKey(new Date(), DEFAULT_TIMEZONE);
const actorOf = (req: CallableRequest) => ({ uid: req.auth!.uid, name: (req.auth!.token as { email?: string }).email || req.auth!.uid });

function maskBank(b: { bsb?: string; accountNumber?: string } | undefined | null): string | null {
  if (!b?.bsb || !b?.accountNumber) return null;
  const bsb = String(b.bsb).replace(/\D/g, '');
  const acc = String(b.accountNumber).replace(/\D/g, '');
  return `BSB ${bsb.slice(0, 3)}-*** · account ****${acc.slice(-3)}`;
}

/** What the learner actually paid through SafeLearners for this lesson. */
function receivedFor(b: Record<string, any>): number {
  const price = Number(b.price ?? 0);
  if (typeof b.walletPaid === 'number') return money(Math.min(price, b.walletPaid));
  return b.paymentStatus === 'paid' ? price : 0;
}

/** Builds (or rebuilds) the draft run for a period from the ledger entries not yet paid out. */
export async function buildDraft(start: string, end: string, by: string): Promise<{ runId: string; instructors: number; lessons: number; held: number; net: number }> {
  const runId = start;
  const existing = (await runRef(runId).get()).data();
  if (existing && existing.status !== 'draft' && existing.status !== 'cancelled') fail('This payout run is already approved and can’t be rebuilt.');

  const snap = await db.collection('commissionLedger').where('status', 'in', ['completed', 'late_fee']).where('lessonDay', '<=', end).get();
  const entries = snap.docs.map(d => ({ id: d.id, ...d.data() }) as Record<string, any>).filter(e => !e.payoutRunId);
  const bookings = new Map<string, Record<string, any>>();
  for (let i = 0; i < entries.length; i += 300) {
    const refs = entries.slice(i, i + 300).map(e => db.doc(`bookings/${e.bookingId}`));
    if (refs.length) for (const s of await db.getAll(...refs)) if (s.exists) bookings.set(s.id, s.data()!);
  }

  const byInstructor = new Map<string, { name: string; lines: PayoutLine[]; held: HeldLine[] }>();
  for (const e of entries) {
    const b = bookings.get(e.bookingId) ?? {};
    const line: PayoutLine = {
      bookingId: e.bookingId, ref: e.ref ?? null, lessonDay: e.lessonDay, learnerName: b.learnerName ?? null, lessonType: b.lessonType ?? null,
      kind: e.status === 'late_fee' ? 'late_fee' : 'completed', price: money(Number(e.price ?? 0)), rate: Number(e.rate ?? 0), gstIncluded: e.gstIncluded === true,
      commission: money(Number(e.commission ?? 0)), commissionGst: money(Number(e.commissionGst ?? 0)), earnings: money(Number(e.earnings ?? 0)),
    };
    const g = byInstructor.get(e.instructorId) ?? { name: String(e.instructorName ?? 'Instructor'), lines: [] as PayoutLine[], held: [] as HeldLine[] };
    const received = receivedFor(b);
    if (received + 0.004 >= line.price) g.lines.push(line);
    else g.held.push({ ...line, received, reason: received > 0 ? `Part paid (${received.toFixed(2)} of ${line.price.toFixed(2)})` : 'Payment not received through SafeLearners' });
    byInstructor.set(e.instructorId, g);
  }

  // Replace any earlier draft of this period.
  const old = await runRef(runId).collection('statements').get();
  for (let i = 0; i < old.docs.length; i += 400) {
    const batch = db.batch();
    old.docs.slice(i, i + 400).forEach(d => batch.delete(d.ref));
    await batch.commit();
  }
  let lessons = 0, held = 0, net = 0, gross = 0, commission = 0, commissionGst = 0;
  const batch = db.batch();
  for (const [uid, g] of byInstructor) {
    if (!g.lines.length && !g.held.length) continue;
    const banking = (await db.doc(`users/${uid}/private/banking`).get()).data() ?? {};
    const billing = banking.billing ?? {};
    g.lines.sort((a, b) => a.lessonDay.localeCompare(b.lessonDay));
    const totals = totalsOf(g.lines);
    const st: PayoutStatement & Record<string, unknown> = {
      instructorId: uid, instructorName: g.name, runId, periodStart: start, periodEnd: end, status: 'draft',
      lines: g.lines, held: g.held, totals, invoiceNumber: null,
      bankMasked: maskBank(banking.bank), bankMissing: !banking.bank?.accountNumber,
      billingName: billing.businessName ?? g.name, billingAbn: billing.abn ?? null,
    };
    batch.set(runRef(runId).collection('statements').doc(uid), st);
    lessons += totals.lessons; held += g.held.length; net += totals.net; gross += totals.gross; commission += totals.commission; commissionGst += totals.commissionGst;
  }
  const instructors = [...byInstructor.values()].filter(g => g.lines.length || g.held.length).length;
  batch.set(runRef(runId), {
    periodStart: start, periodEnd: end, status: 'draft', instructors,
    totals: { lessons, gross: money(gross), commission: money(commission), commissionGst: money(commissionGst), net: money(net) }, held,
    builtAt: FieldValue.serverTimestamp(), builtBy: by,
    history: FieldValue.arrayUnion({ at: new Date().toISOString(), action: existing ? 'Draft rebuilt' : 'Draft prepared', by }),
  }, { merge: false });
  await batch.commit();
  await audit({ action: 'payout_draft_built', record: `payoutRuns/${runId}`, newStatus: 'draft', by, manual: by !== 'system', detail: `${instructors} instructor(s), ${lessons} lesson(s), net ${net.toFixed(2)}, ${held} on hold` });
  return { runId, instructors, lessons, held, net: money(net) };
}

/** Prepares the draft for the fortnight that just ended (once) and tells the approvers. */
export const payoutDaily = onSchedule({ region: REGION, schedule: 'every day 01:00', timeZone: DEFAULT_TIMEZONE, timeoutSeconds: 300 }, async () => {
  const p = lastCompletedPeriod(today());
  if ((await runRef(p.start).get()).exists) return;
  const r = await buildDraft(p.start, p.end, 'system');
  await notifyAdmins({
    type: 'payout_draft', title: 'Instructor payout run ready for approval',
    body: `Fortnight ${p.start} to ${p.end}: ${r.instructors} instructor(s), ${r.lessons} lesson(s), $${r.net.toFixed(2)} to pay${r.held ? `, ${r.held} lesson(s) on hold` : ''}.`,
    link: '/admin/finance?tab=payouts', email: false,
  });
});

/** Builds or rebuilds a draft now (default: the fortnight that just ended). */
export const payoutBuildNow = onCall(opts, async req => {
  await requirePermission(req, 'finance', 'edit');
  const p = lastCompletedPeriod(today());
  const r = await buildDraft(p.start, p.end, actorOf(req).name);
  return { ok: true, ...r };
});

/** Approves a draft: fixes it, numbers the commission tax invoices and shows the documents to instructors. */
export const payoutApprove = onCall({ ...opts, timeoutSeconds: 300 }, async req => {
  await requirePermission(req, 'finance', 'approve');
  const actor = actorOf(req);
  const runId = String(req.data?.runId ?? '');
  const run = (await runRef(runId).get()).data();
  if (!run) fail('Payout run not found.', 'not-found');
  if (run!.status !== 'draft') fail('Only a run awaiting approval can be approved.');
  const statements = (await runRef(runId).collection('statements').get()).docs;
  // Every ledger entry must still be unpaid (a later run may not take it twice).
  const lines = statements.flatMap(s => (s.data().lines as PayoutLine[]).map(l => l.bookingId));
  for (let i = 0; i < lines.length; i += 300) {
    for (const s of await db.getAll(...lines.slice(i, i + 300).map(id => db.doc(`commissionLedger/${id}`)))) {
      if (s.data()?.payoutRunId) fail('Some lessons in this run were already paid in another run. Rebuild the draft first.');
    }
  }
  // Commission tax invoice numbers: SL-COM-<year>-<sequence>, never reused.
  const counter = db.doc('counters/commission-invoices');
  const payable = statements.filter(s => (s.data().lines as PayoutLine[]).length);
  const first = await db.runTransaction(async tx => {
    const n = Number((await tx.get(counter)).data()?.count ?? 0);
    tx.set(counter, { count: n + payable.length }, { merge: true });
    return n + 1;
  });
  const year = today().slice(0, 4);
  let k = first;
  for (const s of statements) {
    const st = s.data() as PayoutStatement;
    const invoiceNumber = st.lines.length ? `SL-COM-${year}-${String(k++).padStart(5, '0')}` : null;
    const batch = db.batch();
    batch.update(s.ref, { status: 'approved', invoiceNumber, approvedAt: FieldValue.serverTimestamp() });
    batch.set(db.doc(`users/${st.instructorId}/payoutStatements/${runId}`), { ...st, status: 'approved', invoiceNumber, approvedAt: FieldValue.serverTimestamp() });
    for (const l of st.lines) batch.update(db.doc(`commissionLedger/${l.bookingId}`), { payoutRunId: runId });
    await batch.commit();
    if (st.lines.length) {
      await notify(st.instructorId, { type: 'payout', title: `Payout statement for ${st.periodStart} to ${st.periodEnd}`,
        body: `$${st.totals.net.toFixed(2)} for ${st.totals.lessons} lesson(s). Your activity statement, commission tax invoice and payout summary are ready.`, link: '/instructor/payouts' });
    }
  }
  await runRef(runId).update({ status: 'approved', approvedAt: FieldValue.serverTimestamp(), approvedBy: actor.name,
    history: FieldValue.arrayUnion({ at: new Date().toISOString(), action: 'Approved', by: actor.name }) });
  await audit({ action: 'payout_approved', record: `payoutRuns/${runId}`, previousStatus: 'draft', newStatus: 'approved', by: actor.name, manual: true, detail: `${payable.length} statement(s), net ${Number(run!.totals?.net ?? 0).toFixed(2)}` });
  return { ok: true, statements: payable.length };
});

/** Records the bank transfer to one instructor (the money is sent from SafeLearners' bank). */
export const payoutMarkPaid = onCall(opts, async req => {
  await requirePermission(req, 'finance', 'approve');
  const actor = actorOf(req);
  const runId = String(req.data?.runId ?? '');
  const uid = String(req.data?.instructorId ?? '');
  const reference = String(req.data?.reference ?? '').trim().slice(0, 120);
  const paidDate = String(req.data?.paidDate ?? '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(paidDate) || paidDate > today()) fail('Enter the date the transfer was made.', 'invalid-argument');
  if (reference.length < 2) fail('Enter the bank transfer reference.', 'invalid-argument');
  const ref = runRef(runId).collection('statements').doc(uid);
  const st = (await ref.get()).data() as PayoutStatement | undefined;
  if (!st) fail('Statement not found.', 'not-found');
  if (st!.status !== 'approved') fail(st!.status === 'paid' ? 'This payout is already recorded as paid.' : 'Approve the run first.');
  const update = { status: 'paid', paidDate, paidReference: reference, paidAt: FieldValue.serverTimestamp(), paidBy: actor.name };
  await ref.update(update);
  await db.doc(`users/${uid}/payoutStatements/${runId}`).set(update, { merge: true });
  const rest = (await runRef(runId).collection('statements').where('status', '==', 'approved').get()).docs.filter(d => (d.data().lines as unknown[]).length);
  if (!rest.length) await runRef(runId).update({ status: 'paid', paidAt: FieldValue.serverTimestamp(), history: FieldValue.arrayUnion({ at: new Date().toISOString(), action: 'All transfers recorded', by: actor.name }) });
  await audit({ action: 'payout_paid', record: `payoutRuns/${runId}/statements/${uid}`, previousStatus: 'approved', newStatus: 'paid', by: actor.name, manual: true, detail: `${st!.totals.net.toFixed(2)} · ref ${reference} · ${paidDate}` });
  await notify(uid, { type: 'payout', title: 'Payout sent', body: `$${st!.totals.net.toFixed(2)} was transferred on ${paidDate} (reference ${reference}).`, link: '/instructor/payouts' });
  return { ok: true, runPaid: !rest.length };
});

/** Cancels a draft (nothing was approved or paid). A new draft can be built afterwards. */
export const payoutCancel = onCall(opts, async req => {
  await requirePermission(req, 'finance', 'edit');
  const actor = actorOf(req);
  const runId = String(req.data?.runId ?? '');
  const reason = String(req.data?.reason ?? '').trim();
  if (reason.length < 3) fail('Please give a reason.', 'invalid-argument');
  const run = (await runRef(runId).get()).data();
  if (!run) fail('Payout run not found.', 'not-found');
  if (run!.status !== 'draft') fail('Only a run awaiting approval can be cancelled.');
  await runRef(runId).update({ status: 'cancelled', history: FieldValue.arrayUnion({ at: new Date().toISOString(), action: `Cancelled: ${reason}`, by: actor.name }) });
  await audit({ action: 'payout_cancelled', record: `payoutRuns/${runId}`, previousStatus: 'draft', newStatus: 'cancelled', by: actor.name, manual: true, detail: reason });
  return { ok: true };
});
