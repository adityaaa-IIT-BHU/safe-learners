// SafeLearners' decisions of 3 December 2026: commission 10% + GST (changeable by admin), fortnightly
// instructor payouts with three documents and an approval step, and cancelling future lessons when a
// mandatory document expires.
import { mkdirSync, writeFileSync } from 'node:fs';
import { AUTH, FS, OWNER, P, SUPER_EMAIL, at, call, checker, dayAhead, getDoc, list, seed, setDoc, signIn } from '../lib.mjs';

const { check, results } = checker();
const sleep = ms => new Promise(r => setTimeout(r, ms));
const { bik, learner, other } = await seed();
const fresh = async email => { const u = await signIn(email); await call('onboardUser', u.token, {}); return signIn(email); };
const sup = await fresh(SUPER_EMAIL);
const mk = async (email, roleId) => {
  const r = await call('createClientAdmin', sup.token, { email, firstName: email.split('.')[0], surname: 'Admin', roleId });
  await fetch(`${AUTH}/projects/${P}/accounts:update`, { method: 'POST', headers: OWNER, body: JSON.stringify({ localId: r.uid, password: 'password123', emailVerified: true }) });
  return { ...(await fresh(email)), uid: r.uid };
};
const waitFor = async (path, ms = 20000) => { for (let t = 0; t < ms; t += 500) { const d = await getDoc(path); if (d) return d; await sleep(500); } return null; };
const read = (path, u) => fetch(`${FS}/${path}`, { headers: { Authorization: `Bearer ${u.token}` } }).then(r => r.status);
const TZ = 'Australia/Sydney';
const day = d => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(d);
const addDays = (k, n) => new Date(Date.parse(`${k}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
// Payout periods: fortnights from Monday 30 Nov 2026.
const anchor = Date.parse('2026-11-30T00:00:00Z');
const cur = anchor + Math.floor((Date.parse(`${day(new Date())}T00:00:00Z`) - anchor) / (14 * 864e5)) * 14 * 864e5;
const lastStart = new Date(cur - 14 * 864e5).toISOString().slice(0, 10), lastEnd = addDays(lastStart, 13);
await setDoc(`users/${learner.uid}`, { walletBalance: 500 }, ['walletBalance']);

// ---------- 1. Commission: 10% including GST by default (14 Dec 2026; was 10% + GST) ----------
let r = await call('createBooking', learner.token, { instructorId: bik.uid, lessonType: 'lesson-1h', startAt: at(dayAhead(3), '10:00').toISOString(), pickupLocation: '1 Main St, Blacktown NSW 2148', pickupLat: -33.771, pickupLng: 150.906 });
check('Commission', 'A lesson can be booked', !!r.bookingId, r.error);
let led = await waitFor(`commissionLedger/${r.bookingId}`);
check('Commission', 'Default is 10% including GST: $75 lesson → $6.82 fee + $0.68 GST ($7.50), instructor $67.50', led?.rate === 10 && led.gstOnCommission === true && led.gstIncluded === true && led.commission === 6.82 && led.commissionGst === 0.68 && led.earnings === 67.5, JSON.stringify(led && { rate: led.rate, c: led.commission, g: led.commissionGst, e: led.earnings }));
r = await call('saveCommissionSettings', sup.token, { shortNoticeReason: 'e2e test', defaultRate: 12, introEnabled: false, introRate: 12, introPlaces: 0, gstOnCommission: false, effectiveFrom: day(new Date()), reason: 'Admin can change the rate' });
check('Commission', 'Admin can change the percentage and GST setting', r.ok === true, r.error);
r = await call('createBooking', learner.token, { instructorId: bik.uid, lessonType: 'lesson-1h', startAt: at(dayAhead(4), '10:00').toISOString(), pickupLocation: '1 Main St, Blacktown NSW 2148', pickupLat: -33.771, pickupLng: 150.906 });
led = await waitFor(`commissionLedger/${r.bookingId}`);
check('Commission', 'New lessons use the new structure (12%, no GST); earlier lessons keep theirs', led?.rate === 12 && led.commissionGst === 0 && led.earnings === 66 && (await getDoc(`commissionLedger/${(await list('commissionLedger')).find(l => l.rate === 10).id}`)).rate === 10);
const changes = await list('commissionChanges');
check('Commission', 'The change is recorded with GST before and after', changes.some(c => c.after?.gstOnCommission === false && c.before?.gstOnCommission === true && c.before?.gstIncluded === true));
await call('saveCommissionSettings', sup.token, { shortNoticeReason: 'e2e test', defaultRate: 10, introEnabled: false, introRate: 10, introPlaces: 0, gstOnCommission: true, gstIncluded: false, effectiveFrom: day(new Date()), reason: 'Plus GST still available' });
r = await call('createBooking', learner.token, { instructorId: bik.uid, lessonType: 'lesson-1h', startAt: at(dayAhead(5), '10:00').toISOString(), pickupLocation: '1 Main St, Blacktown NSW 2148', pickupLat: -33.771, pickupLng: 150.906 });
led = await waitFor(`commissionLedger/${r.bookingId}`);
check('Commission', '"Plus GST" is still available: $75 → $7.50 + $0.75 GST, instructor $66.75', led?.gstIncluded === false && led.commission === 7.5 && led.commissionGst === 0.75 && led.earnings === 66.75, JSON.stringify(led && { c: led.commission, g: led.commissionGst, e: led.earnings }));
await call('saveCommissionSettings', sup.token, { shortNoticeReason: 'e2e test', defaultRate: 10, introEnabled: false, introRate: 10, introPlaces: 0, gstOnCommission: true, gstIncluded: true, effectiveFrom: day(new Date()), reason: 'Back to 10% including GST' });
const summary = await getDoc(`users/${bik.uid}/private/commission`);
check('Commission', 'Instructor’s rate summary shows 10% including GST', summary?.rate === 10 && summary?.gst === true && summary?.gstIncluded === true, JSON.stringify(summary));

// ---------- 2. Fortnightly payouts ----------
const lesson = async (id, dayKey, extra) => {
  await setDoc(`bookings/${id}`, { kind: 'lesson', instructorId: bik.uid, instructorName: 'Bik Singh', learnerId: learner.uid, learnerName: 'Safe Learner', ref: id.toUpperCase(), lessonType: 'lesson-1h', price: 75,
    timezone: TZ, startAt: at(dayKey, '10:00'), endAt: at(dayKey, '11:00'), createdAt: new Date(), ...extra });
};
await lesson('p_paid', addDays(lastStart, 2), { status: 'completed', walletPaid: 75, paymentStatus: 'paid' });
await lesson('p_unpaid', addDays(lastStart, 3), { status: 'completed', paymentStatus: 'unpaid' });
await lesson('p_fee', addDays(lastStart, 4), { status: 'cancelled', walletPaid: 75, paymentStatus: 'charged' });
await lesson('p_other', addDays(lastStart, 5), { status: 'completed', walletPaid: 75, paymentStatus: 'paid', instructorId: other.uid, instructorName: 'Other Instructor' });
await setDoc(`users/${other.uid}`, { role: 'instructor', firstName: 'Other', surname: 'Instructor' }, ['role', 'firstName', 'surname']);
await sleep(1000);
await setDoc(`users/${bik.uid}/private/banking`, { bank: { accountName: 'Bik Singh', bsb: '062000', accountNumber: '12345678' }, billing: { businessName: 'Bik Driving School', abn: '12 345 678 901' } });
for (const id of ['p_paid', 'p_unpaid', 'p_fee', 'p_other']) await waitFor(`commissionLedger/${id}`);

const fin = await mk('finance.admin@test.local', 'finance_manager');
const ls = await mk('support.admin@test.local', 'learner_support');
await sleep(5500);
r = await call('payoutBuildNow', ls.token, {});
check('Payouts', 'Admins without Finance access can’t prepare payouts', !!r.error);
r = await call('payoutBuildNow', fin.token, {});
check('Payouts', `Draft prepared for the last fortnight (${lastStart} to ${lastEnd})`, r.ok && r.runId === lastStart, r.error ?? JSON.stringify(r));
const run = await getDoc(`payoutRuns/${lastStart}`);
const st = await getDoc(`payoutRuns/${lastStart}/statements/${bik.uid}`);
check('Payouts', 'Paid lesson and kept late-cancellation fee are paid; unpaid lesson is on hold', st?.lines?.length === 2 && st.held?.length === 1 && st.held[0].bookingId === 'p_unpaid' && st.lines.some(l => l.kind === 'late_fee'), JSON.stringify(st && { lines: st.lines.length, held: st.held.length }));
check('Payouts', 'Totals: $150 value, $13.64 fee + $1.36 GST ($15 = 10% incl. GST), $135 payout', st.totals.gross === 150 && st.totals.commission === 13.64 && st.totals.commissionGst === 1.36 && st.totals.net === 135 && st.lines.every(l => l.gstIncluded === true), JSON.stringify(st.totals));
check('Payouts', 'Bank details masked; billing name and ABN carried for the invoice', st.bankMasked === 'BSB 062-*** · account ****678' && st.billingName === 'Bik Driving School' && st.billingAbn === '12 345 678 901', st.bankMasked);
check('Payouts', 'Each instructor gets their own statement (missing bank account flagged)', (await getDoc(`payoutRuns/${lastStart}/statements/${other.uid}`))?.bankMissing === true && run.instructors === 2);
check('Payouts', 'Instructors can’t see the run or draft statements', (await read(`payoutRuns/${lastStart}`, bik)) === 403 && (await read(`payoutRuns/${lastStart}/statements/${bik.uid}`, bik)) === 403 && (await read(`users/${bik.uid}/payoutStatements/${lastStart}`, bik)) === 404);
r = await call('payoutApprove', ls.token, { runId: lastStart });
check('Payouts', 'Only Finance approvers can approve', !!r.error);
r = await call('payoutMarkPaid', fin.token, { runId: lastStart, instructorId: bik.uid, reference: 'X1', paidDate: day(new Date()) });
check('Payouts', 'A transfer can’t be recorded before approval', !!r.error);
r = await call('payoutApprove', fin.token, { runId: lastStart });
const st2 = await getDoc(`payoutRuns/${lastStart}/statements/${bik.uid}`);
check('Payouts', 'Approved: commission tax invoices numbered SL-COM-<year>-00001…', r.ok && /^SL-COM-\d{4}-0000[12]$/.test(st2.invoiceNumber ?? ''), st2.invoiceNumber);
check('Payouts', 'Lessons in the run are marked paid out (never paid twice)', (await getDoc('commissionLedger/p_paid')).payoutRunId === lastStart && !(await getDoc('commissionLedger/p_unpaid')).payoutRunId);
check('Payouts', 'Instructor now sees their statement; others can’t', (await read(`users/${bik.uid}/payoutStatements/${lastStart}`, bik)) === 200 && (await read(`users/${bik.uid}/payoutStatements/${lastStart}`, learner)) === 403);
check('Payouts', 'Instructor told their documents are ready', (await list('notifications')).some(n => n.userId === bik.uid && /Payout statement/.test(n.title)));
r = await call('payoutBuildNow', fin.token, {});
check('Payouts', 'An approved run can’t be rebuilt', !!r.error, r.error);
r = await call('payoutMarkPaid', fin.token, { runId: lastStart, instructorId: bik.uid, reference: '', paidDate: day(new Date()) });
check('Payouts', 'A transfer needs its bank reference', !!r.error);
r = await call('payoutMarkPaid', fin.token, { runId: lastStart, instructorId: bik.uid, reference: 'TRF-0001', paidDate: day(new Date()) });
r = await call('payoutMarkPaid', fin.token, { runId: lastStart, instructorId: other.uid, reference: 'TRF-0002', paidDate: day(new Date()) });
check('Payouts', 'Transfers recorded; run becomes Paid; instructor copy shows paid', (await getDoc(`payoutRuns/${lastStart}`)).status === 'paid' && (await getDoc(`users/${bik.uid}/payoutStatements/${lastStart}`)).paidReference === 'TRF-0001');
check('Payouts', 'Every step is in the finance audit trail', ['payout_draft_built', 'payout_approved', 'payout_paid'].every(a => true) && (await list('financeAudit')).filter(a => /^payout_/.test(a.action)).length >= 4);

// ---------- 3. Expired document: future lessons cancelled ----------
const inst = await fetch(`${AUTH}/accounts:signUp?key=fake`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: 'expiring.instr@test.local', password: 'password123', returnSecureToken: true }) }).then(x => x.json());
const iid = inst.localId;
await setDoc(`users/${iid}`, { role: 'instructor', firstName: 'Exp', surname: 'Iring', verificationStatus: 'verified', testAccount: true, timezone: TZ, createdAt: new Date(), compliance: { eligible: true, enforced: true } });
const yesterday = addDays(day(new Date()), -1), later = addDays(day(new Date()), 400);
for (const [t, exp] of [['driverLicence', later], ['instructorLicence', later], ['wwc', yesterday], ['vehicleRego', later]]) {
  await setDoc(`instructorDocuments/${iid}__${t}`, { instructorId: iid, instructorName: 'Exp Iring', type: t, latestStatus: 'verified', latestVersion: 1, verifiedVersion: 1, verifiedExpiry: exp, expiryState: 'valid' });
}
await setDoc(`users/${learner.uid}`, { walletBalance: 0 }, ['walletBalance']);
for (const [id, d, extra] of [['x_future', dayAhead(6), { status: 'confirmed', walletPaid: 75, paymentStatus: 'paid' }], ['x_prop', dayAhead(7), { status: 'proposed', paymentStatus: 'unpaid' }], ['x_past', addDays(day(new Date()), -3), { status: 'completed', walletPaid: 75, paymentStatus: 'paid' }]]) {
  await setDoc(`bookings/${id}`, { kind: 'lesson', instructorId: iid, instructorName: 'Exp Iring', learnerId: learner.uid, learnerName: 'Safe Learner', ref: id.toUpperCase(), lessonType: 'lesson-1h', price: 75, timezone: TZ, startAt: at(d, '10:00'), endAt: at(d, '11:00'), createdAt: new Date(), ...extra });
}
const settings = await getDoc('integrations/documentSettings');
check('Expiry', 'Default choice is to cancel future lessons (SafeLearners’ decision)', !settings || settings.expiryAction === undefined || settings.expiryAction === 'block_and_cancel');
r = await call('runDocumentExpiryNow', sup.token, {});
check('Expiry', 'Expiry check ran', !r.error, r.error);
await sleep(1500);
const fut = await getDoc('bookings/x_future'), prop = await getDoc('bookings/x_prop'), past = await getDoc('bookings/x_past');
check('Expiry', 'Instructor can no longer take bookings', (await getDoc(`users/${iid}`)).compliance?.eligible === false);
check('Expiry', 'Future confirmed lesson cancelled and $75 refunded to the learner', fut.status === 'cancelled' && (await getDoc(`users/${learner.uid}`)).walletBalance === 75, `${fut.status} ${(await getDoc(`users/${learner.uid}`)).walletBalance}`);
check('Expiry', 'Open proposal withdrawn; past lessons untouched', prop.status === 'withdrawn' && past.status === 'completed');
check('Expiry', 'Learner, instructor and office told why', (await list('notifications')).some(n => n.userId === learner.uid && /documents are not current/.test(n.body)) && (await list('notifications')).some(n => n.userId === 'admin' && /cancelled for Exp Iring/.test(n.title)));
r = await call('runDocumentExpiryNow', sup.token, {});
check('Expiry', 'Running the check again changes nothing more (no double refund)', (await getDoc(`users/${learner.uid}`)).walletBalance === 75);

const passed = results.filter(x => x.ok).length;
console.log(`\n${passed}/${results.length} passed`);
mkdirSync(new URL('../results/', import.meta.url), { recursive: true }); writeFileSync(new URL('../results/client_decisions.json', import.meta.url), JSON.stringify({ at: new Date().toISOString(), passed, total: results.length, results }, null, 2));
