// Card payments (Stripe Checkout) against a local stand-in for Stripe: buying lesson credit, paying a
// lesson's balance, Stripe's notifications (webhook), and the safety checks (signatures, amounts,
// nothing credited twice, nobody else's payments).
//
// The emulator backend needs, in backend/.env.local:
//   STRIPE_SECRET_KEY=sk_test_e2e_fake
//   STRIPE_WEBHOOK_SECRET=whsec_e2e_test
//   STRIPE_API_BASE=http://127.0.0.1:12111
import { createHmac } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { FN, FS, at, call, checker, dayAhead, getDoc, list, seed } from '../lib.mjs';
import { startFakeStripe } from '../fakeStripe.mjs';

const WHSEC = 'whsec_e2e_test';
const { check, results } = checker();
const fake = await startFakeStripe(12111);
const { bik, learner, other, admin } = await seed();

const finish = async () => {
  const passed = results.filter(x => x.ok).length;
  console.log(`\n${passed}/${results.length} passed`);
  mkdirSync(new URL('../results/', import.meta.url), { recursive: true });
  writeFileSync(new URL('../results/card_payments.json', import.meta.url), JSON.stringify({ at: new Date().toISOString(), passed, total: results.length, results }, null, 2));
  await fake.close();
};
const wallet = async uid => (await getDoc(`users/${uid}`)).walletBalance ?? 0;
const payment = id => getDoc(`cardPayments/${id}`);
const sessionFor = async id => fake.sessions.get((await payment(id)).sessionId);
const buy = (packageId, who = learner) => call('createCardCheckout', who.token, { purpose: 'wallet_topup', packageId });
const confirm = (paymentId, who = learner, extra = {}) => call('confirmCardPayment', who.token, { paymentId, ...extra });
const webhook = async (event, { secret = WHSEC, t = Math.floor(Date.now() / 1000), method = 'POST' } = {}) => {
  const body = JSON.stringify(event);
  const sig = `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')}`;
  const res = await fetch(`${FN}/stripeWebhook`, method === 'POST' ? { method, headers: { 'Content-Type': 'application/json', 'Stripe-Signature': sig }, body } : { method });
  return { status: res.status, text: await res.text() };
};
let evN = 0;
const event = (type, object, extra = {}) => ({ id: `evt_e2e_${++evN}_${Date.now()}`, object: 'event', type, livemode: false, data: { object }, ...extra });

// ---------- Set-up ----------
let r = await call('cardPaymentSettings', learner.token, {});
check('Set-up', 'Card payments are switched on for the emulator, in test mode, with Stripe notifications', r.enabled && r.testMode && r.webhook, JSON.stringify(r));
if (!r.enabled) { await finish(); process.exit(0); }
r = await buy('package-5h');
if (r.url && !r.url.startsWith('http://127.0.0.1:12111/')) {
  console.log('SKIP card payments suite: the emulator is using real Stripe test keys, not the local stand-in.');
  await finish();
  process.exit(0);
}

// ---------- Buying lesson credit ----------
const p1 = r.paymentId;
check('Credit', 'A learner gets Stripe’s payment page for a credit package', !r.error && /\/pay\/cs_test_/.test(r.url ?? ''), r.error ?? r.url);
const req1 = fake.requests.find(x => x.path === '/v1/checkout/sessions' && x.method === 'POST');
const s1 = await sessionFor(p1);
check('Credit', 'Stripe is asked for exactly $315.00 AUD, cards only', s1?.amount_total === 31500 && s1.currency === 'aud' && s1.payment_method_types.join() === 'card', `${s1?.amount_total} ${s1?.currency}`);
check('Credit', 'The Stripe payment carries our payment id and the learner, and returns to the wallet page',
  s1?.metadata.app === 'safelearners' && s1.metadata.paymentId === p1 && s1.metadata.uid === learner.uid && s1.client_reference_id === p1
  && s1.success_url.endsWith(`/learner/wallet?card=success&payment=${p1}`) && s1.cancel_url.includes('card=cancelled'));
check('Credit', 'Opening the page can’t create a second Stripe payment if retried (idempotency key, pinned API version)', req1?.headers['idempotency-key'] === `sl-checkout-${p1}` && !!req1?.headers['stripe-version']);
let p = await payment(p1);
check('Credit', 'A payment record is kept: started, $315, lesson credit, test mode', p?.status === 'created' && p.amount === 315 && p.purpose === 'wallet_topup' && p.uid === learner.uid && p.testMode === true, JSON.stringify({ s: p?.status, a: p?.amount }));
const own = await fetch(`${FS}/cardPayments/${p1}`, { headers: { Authorization: `Bearer ${learner.token}` } });
const notOwn = await fetch(`${FS}/cardPayments/${p1}`, { headers: { Authorization: `Bearer ${other.token}` } });
check('Security', 'A learner can read their own payment record but not someone else’s', own.status === 200 && notOwn.status === 403, `${own.status}/${notOwn.status}`);

