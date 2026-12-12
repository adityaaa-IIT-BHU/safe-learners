// Stripe without the SDK: the few API calls card payments need, form encoding, and webhook signature
// checks. Pure helpers (no Firebase) so they can be unit tested.
//
// Settings (backend env):
//   STRIPE_SECRET_KEY       sk_test_… (test mode) or sk_live_… (real money)
//   STRIPE_WEBHOOK_SECRET   whsec_… from the webhook destination in the Stripe dashboard
//   STRIPE_ALLOW_LIVE=yes   required before a live key is used at all, so real money can't be switched
//                           on by pasting the wrong key
//   STRIPE_API_BASE         test keys only: a local stand-in for Stripe used by the automated tests
import { createHmac, timingSafeEqual } from 'node:crypto';

// No imports from shared/ here: the unit tests load this file directly.
const toCents = (amount: number) => Math.round(amount * 100);

/** Pinned so Stripe's responses keep the shape this code expects. */
export const STRIPE_API_VERSION = '2024-06-20';
const STRIPE_API = 'https://api.stripe.com';

export interface StripeConfig {
  key: string;
  testMode: boolean;
  base: string;
  webhookSecret: string | null;
}

/** The Stripe settings, or null when card payments aren't set up (or a live key isn't allowed). */
export function stripeConfig(env: Record<string, string | undefined> = process.env): StripeConfig | null {
  const key = (env.STRIPE_SECRET_KEY || '').trim();
  const testMode = /^(sk|rk)_test_/.test(key);
  const live = /^(sk|rk)_live_/.test(key);
  if (!testMode && !live) return null;
  if (live && env.STRIPE_ALLOW_LIVE !== 'yes') return null;
  const base = (testMode && env.STRIPE_API_BASE ? env.STRIPE_API_BASE : STRIPE_API).replace(/\/+$/, '');
  return { key, testMode, base, webhookSecret: (env.STRIPE_WEBHOOK_SECRET || '').trim() || null };
}

/** Stripe's form encoding: nested objects and arrays as key[sub][0]=value. */
export function formEncode(params: Record<string, unknown>): string {
  const out: string[] = [];
  const walk = (prefix: string, v: unknown) => {
    if (v === undefined || v === null) return;
    if (Array.isArray(v)) v.forEach((x, i) => walk(`${prefix}[${i}]`, x));
    else if (typeof v === 'object') for (const [k, x] of Object.entries(v as Record<string, unknown>)) walk(prefix ? `${prefix}[${k}]` : k, x);
    else out.push(`${encodeURIComponent(prefix).replace(/%5B/g, '[').replace(/%5D/g, ']')}=${encodeURIComponent(String(v))}`);
  };
  walk('', params);
  return out.join('&');
}

