// Card payments with Stripe Checkout (Stripe's own secure payment page; card details never reach
// SafeLearners). Learners buy lesson credit, or pay what's still owing on a lesson. The money is added
// to their wallet as a payment received, so invoices, Xero, refunds and instructor payouts treat it
// like any other paid credit. A lesson balance is then paid from that credit straight away.
//
//   cardPayments/{id}   one per payment page: learner, purpose, amount, status, Stripe references.
//                       Server writes only; the learner and finance admins can read.
//   stripeEvents/{id}   webhook events already handled (server only).
//
// A payment completes when Stripe says it's paid: through the webhook, or when the learner comes back
// and the page asks (confirmCardPayment). Both may run, in any order, any number of times: credit is
// added once (fixed wallet entry ids inside a transaction).
import { onCall, onRequest } from 'firebase-functions/v2/https';
import { LESSON_TYPES, displayRef, fullName, walletPaidOf } from '../../shared/domain';
import { CENT, money } from '../../shared/finance';
import { CARD_ATTEMPTS_PER_HOUR, CARD_MAX, CARD_MIN, CARD_SESSION_MINUTES, creditPackage, type CardPurpose } from '../../shared/payments';
import { DEFAULT_TIMEZONE, dayKey, formatDate } from '../../shared/time';
import { APP_URL, FieldValue, Timestamp, bookingFrom, db, fail, hasPermission, logger, notify, notifyAdmins, requireAuth, requirePermission, userFrom, walletEntry } from './core';
import { audit, completeRefund } from './finance';
import { checkoutParams, paymentIntentOf, sessionMismatch, stripeConfig, stripeRequest, verifySignature, type StripeConfig } from './stripeCore';

const REGION = 'australia-southeast1';
const opts = { region: REGION, cors: true };
export const PAYMENTS = db.collection('cardPayments');
const ACTIVE = ['confirmed', 'late_cancel_requested', 'completed'];
const OWING = [undefined, 'unpaid', 'part_paid'];

function requireStripe(): StripeConfig {
  const cfg = stripeConfig();
  if (!cfg) fail('Card payments aren’t switched on yet. You can still book; payment is due before the lesson.');
  return cfg;
}

/** What the browser is told about a payment. */
function view(id: string, p: Record<string, any>) {
  return {
    paymentId: id,
    status: p.status as string,
    amount: Number(p.amount),
    purpose: p.purpose as CardPurpose,
    bookingId: (p.bookingId as string | null) ?? null,
    appliedAmount: typeof p.appliedAmount === 'number' ? p.appliedAmount : null,
  };
}

const step = (status: string, note: string, by = 'system') => ({ at: new Date().toISOString(), status, by, note });

/** Whether Stripe can take card payments right now, and in which mode (shown to learners and admins). */
export const cardPaymentSettings = onCall(opts, async req => {
  requireAuth(req);
  const cfg = stripeConfig();
  return { enabled: !!cfg, testMode: cfg?.testMode ?? false, webhook: !!cfg?.webhookSecret };
});

