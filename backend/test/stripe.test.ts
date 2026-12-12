import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkoutParams, formEncode, paymentIntentOf, sessionMismatch, signPayload, stripeConfig, verifySignature } from '../src/stripeCore.ts';

test('card payments stay off until a Stripe key is set, and live keys need an explicit switch', () => {
  assert.equal(stripeConfig({}), null);
  assert.equal(stripeConfig({ STRIPE_SECRET_KEY: 'pk_test_abc' }), null, 'a publishable key is not a secret key');
  const t = stripeConfig({ STRIPE_SECRET_KEY: 'sk_test_abc', STRIPE_WEBHOOK_SECRET: 'whsec_1' });
  assert.deepEqual(t, { key: 'sk_test_abc', testMode: true, base: 'https://api.stripe.com', webhookSecret: 'whsec_1' });
  assert.equal(stripeConfig({ STRIPE_SECRET_KEY: 'sk_live_abc' }), null, 'live key without STRIPE_ALLOW_LIVE');
  const live = stripeConfig({ STRIPE_SECRET_KEY: 'sk_live_abc', STRIPE_ALLOW_LIVE: 'yes', STRIPE_API_BASE: 'http://127.0.0.1:1' });
  assert.equal(live?.testMode, false);
  assert.equal(live?.base, 'https://api.stripe.com', 'a live key is never sent anywhere but Stripe');
  assert.equal(stripeConfig({ STRIPE_SECRET_KEY: 'sk_test_abc', STRIPE_API_BASE: 'http://127.0.0.1:12111/' })?.base, 'http://127.0.0.1:12111');
});

test('form encoding matches Stripe’s nested key style', () => {
  assert.equal(formEncode({ a: 1, b: { c: 'x y', d: [5, 6] }, skip: undefined }), 'a=1&b[c]=x%20y&b[d][0]=5&b[d][1]=6');
});

test('checkout is one AUD line in cents, cards only, tagged with our payment id', () => {
  const p = checkoutParams({ paymentId: 'pay1', uid: 'u1', purpose: 'wallet_topup', amount: 315, name: '5 hour package', description: 'd', email: 'a@b.c', successUrl: 's', cancelUrl: 'c', expiresAt: 100 }) as any;
  assert.equal(p.mode, 'payment');
  assert.deepEqual(p.payment_method_types, ['card']);
  assert.equal(p.line_items[0].price_data.currency, 'aud');
  assert.equal(p.line_items[0].price_data.unit_amount, 31500);
  assert.equal(p.client_reference_id, 'pay1');
  assert.deepEqual(p.metadata, { app: 'safelearners', paymentId: 'pay1', uid: 'u1', purpose: 'wallet_topup' });
  assert.deepEqual(p.payment_intent_data.metadata, p.metadata);
  assert.equal(checkoutParams({ paymentId: 'p', uid: 'u', purpose: 'x', amount: 99.99, name: 'n', description: 'd', successUrl: 's', cancelUrl: 'c', expiresAt: 1 }).line_items instanceof Array, true);
  assert.equal((checkoutParams({ paymentId: 'p', uid: 'u', purpose: 'x', amount: 99.99, name: 'n', description: 'd', successUrl: 's', cancelUrl: 'c', expiresAt: 1 }) as any).line_items[0].price_data.unit_amount, 9999);
});

test('webhook signatures: right secret and fresh timestamp only', () => {
  const body = JSON.stringify({ id: 'evt_1', type: 'checkout.session.completed' });
  const now = Date.now();
  const header = signPayload(body, 'whsec_test', Math.floor(now / 1000));
  assert.equal(verifySignature(body, header, 'whsec_test', now), true);
  assert.equal(verifySignature(Buffer.from(body), header, 'whsec_test', now), true);
  assert.equal(verifySignature(body, header, 'whsec_other', now), false, 'wrong secret');
  assert.equal(verifySignature(body + ' ', header, 'whsec_test', now), false, 'body changed');
  assert.equal(verifySignature(body, header, 'whsec_test', now + 10 * 60_000), false, 'too old (replayed)');
  assert.equal(verifySignature(body, undefined, 'whsec_test', now), false);
  assert.equal(verifySignature(body, 't=abc,v1=00', 'whsec_test', now), false);
  // Stripe may send several v1 signatures while a secret is being rolled.
  const t = Math.floor(now / 1000);
  const v1 = header.split('v1=')[1];
  assert.equal(verifySignature(body, `t=${t},v1=${'0'.repeat(64)},v1=${v1}`, 'whsec_test', now), true);
});

test('a paid session is only credited when it is ours, in AUD, for the exact amount', () => {
  const s = { id: 'cs_1', client_reference_id: 'pay1', metadata: { paymentId: 'pay1' }, currency: 'aud', amount_total: 31500, payment_intent: 'pi_1' };
  assert.equal(sessionMismatch(s, { paymentId: 'pay1', amount: 315 }), null);
  assert.match(sessionMismatch({ ...s, amount_total: 100 }, { paymentId: 'pay1', amount: 315 })!, /expected \$315\.00/);
  assert.match(sessionMismatch({ ...s, currency: 'usd' }, { paymentId: 'pay1', amount: 315 })!, /USD/);
  assert.match(sessionMismatch({ ...s, metadata: { paymentId: 'other' } }, { paymentId: 'pay1', amount: 315 })!, /different/);
  assert.equal(paymentIntentOf(s), 'pi_1');
  assert.equal(paymentIntentOf({ payment_intent: { id: 'pi_2' } }), 'pi_2');
  assert.equal(paymentIntentOf({}), null);
});