export class StripeError extends Error {
  readonly status: number;
  readonly code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/**
 * One Stripe API call. Network errors, 429 and 5xx are retried with backoff, but a POST only when it
 * carries an idempotency key (so a retry can never create a second payment).
 */
export async function stripeRequest<T = any>(
  cfg: StripeConfig,
  method: 'GET' | 'POST',
  path: string,
  params?: Record<string, unknown>,
  idempotencyKey?: string,
): Promise<T> {
  const body = params ? formEncode(params) : '';
  const url = `${cfg.base}/v1/${path}${method === 'GET' && body ? `?${body}` : ''}`;
  const headers: Record<string, string> = { Authorization: `Bearer ${cfg.key}`, 'Stripe-Version': STRIPE_API_VERSION };
  if (method === 'POST') headers['Content-Type'] = 'application/x-www-form-urlencoded';
  if (idempotencyKey) headers['Idempotency-Key'] = idempotencyKey;
  const attempts = method === 'GET' || idempotencyKey ? 3 : 1;
  let last: Error = new Error('Stripe could not be reached.');
  for (let i = 0; i < attempts; i++) {
    if (i) await new Promise(r => setTimeout(r, 400 * 2 ** i));
    let res: Response;
    try {
      res = await fetch(url, { method, headers, body: method === 'POST' ? body : undefined, signal: AbortSignal.timeout(20_000) });
    } catch (err) {
      last = err instanceof Error ? err : new Error(String(err));
      continue;
    }
    const json = (await res.json().catch(() => ({}))) as any;
    if (res.ok) return json as T;
    const err = new StripeError(json?.error?.message || `Stripe error ${res.status}`, res.status, json?.error?.code);
    if (res.status !== 429 && res.status < 500) throw err;
    last = err;
  }
  throw last;
}

/** Checks a Stripe-Signature header (t=…,v1=…) against the raw request body. */
export function verifySignature(rawBody: Buffer | string, header: string | undefined, secret: string, nowMs = Date.now(), toleranceSec = 300): boolean {
  if (!header || !secret) return false;
  const parts = header.split(',').map(p => {
    const i = p.indexOf('=');
    return [p.slice(0, i).trim(), p.slice(i + 1).trim()] as const;
  });
  const t = Number(parts.find(([k]) => k === 't')?.[1]);
  const sigs = parts.filter(([k]) => k === 'v1').map(([, v]) => v);
  if (!Number.isFinite(t) || !sigs.length || Math.abs(nowMs / 1000 - t) > toleranceSec) return false;
  const expected = createHmac('sha256', secret).update(`${t}.`).update(rawBody).digest();
  return sigs.some(s => {
    const got = Buffer.from(s, 'hex');
    return got.length === expected.length && timingSafeEqual(got, expected);
  });
}

/** A signature header made the way Stripe makes it (tests and the local stand-in). */
export function signPayload(payload: string, secret: string, t = Math.floor(Date.now() / 1000)): string {
  return `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${payload}`).digest('hex')}`;
}

export interface CheckoutInput {
  paymentId: string;
  uid: string;
  purpose: string;
  amount: number;
  name: string;
  description: string;
  email?: string | null;
  bookingId?: string | null;
  successUrl: string;
  cancelUrl: string;
  /** Unix seconds. */
  expiresAt: number;
}

/** Parameters for a Stripe Checkout Session: one AUD line, cards only (Apple Pay and Google Pay included). */
export function checkoutParams(i: CheckoutInput): Record<string, unknown> {
  const metadata = { app: 'safelearners', paymentId: i.paymentId, uid: i.uid, purpose: i.purpose, ...(i.bookingId ? { bookingId: i.bookingId } : {}) };
  return {
    mode: 'payment',
    payment_method_types: ['card'],
    line_items: [{ quantity: 1, price_data: { currency: 'aud', unit_amount: toCents(i.amount), product_data: { name: i.name, description: i.description } } }],
    client_reference_id: i.paymentId,
    customer_email: i.email || undefined,
    metadata,
    payment_intent_data: { description: `${i.name} (${i.paymentId})`, metadata },
    submit_type: 'pay',
    success_url: i.successUrl,
    cancel_url: i.cancelUrl,
    expires_at: i.expiresAt,
  };
}

/** Why a paid Checkout Session can't be credited to this payment, or null when it matches. */
export function sessionMismatch(s: any, p: { paymentId: string; amount: number }): string | null {
  if (s?.metadata?.paymentId !== p.paymentId || s?.client_reference_id !== p.paymentId) return 'Stripe’s record is for a different SafeLearners payment.';
  if (String(s.currency ?? '').toLowerCase() !== 'aud') return `Paid in ${String(s.currency ?? '?').toUpperCase()}, expected AUD.`;
  if (Number(s.amount_total) !== toCents(p.amount)) return `Stripe shows $${(Number(s.amount_total) / 100).toFixed(2)}, expected $${p.amount.toFixed(2)}.`;
  return null;
}

/** The PaymentIntent id of a Checkout Session (a string, or expanded). */
export function paymentIntentOf(s: any): string | null {
  const pi = s?.payment_intent;
  return typeof pi === 'string' ? pi : typeof pi?.id === 'string' ? pi.id : null;
}