/** Opens Stripe's payment page for lesson credit or a lesson's balance; returns its address. */
export const createCardCheckout = onCall(opts, async req => {
  const uid = requireAuth(req);
  const cfg = requireStripe();
  const learner = userFrom(await db.doc(`users/${uid}`).get());
  if (!learner || learner.role !== 'learner') fail('Card payments are for learner accounts.', 'permission-denied');
  if (learner.accountStatus === 'disabled') fail('This account is disabled.', 'permission-denied');
  const purpose: CardPurpose = req.data?.purpose === 'lesson_balance' ? 'lesson_balance' : 'wallet_topup';

  let amount: number, name: string, description: string, back: string;
  let packageId: string | null = null, bookingId: string | null = null, bookingRef: string | null = null;
  if (purpose === 'wallet_topup') {
    const pkg = creditPackage(String(req.data?.packageId || ''));
    if (!pkg) fail('Choose a lesson credit package.', 'invalid-argument');
    amount = pkg.price;
    name = `${pkg.title} – lesson credit`;
    description = `${pkg.hours} hour${pkg.hours === 1 ? '' : 's'} of lesson credit for your Safe Learners wallet`;
    packageId = pkg.id;
    back = '/learner/wallet';
  } else {
    const b = bookingFrom(await db.doc(`bookings/${String(req.data?.bookingId || '-')}`).get());
    if (!b || b.learnerId !== uid || b.kind !== 'lesson') fail('Booking not found.', 'not-found');
    if (!ACTIVE.includes(b.status)) fail('This lesson is no longer active.');
    amount = money((b.price ?? 0) - walletPaidOf(b));
    if (!OWING.includes(b.paymentStatus) || amount <= CENT) fail('Nothing is owing on this lesson.');
    bookingId = b.id;
    bookingRef = displayRef(b);
    name = `Lesson ${bookingRef}`;
    description = `${LESSON_TYPES[b.lessonType ?? 'lesson-1h'].label}, ${formatDate(b.startAt, b.timezone)}`;
    back = `/learner/bookings/${b.id}`;
  }
  if (amount < CARD_MIN || amount > CARD_MAX) fail(`Card payments are between $${CARD_MIN} and $${CARD_MAX}.`);

  const recent = await PAYMENTS.where('uid', '==', uid).where('createdAt', '>', Timestamp.fromMillis(Date.now() - 3_600_000)).count().get();
  if (recent.data().count >= CARD_ATTEMPTS_PER_HOUR) fail('Too many payment attempts in the last hour. Please try again later.');

  const ref = PAYMENTS.doc();
  const expiresAt = Math.floor(Date.now() / 1000) + CARD_SESSION_MINUTES * 60;
  await ref.set({
    uid, learnerName: fullName(learner), learnerEmail: (learner.email ?? '').toLowerCase() || null,
    purpose, amount, currency: 'aud', description: name, packageId, bookingId, bookingRef,
    status: 'created', testMode: cfg.testMode, createdAt: FieldValue.serverTimestamp(),
    history: [step('created', `Payment page opened${cfg.testMode ? ' (Stripe test mode)' : ''}`, uid)],
  });
  let session: any;
  try {
    session = await stripeRequest(cfg, 'POST', 'checkout/sessions', checkoutParams({
      paymentId: ref.id, uid, purpose, amount, name, description, email: learner.email, bookingId,
      successUrl: `${APP_URL}${back}?card=success&payment=${ref.id}`,
      cancelUrl: `${APP_URL}${back}?card=cancelled&payment=${ref.id}`,
      expiresAt,
    }), `sl-checkout-${ref.id}`);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    logger.error('Stripe checkout could not be created', { paymentId: ref.id, msg });
    await ref.update({ status: 'failed', error: msg.slice(0, 300), history: FieldValue.arrayUnion(step('failed', 'Stripe couldn’t open the payment page')) });
    fail('We couldn’t open the card payment page. Please try again in a moment.');
  }
  await ref.update({ sessionId: session.id, expiresAt: Timestamp.fromMillis(expiresAt * 1000) });
  return { url: session.url as string, paymentId: ref.id };
});

/**
 * Asks Stripe how a payment went (the learner has come back from the payment page). cancel: true also
 * closes a page that's still open, so it can't be paid later by mistake.
 */
export const confirmCardPayment = onCall(opts, async req => {
  const uid = requireAuth(req);
  const id = String(req.data?.paymentId || '');
  const p = id ? (await PAYMENTS.doc(id).get()).data() : undefined;
  if (!p || (p.uid !== uid && !(await hasPermission(req, 'finance', 'view')))) fail('Payment not found.', 'not-found');
  if (p.status === 'paid' && !p.applyPending) return view(id, p);
  if (!p.sessionId || p.status === 'failed') return view(id, p);
  const cfg = requireStripe();
  let s = await stripeRequest(cfg, 'GET', `checkout/sessions/${encodeURIComponent(p.sessionId)}`);
  if (req.data?.cancel === true && s.status === 'open') {
    // If it was paid a moment ago Stripe refuses to close it; then read it again and credit it.
    s = await stripeRequest(cfg, 'POST', `checkout/sessions/${encodeURIComponent(p.sessionId)}/expire`, {}, `sl-expire-${id}`)
      .catch(() => stripeRequest(cfg, 'GET', `checkout/sessions/${encodeURIComponent(p.sessionId)}`));
  }
  return applySession(id, s, 'return');
});

/** Acts on a Checkout Session from Stripe: credit it when paid, close our record when it expired. */
async function applySession(id: string, s: any, via: 'return' | 'webhook') {
  if (s?.payment_status === 'paid') return fulfil(id, s, via);
  const ref = PAYMENTS.doc(id);
  if (s?.status === 'expired') {
    await db.runTransaction(async tx => {
      const p = (await tx.get(ref)).data();
      if (p?.status === 'created') tx.update(ref, { status: 'expired', expiredAt: FieldValue.serverTimestamp(), history: FieldValue.arrayUnion(step('expired', 'Payment page closed without paying; nothing was charged')) });
    });
  }
  return view(id, (await ref.get()).data()!);
}