r = await confirm(p1);
check('Credit', 'Before paying, nothing is credited', r.status === 'created' && (await wallet(learner.uid)) === 0, r.error ?? r.status);
fake.pay(s1.id);
r = await confirm(p1);
const w1 = await getDoc(`users/${learner.uid}/transactions/card_${p1}`);
check('Credit', 'Once Stripe says paid, $315 is added to the wallet', r.status === 'paid' && (await wallet(learner.uid)) === 315, r.error ?? `${r.status} $${await wallet(learner.uid)}`);
check('Credit', 'The wallet entry is a payment received by card, with the Stripe reference', w1?.type === 'topup' && w1.amount === 315 && w1.category === 'payment_received' && w1.paymentMethod === 'card' && /^pi_test_/.test(w1.paymentReference ?? '') && w1.cardPaymentId === p1, JSON.stringify(w1 ?? {}));
await confirm(p1);
r = await webhook(event('checkout.session.completed', fake.sessions.get(s1.id)));
check('Credit', 'Checking again, and Stripe’s notification for the same payment, add nothing more', r.status === 200 && (await wallet(learner.uid)) === 315, `${r.status} $${await wallet(learner.uid)}`);
const notes = await list('notifications');
check('Credit', 'The learner is told the payment went through', notes.some(n => n.userId === learner.uid && n.title === 'Payment received: $315.00'));
r = await confirm(p1, other);
check('Security', 'Another learner can’t look up or confirm this payment', /not found/i.test(r.error ?? ''), r.error);
r = await confirm(p1, admin);
check('Security', 'A finance admin can check it', r.status === 'paid', r.error ?? r.status);

r = await buy('package-999h');
check('Checks', 'Only real credit packages can be bought', /package/i.test(r.error ?? ''), r.error);
r = await call('createCardCheckout', bik.token, { purpose: 'wallet_topup', packageId: 'lesson-1h' });
check('Checks', 'Card payments are for learner accounts only', !!r.error, r.error);

// ---------- Stripe notifications (webhook) ----------
r = await buy('lesson-1h');
const p2 = r.paymentId;
const s2 = fake.pay((await sessionFor(p2)).id);
const ev2 = event('checkout.session.completed', s2);
r = await webhook(ev2);
p = await payment(p2);
check('Webhook', 'Stripe’s notification alone credits a payment (learner never came back)', r.status === 200 && p.status === 'paid' && p.paidVia === 'webhook' && (await wallet(learner.uid)) === 385, `${r.status} ${p.status} $${await wallet(learner.uid)}`);
check('Webhook', 'Handled notifications are recorded', !!(await getDoc(`stripeEvents/${ev2.id}`)));
r = await webhook(ev2);
check('Webhook', 'The same notification sent twice is ignored', r.status === 200 && /duplicate/.test(r.text) && (await wallet(learner.uid)) === 385, r.text);
r = await webhook(event('checkout.session.completed', s2), { secret: 'whsec_wrong' });
check('Security', 'A notification not signed by Stripe is refused', r.status === 400, r.status);
r = await webhook(event('checkout.session.completed', s2), { t: Math.floor(Date.now() / 1000) - 3600 });
check('Security', 'An old (replayed) notification is refused', r.status === 400, r.status);
r = await webhook({}, { method: 'GET' });
check('Security', 'The notification address only accepts POST', r.status === 405, r.status);
r = await webhook(event('checkout.session.completed', { id: 'cs_other', metadata: { order: 'wordpress-123' }, payment_status: 'paid' }));
check('Webhook', 'Payments from other systems on the same Stripe account (the current website) are ignored', r.status === 200 && /ignored/.test(r.text), r.text);

r = await buy('lesson-1h');
const p3 = r.paymentId;
const s3 = fake.pay((await sessionFor(p3)).id);
r = await webhook(event('checkout.session.completed', s3, { livemode: true }));
check('Security', 'A live-mode notification is ignored while SafeLearners is in test mode', /ignored/.test(r.text) && (await payment(p3)).status === 'created', r.text);
await confirm(p3);

// ---------- Amount doesn't match ----------
r = await buy('lesson-2h');
const p4 = r.paymentId;
const before4 = await wallet(learner.uid);
fake.pay((await sessionFor(p4)).id, { amountTotal: 100 });
r = await confirm(p4);
p = await payment(p4);
check('Checks', 'If Stripe’s amount differs from ours, nothing is credited and it’s marked for checking', r.status === 'attention' && (await wallet(learner.uid)) === before4 && /expected \$130\.00/.test(p.error ?? ''), `${r.status} ${p.error}`);
check('Checks', 'Admins are told a card payment needs checking', (await list('notifications')).some(n => n.userId === 'admin' && n.title === 'A card payment needs checking'));

