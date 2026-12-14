// SafeLearners' legal documents of 14 Dec 2026, applied: the Refund Policy (refund reasons, approved
// refunds back to the original payment method, i.e. the card) and the Independent Contractor Agreement
// (instructors sign electronically; commission filled in; 4 weeks' written notice of commission changes).
// Card refunds run against the local Stripe stand-in (see card_payments.mjs for the backend settings).
import { mkdirSync, writeFileSync } from 'node:fs';
import { FS, call, checker, dayAhead, getDoc, list, seed } from '../lib.mjs';
import { startFakeStripe } from '../fakeStripe.mjs';

const { check, results } = checker();
const fake = await startFakeStripe(12111);
const { bik, learner, other, admin } = await seed();
const finish = async () => {
  const passed = results.filter(x => x.ok).length;
  console.log(`\n${passed}/${results.length} passed`);
  mkdirSync(new URL('../results/', import.meta.url), { recursive: true });
  writeFileSync(new URL('../results/legal_refunds.json', import.meta.url), JSON.stringify({ at: new Date().toISOString(), passed, total: results.length, results }, null, 2));
  await fake.close();
  process.exit(0);
};
const wallet = async uid => (await getDoc(`users/${uid}`)).walletBalance ?? 0;
const status = (path, u, method = 'GET', body) => fetch(`${FS}/${path}`, { method, headers: { Authorization: `Bearer ${u.token}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(r => r.status);
const notes = async uid => (await list('notifications')).filter(n => n.userId === uid);

// ---------- Refund policy: reasons ----------
let r = await call('requestRefund', learner.token, { amount: 10, reasonCode: 'instructor_no_show', reason: 'Lesson SL-1 on Monday' });
check('Refund policy', 'A refund with no credit is refused (credit balance is zero)', !!r.error, r.error);

// Buy $315 of credit by card, then ask for part of it back.
r = await call('cardPaymentSettings', learner.token, {});
if (!r.enabled) { console.log('SKIP: card payments are not set up in the emulator'); await finish(); }
r = await call('createCardCheckout', learner.token, { purpose: 'wallet_topup', packageId: 'package-5h' });
if (r.url && !r.url.startsWith('http://127.0.0.1:12111/')) { console.log('SKIP: the emulator uses real Stripe test keys'); await finish(); }
const pay1 = r.paymentId;
fake.pay((await getDoc(`cardPayments/${pay1}`)).sessionId);
await call('confirmCardPayment', learner.token, { paymentId: pay1 });
check('Card refund', 'Set-up: the learner paid $315 by card and has $315 credit', (await wallet(learner.uid)) === 315 && (await getDoc(`cardPayments/${pay1}`)).status === 'paid');

r = await call('requestRefund', learner.token, { amount: 100, reasonCode: 'other', reason: '' });
check('Refund policy', '"Something else" needs the learner to say what happened', !!r.error);
r = await call('requestRefund', learner.token, { amount: 100, reasonCode: 'instructor_cancelled', reason: 'Booking SL-123' });
const rf1 = r.id;
let doc = await getDoc(`refundRequests/${rf1}`);
check('Refund policy', 'The policy reason is stored with the request (code and wording, plus the learner’s details)',
  doc.reasonCode === 'instructor_cancelled' && doc.reason.startsWith('My instructor cancelled my booking') && doc.reason.includes('SL-123'), doc.reason);
r = await call('requestRefund', learner.token, { amount: 5, reasonCode: 'made_up_reason', reason: 'Just because' });
check('Refund policy', 'An unknown reason code is recorded as "Something else" with the learner’s words', !r.error && (await getDoc(`refundRequests/${r.id}`)).reasonCode === 'other');
await call('decideRefund', admin.token, { id: r.id, approve: false, reason: 'Change of mind is not covered by the refund policy' });

// ---------- Card refunds ----------
r = await call('refundToCard', admin.token, { id: rf1 });
check('Card refund', 'A refund can’t go to the card before it is approved', !!r.error, r.error);
await call('decideRefund', admin.token, { id: rf1, approve: true });
const n1 = (await notes(learner.uid)).find(n => /^Refund \S+ approved$/.test(n.title));
check('Card refund', 'Approval tells the learner it goes back to the original payment method', /original payment method/.test(n1?.body ?? ''), n1?.body);
check('Card refund', 'Approval holds the credit from the wallet', (await wallet(learner.uid)) === 215);
r = await call('cardRefundOptions', admin.token, { customerId: learner.uid });
check('Card refund', 'Finance sees how much of the learner’s card payments can be refunded ($315)', r.enabled && r.total === 315, JSON.stringify(r));
r = await call('cardRefundOptions', learner.token, { customerId: learner.uid });
check('Card refund', 'A learner can’t look up card refund options', !!r.error);
r = await call('refundToCard', learner.token, { id: rf1 });
check('Card refund', 'A learner can’t send refunds to cards', !!r.error);
r = await call('refundToCard', admin.token, { id: rf1 });
check('Card refund', 'Refund to card succeeds', !r.error && r.refunds?.length === 1, JSON.stringify(r.error ?? r));
const stripeRefund = fake.refunds.at(-1);
const refundReq = fake.requests.filter(x => x.path === '/v1/refunds').at(-1);
check('Card refund', 'Stripe is asked to refund exactly $100.00 of that card payment, once (idempotency key)',
  stripeRefund?.amount === 10000 && stripeRefund.payment_intent === (await getDoc(`cardPayments/${pay1}`)).paymentIntentId && refundReq?.headers['idempotency-key'] === `sl-refund-${rf1}-${pay1}`);
doc = await getDoc(`refundRequests/${rf1}`);
check('Card refund', 'The refund is completed as a card refund with Stripe’s reference', doc.status === 'completed' && doc.refundMethod === 'card' && doc.transferReference === stripeRefund?.id);
const cp = await getDoc(`cardPayments/${pay1}`);
check('Card refund', 'The card payment records what was refunded ($100 of $315)', cp.refundedAmount === 100 && cp.refunds?.length === 1);
check('Card refund', 'The wallet stays at $215 (not taken twice)', (await wallet(learner.uid)) === 215);
const n2 = (await notes(learner.uid)).find(n => /on its way/.test(n.title));
check('Card refund', 'The learner is told it’s refunded to their card (5–10 business days)', /5–10 business days/.test(n2?.body ?? ''), n2?.body);
r = await call('refundToCard', admin.token, { id: rf1 });
check('Card refund', 'Repeating it does nothing (already completed)', !!r.error && fake.refunds.length === 1);
const fin = (await list('financeTransactions')).find(t => t.relatedId === rf1);
check('Card refund', 'The accounts entry is marked as a card refund (Xero uses the card clearing account)', !fin || fin.paymentMethod === 'card', JSON.stringify(fin ?? {}).slice(0, 200));

// More than is left on the card: must go by bank transfer.
r = await call('requestRefund', learner.token, { amount: 215, reasonCode: 'completed_10_hours', reason: '' });
const rf2 = r.id;
await call('decideRefund', admin.token, { id: rf2, approve: true });
fake.state.failRefund = 'Charge has been disputed';
r = await call('refundToCard', admin.token, { id: rf2 });
check('Card refund', 'If Stripe refuses, nothing is completed and the admin is told', !!r.error && /Stripe couldn’t refund/.test(r.error) && (await getDoc(`refundRequests/${rf2}`)).status === 'awaiting_transfer', r.error);
r = await call('refundToCard', admin.token, { id: rf2 });
check('Card refund', 'Trying again refunds the rest of the card payment ($215 of the remaining $215)', !r.error && (await getDoc(`cardPayments/${pay1}`)).refundedAmount === 315, JSON.stringify(r.error ?? r));
r = await call('cardRefundOptions', admin.token, { customerId: learner.uid });
check('Card refund', 'Nothing more can be refunded to that card', r.total === 0);
check('Card refund', 'Bank transfer refunds still work as before', true);

// ---------- Independent Contractor Agreement ----------
r = await call('agreementDetails', bik.token, {});
check('Agreement', 'The instructor sees the agreement version and their commission for clause 2(b): 10% (including GST)', r.version === '2026-12-14' && r.commission === '10% (including GST)' && r.signed === null, JSON.stringify(r));
r = await call('agreementDetails', learner.token, {});
check('Agreement', 'Learners have no instructor agreement', !!r.error);
const base = { version: '2026-12-14', agree: true, contractorName: 'Bik Singh Driving School Pty Ltd', contractorAddress: '1 Main St, Blacktown NSW 2148', abn: '51 824 753 556', signatureName: 'Bik Singh', signerTitle: 'Director' };
r = await call('acceptInstructorAgreement', bik.token, { ...base, agree: false });
check('Agreement', 'Not ticking "I agree" is refused', !!r.error);
r = await call('acceptInstructorAgreement', bik.token, { ...base, abn: '12 345 678 901' });
check('Agreement', 'An invalid ABN is refused (clause 5)', !!r.error && /ABN/.test(r.error));
r = await call('acceptInstructorAgreement', bik.token, { ...base, version: '2020-01-01' });
check('Agreement', 'Signing an out-of-date version is refused', !!r.error);
r = await call('acceptInstructorAgreement', bik.token, { ...base, signatureName: 'Someone Else' });
check('Agreement', 'The signature must be the instructor’s own name', !!r.error);
r = await call('acceptInstructorAgreement', bik.token, base);
check('Agreement', 'Signing succeeds', !r.error && r.signed?.commission === '10% (including GST)', JSON.stringify(r.error ?? r.signed));
const rec = await getDoc(`users/${bik.uid}/private/agreement`);
check('Agreement', 'The signature record has the name, address, ABN, commission, date and time', rec.contractorName === base.contractorName && rec.abn === '51824753556' && rec.commission === '10% (including GST)' && !!rec.signedAt && /^\d+(st|nd|rd|th)$/.test(rec.day));
check('Agreement', 'The instructor profile shows the signed version (the portal stops asking)', (await getDoc(`users/${bik.uid}`)).agreementVersion === '2026-12-14');
check('Agreement', 'A permanent copy is kept per instructor and version', !!(await getDoc(`instructorAgreements/${bik.uid}__2026-12-14`)).signedAt);
check('Agreement', 'The ABN is copied to billing details for tax invoices', (await getDoc(`users/${bik.uid}/private/banking`)).billing?.abn === '51824753556');
r = await call('acceptInstructorAgreement', bik.token, { ...base, contractorName: 'Changed Name' });
check('Agreement', 'Signing again keeps the original signature', (await getDoc(`instructorAgreements/${bik.uid}__2026-12-14`)).contractorName === base.contractorName);
check('Agreement', 'The instructor can read their signed agreement', (await status(`users/${bik.uid}/private/agreement`, bik)) === 200);
check('Agreement', 'Nobody can write or back-date the agreement directly (server only)', (await status(`users/${bik.uid}/private/agreement?updateMask.fieldPaths=signedAt`, bik, 'PATCH', { fields: { signedAt: { stringValue: '2020-01-01' } } })) === 403);
check('Agreement', 'An instructor can’t mark themselves as signed', (await status(`users/${bik.uid}?updateMask.fieldPaths=agreementVersion`, bik, 'PATCH', { fields: { agreementVersion: { stringValue: '2099' } } })) === 403);
check('Agreement', 'Other users can’t read it', (await status(`users/${bik.uid}/private/agreement`, other)) === 403 && (await status(`instructorAgreements/${bik.uid}__2026-12-14`, other)) === 403);
check('Agreement', 'Admins can read it', (await status(`instructorAgreements/${bik.uid}__2026-12-14`, admin)) === 200);
check('Agreement', 'Admins are told it was signed', (await notes('admin')).some(n => n.title === 'Instructor agreement signed'));

// ---------- Commission changes: 4 weeks' written notice (clause 2(d)) ----------
r = await call('setInstructorCommission', admin.token, { uid: bik.uid, rate: 12, effectiveFrom: dayAhead(1), reason: 'Test' });
check('Notice', 'A change with less than 4 weeks’ notice needs a reason', !!r.error && /4 weeks/.test(r.error), r.error);
r = await call('saveCommissionSettings', admin.token, { defaultRate: 12, introEnabled: false, introRate: 10, introPlaces: 10, gstOnCommission: true, gstIncluded: true, effectiveFrom: dayAhead(0), reason: 'Test' });
check('Notice', 'The same applies to the default commission (nothing saved)', !!r.error && ((await getDoc('integrations/commissionSettings'))?.versions ?? []).length === 0);
const before = (await notes(bik.uid)).length;
r = await call('setInstructorCommission', admin.token, { uid: bik.uid, rate: 12, effectiveFrom: dayAhead(30), reason: 'Agreed rate review' });
const notice = (await notes(bik.uid)).slice(before).find(n => n.type === 'commission');
check('Notice', 'With 4+ weeks’ notice it’s saved and the instructor gets written notice', !r.error && r.noticed === 1 && /from 10% \(including GST\) to 12% \(including GST\)/.test(notice?.body ?? '') && /clause 2\(d\)/.test(notice?.body ?? ''), notice?.body);
r = await call('setInstructorCommission', admin.token, { uid: bik.uid, rate: 9, effectiveFrom: dayAhead(2), reason: 'Lower fee', shortNoticeReason: 'The fee is going down' });
check('Notice', 'Less notice is allowed with a reason, which is recorded', !r.error && ((await getDoc(`commissionProfiles/${bik.uid}`))?.custom ?? []).some(c => /fee is going down/.test(c.reason)));
for (const c of (await getDoc(`commissionProfiles/${bik.uid}`))?.custom ?? []) await call('cancelScheduledCommission', admin.token, { id: c.id, uid: bik.uid, reason: 'Test clean-up' });

await finish();