/** Stripe says it's paid: add the credit once, then pay the lesson balance from it if that's what it was for. */
async function fulfil(id: string, s: any, via: 'return' | 'webhook') {
  const ref = PAYMENTS.doc(id);
  const out = await db.runTransaction(async tx => {
    const p = (await tx.get(ref)).data();
    if (!p) fail('Payment not found.', 'not-found');
    if (p.status === 'paid' || p.status === 'attention') return { p, fresh: false, problem: null as string | null };
    const learner = userFrom(await tx.get(db.doc(`users/${p.uid}`)));
    const problem = sessionMismatch(s, { paymentId: id, amount: Number(p.amount) }) ?? (learner ? null : 'The learner account no longer exists.');
    if (problem) {
      tx.update(ref, { status: 'attention', error: problem, sessionId: s.id ?? p.sessionId, paymentIntentId: paymentIntentOf(s), history: FieldValue.arrayUnion(step('attention', `Paid in Stripe but not credited: ${problem}`)) });
      return { p, fresh: false, problem };
    }
    const pi = paymentIntentOf(s);
    walletEntry(tx, p.uid, learner!.walletBalance ?? 0, Number(p.amount), {
      type: 'topup', note: `Card payment: ${p.description}`, category: 'payment_received', paymentMethod: 'card',
      paymentReference: pi ?? s.id, cardPaymentId: id,
    }, `card_${id}`);
    tx.update(ref, {
      status: 'paid', paidAt: FieldValue.serverTimestamp(), paidVia: via, paymentIntentId: pi, walletTxId: `card_${id}`,
      applyPending: p.purpose === 'lesson_balance',
      history: FieldValue.arrayUnion(step('paid', `Stripe confirmed the payment (${via === 'webhook' ? 'Stripe notification' : 'learner returned'}); $${Number(p.amount).toFixed(2)} added to the wallet`)),
    });
    return { p, fresh: true, problem: null };
  });
  const p = out.p;
  if (out.fresh) {
    await audit({ action: 'card_payment_received', record: `cardPayments/${id}`, previousStatus: p.status, newStatus: 'paid', gatewayReference: paymentIntentOf(s), detail: `${Number(p.amount).toFixed(2)} by card (${p.purpose}${p.testMode ? ', test mode' : ''})` });
    await notify(p.uid, {
      type: 'wallet',
      title: `Payment received: $${Number(p.amount).toFixed(2)}`,
      body: p.purpose === 'lesson_balance' ? `Thanks! Your card payment for lesson ${p.bookingRef ?? ''} went through.`.replace('  ', ' ') : `$${Number(p.amount).toFixed(2)} of lesson credit is now in your wallet.`,
      link: p.purpose === 'lesson_balance' && p.bookingId ? `/learner/bookings/${p.bookingId}` : '/learner/wallet',
    });
  }
  if (out.problem) {
    await audit({ action: 'card_payment_attention', record: `cardPayments/${id}`, previousStatus: p.status, newStatus: 'attention', gatewayReference: paymentIntentOf(s), error: out.problem });
    await notifyAdmins({ type: 'card_payment', title: 'A card payment needs checking', body: `${p.learnerName ?? 'A learner'} paid by card but it wasn’t credited: ${out.problem}`, link: '/admin/finance?tab=cards' });
  }
  if (out.fresh || p.applyPending) await applyToLesson(id);
  return view(id, (await ref.get()).data()!);
}