// ---------- Cancelled or abandoned ----------
r = await buy('lesson-1.5h');
const p5 = r.paymentId;
r = await confirm(p5, learner, { cancel: true });
check('Cancel', 'Coming back with “cancel” closes the Stripe page, so it can’t be paid later; nothing charged', r.status === 'expired' && (await sessionFor(p5)).status === 'expired', r.error ?? r.status);
r = await buy('lesson-1.5h');
const p6 = r.paymentId;
r = await webhook(event('checkout.session.expired', fake.expire((await sessionFor(p6)).id)));
check('Cancel', 'A page that times out is marked not completed (Stripe notification)', r.status === 200 && (await payment(p6)).status === 'expired', r.text);
fake.state.failNext = 'Your account cannot currently make live charges.';
r = await buy('lesson-1h');
const failed = (await list('cardPayments')).find(x => x.status === 'failed');
check('Cancel', 'If Stripe can’t open the page, the learner gets a plain message and it’s recorded', /couldn’t open the card payment page/.test(r.error ?? '') && /cannot currently make live charges/.test(failed?.error ?? ''), r.error);

// ---------- Paying what's owing on a lesson ----------
const book = (who, day, time) => call('createBooking', who.token, {
  instructorId: bik.uid, lessonType: 'lesson-1h', startAt: at(day, time).toISOString(), experience: 'some', testBooked: false, pickupLocation: '11 Kildare Rd, Blacktown NSW 2148',
});
r = await book(other, dayAhead(5), '10:00');
const b1 = r.bookingId;
check('Lesson', 'A learner with no credit books a lesson: payment due', !r.error && r.paymentStatus === 'unpaid', r.error ?? r.paymentStatus);
r = await call('createCardCheckout', other.token, { purpose: 'lesson_balance', bookingId: b1 });
const p7 = r.paymentId;
const s7 = await sessionFor(p7);
check('Lesson', 'They can pay the $75 owing by card, returning to the booking', !r.error && s7.amount_total === 7500 && s7.success_url.includes(`/learner/bookings/${b1}?card=success`), r.error ?? s7?.amount_total);
r = await call('createCardCheckout', learner.token, { purpose: 'lesson_balance', bookingId: b1 });
check('Security', 'Nobody can pay (or see) another learner’s lesson', /not found/i.test(r.error ?? ''), r.error);
fake.pay(s7.id);
r = await confirm(p7, other);
let b = await getDoc(`bookings/${b1}`);
const lessonTx = await getDoc(`users/${other.uid}/transactions/card_${p7}_lesson`);
check('Lesson', 'Once paid, the lesson shows paid in full', r.status === 'paid' && r.appliedAmount === 75 && b.paymentStatus === 'paid' && b.walletPaid === 75, `${r.status} ${b.paymentStatus} ${b.walletPaid}`);
check('Lesson', 'The money goes through the wallet: +$75 card payment, −$75 lesson balance, balance $0', (await wallet(other.uid)) === 0 && lessonTx?.amount === -75 && lessonTx.balancePayment === true && lessonTx.bookingId === b1, JSON.stringify(lessonTx ?? {}));
r = await call('createCardCheckout', other.token, { purpose: 'lesson_balance', bookingId: b1 });
check('Lesson', 'A paid lesson can’t be paid again', /Nothing is owing/.test(r.error ?? ''), r.error);

await call('adjustWallet', admin.token, { uid: other.uid, amount: 30, note: 'Test credit', category: 'goodwill' });
r = await book(other, dayAhead(6), '10:00');
const b2 = r.bookingId;
check('Lesson', 'With $30 credit a $75 lesson is part paid', r.paymentStatus === 'part_paid', r.paymentStatus);
r = await call('createCardCheckout', other.token, { purpose: 'lesson_balance', bookingId: b2 });
const s8 = fake.pay((await sessionFor(r.paymentId)).id);
check('Lesson', 'Only the $45 still owing is charged', s8.amount_total === 4500, s8.amount_total);
await webhook(event('checkout.session.completed', s8));
b = await getDoc(`bookings/${b2}`);
check('Lesson', 'Paid through Stripe’s notification: the lesson is paid in full', b.paymentStatus === 'paid' && b.walletPaid === 75 && (await wallet(other.uid)) === 0, `${b.paymentStatus} ${b.walletPaid}`);

r = await book(other, dayAhead(7), '10:00');
const b3 = r.bookingId;
r = await call('createCardCheckout', other.token, { purpose: 'lesson_balance', bookingId: b3 });
const p9 = r.paymentId;
await call('cancelBooking', other.token, { bookingId: b3, reason: 'Changed plans' });
fake.pay((await sessionFor(p9)).id);
r = await confirm(p9, other);
check('Lesson', 'If the lesson was cancelled before paying finished, the money stays as wallet credit', r.status === 'paid' && r.appliedAmount === 0 && (await wallet(other.uid)) === 75, `${r.status} applied ${r.appliedAmount} $${await wallet(other.uid)}`);

await finish();