/** Pays the lesson's balance from the card credit just added (if the lesson still needs it). */
async function applyToLesson(id: string) {
  const ref = PAYMENTS.doc(id);
  await db.runTransaction(async tx => {
    const p = (await tx.get(ref)).data();
    if (!p?.applyPending) return;
    const bRef = db.doc(`bookings/${p.bookingId}`);
    const b = bookingFrom(await tx.get(bRef));
    const learner = userFrom(await tx.get(db.doc(`users/${p.uid}`)));
    let take = 0;
    if (b && learner && b.learnerId === p.uid && ACTIVE.includes(b.status) && OWING.includes(b.paymentStatus)) {
      const paidSoFar = walletPaidOf(b);
      take = money(Math.min(learner.walletBalance ?? 0, (b.price ?? 0) - paidSoFar, Number(p.amount)));
      if (take > CENT) {
        walletEntry(tx, p.uid, learner.walletBalance ?? 0, -take, {
          type: 'booking', note: `Balance for booking ${b.ref ?? ''} (paid by card)`.replace('  ', ' '), bookingId: b.id, balancePayment: true, cardPaymentId: id,
        }, `card_${id}_lesson`);
        const walletPaid = money(paidSoFar + take);
        tx.update(bRef, { walletPaid, paymentStatus: walletPaid >= (b.price ?? 0) - CENT ? 'paid' : 'part_paid' });
      } else take = 0;
    }
    tx.update(ref, {
      applyPending: false, appliedAmount: take,
      history: FieldValue.arrayUnion(step('applied', take > 0 ? `$${take.toFixed(2)} paid to lesson ${p.bookingRef ?? ''}`.trim() : 'The lesson no longer needed paying, so the money stays in the wallet as credit')),
    });
  });
}

/** Stripe's notifications (webhook). Signed with STRIPE_WEBHOOK_SECRET; anything else is refused. */
export const stripeWebhook = onRequest({ region: REGION, memory: '256MiB' }, async (req, res) => {
  if (req.method !== 'POST') { res.status(405).send('Method not allowed'); return; }
  const cfg = stripeConfig();
  if (!cfg?.webhookSecret) { res.status(503).send('Card payments are not set up.'); return; }
  const raw = (req as any).rawBody as Buffer | undefined;
  if (!raw || !verifySignature(raw, req.get('stripe-signature') ?? undefined, cfg.webhookSecret)) { res.status(400).send('Invalid signature'); return; }
  let event: any;
  try { event = JSON.parse(raw.toString('utf8')); } catch { res.status(400).send('Invalid body'); return; }
  const obj = event?.data?.object ?? {};
  // Other systems on the same Stripe account (e.g. the current website) also send events here: ignore them.
  const paymentId = obj?.metadata?.app === 'safelearners' && typeof obj.metadata.paymentId === 'string' ? obj.metadata.paymentId : null;
  if (!paymentId || !String(event.type).startsWith('checkout.session.') || event.livemode === cfg.testMode) {
    res.status(200).json({ received: true, ignored: true });
    return;
  }
  const evRef = db.doc(`stripeEvents/${String(event.id).replace(/\//g, '_')}`);
  if ((await evRef.get()).exists) { res.status(200).json({ received: true, duplicate: true }); return; }
  if (!(await PAYMENTS.doc(paymentId).get()).exists) { res.status(200).json({ received: true, ignored: true }); return; }
  try {
    let result: { status: string } | null = null;
    if (['checkout.session.completed', 'checkout.session.async_payment_succeeded', 'checkout.session.expired'].includes(event.type)) result = await applySession(paymentId, obj, 'webhook');
    await evRef.set({ type: event.type, paymentId, livemode: !!event.livemode, result: result?.status ?? null, at: FieldValue.serverTimestamp() });
    res.status(200).json({ received: true });
  } catch (err) {
    logger.error('Stripe webhook failed (Stripe will retry)', { eventId: event.id, err: String(err) });
    res.status(500).send('Temporary error');
  }
});

// ---------- Refunds to the card ----------
// Refund Policy (14 Dec 2026): an approved refund goes back to the original payment method. Once a
// refund is approved (the credit is already held from the wallet), finance can send it back to the
// card(s) the learner paid with. The plan is saved first so a retry after a hiccup refunds exactly the
// same pieces (Stripe idempotency keys per refund request and card payment): nothing is refunded twice.

interface CardPiece { paymentId: string; paymentIntentId: string; amount: number }

/** Card payments of this learner that can still be refunded (newest first; the one they named first). */
async function refundableCards(uid: string, testMode: boolean, prefer: string | null) {
  const snap = await PAYMENTS.where('uid', '==', uid).where('status', '==', 'paid').get();
  return snap.docs
    .map(d => ({ id: d.id, d: d.data() }))
    .filter(x => x.d.paymentIntentId && (x.d.testMode === true) === testMode)
    .map(x => ({ id: x.id, pi: String(x.d.paymentIntentId), remaining: money(Number(x.d.amount) - Number(x.d.refundedAmount ?? 0)), at: x.d.paidAt?.toMillis?.() ?? 0 }))
    .filter(c => c.remaining > CENT)
    .sort((a, b) => (a.id === prefer ? -1 : b.id === prefer ? 1 : b.at - a.at));
}

/** How much of a learner's card payments can still be refunded (shown on the refund screen). */
export const cardRefundOptions = onCall(opts, async req => {
  await requirePermission(req, 'finance', 'view');
  const cfg = stripeConfig();
  const uid = String(req.data?.customerId || '');
  if (!cfg || !uid) return { enabled: !!cfg, total: 0, payments: [] };
  const cards = await refundableCards(uid, cfg.testMode, null);
  return { enabled: true, total: money(cards.reduce((a, c) => a + c.remaining, 0)), payments: cards.map(c => ({ paymentId: c.id, remaining: c.remaining })) };
});

export const refundToCard = onCall({ ...opts, timeoutSeconds: 120 }, async req => {
  const adminUid = await requirePermission(req, 'finance', 'approve');
  const cfg = requireStripe();
  const id = String(req.data?.id || '');
  const ref = db.doc(`refundRequests/${id}`);
  const r = (await ref.get()).data();
  if (!r) fail('Refund request not found.', 'not-found');
  if (r.status !== 'awaiting_transfer') fail('Only approved refunds waiting to be paid can be refunded to a card.');
  let plan = (r.cardRefundPlan ?? null) as CardPiece[] | null;
  if (!plan) {
    const src = typeof r.sourceTxId === 'string' ? r.sourceTxId : '';
    const prefer = src.startsWith('credit__card_') ? src.slice('credit__card_'.length) : null;
    const cards = await refundableCards(r.customerId, cfg.testMode, prefer);
    const total = money(cards.reduce((a, c) => a + c.remaining, 0));
    if (total + CENT < Number(r.amount)) fail(`Only $${total.toFixed(2)} of this learner’s card payments can still be refunded. Pay this refund by bank transfer instead.`);
    plan = [];
    let left = money(Number(r.amount));
    for (const c of cards) {
      if (left <= CENT) break;
      const amount = money(Math.min(left, c.remaining));
      plan.push({ paymentId: c.id, paymentIntentId: c.pi, amount });
      left = money(left - amount);
    }
    await ref.update({ cardRefundPlan: plan });
  }
  const done: { paymentId: string; refundId: string; amount: number; status: string }[] = [];
  for (const p of plan) {
    let rf: any;
    try {
      rf = await stripeRequest(cfg, 'POST', 'refunds', {
        payment_intent: p.paymentIntentId, amount: Math.round(p.amount * 100), reason: 'requested_by_customer',
        metadata: { app: 'safelearners', refundRequestId: id, paymentId: p.paymentId },
      }, `sl-refund-${id}-${p.paymentId}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      logger.error('Stripe refund failed', { refundRequestId: id, paymentId: p.paymentId, msg });
      await audit({ action: 'card_refund_failed', record: `refundRequests/${id}`, gatewayReference: p.paymentIntentId, error: msg.slice(0, 300) });
      fail(`Stripe couldn’t refund the card payment: ${msg}. ${done.length ? 'Part of it was already refunded; try again to finish (nothing is refunded twice).' : 'Nothing was refunded; you can try again or pay by bank transfer.'}`);
    }
    if (rf.status === 'failed' || rf.status === 'canceled') fail(`Stripe reports the card refund as ${rf.status}. Pay this refund by bank transfer instead.`);
    done.push({ paymentId: p.paymentId, refundId: rf.id, amount: p.amount, status: rf.status });
    const pRef = PAYMENTS.doc(p.paymentId);
    await db.runTransaction(async tx => {
      const cp = (await tx.get(pRef)).data();
      if (!cp || (cp.refunds ?? []).some((x: { refundId: string }) => x.refundId === rf.id)) return;
      tx.update(pRef, {
        refundedAmount: money(Number(cp.refundedAmount ?? 0) + p.amount),
        refunds: FieldValue.arrayUnion({ refundRequestId: id, refundNumber: r.number ?? null, refundId: rf.id, amount: p.amount, at: new Date().toISOString() }),
        history: FieldValue.arrayUnion(step('refunded', `$${p.amount.toFixed(2)} refunded to the card (refund ${r.number ?? id})`, adminUid)),
      });
    });
  }
  const reference = done.map(d => d.refundId).join(', ');
  await completeRefund(id, adminUid, { reference, date: dayKey(new Date(), DEFAULT_TIMEZONE), method: 'card', extra: { cardRefunds: done } });
  return { ok: true, refunds: done };
});
