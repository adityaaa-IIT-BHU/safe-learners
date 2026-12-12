// Card payments (Stripe Checkout): what can be paid by card and how a payment is shown. Shared by
// Cloud Functions and the web app; nothing here talks to Stripe.
import { CREDIT_PACKAGES } from './domain';

/** Lesson credit for the wallet, or what's still owing on one lesson. */
export type CardPurpose = 'wallet_topup' | 'lesson_balance';

/**
 * created: the learner was sent to Stripe's payment page; paid: Stripe confirmed the money; expired:
 * the page was left or timed out (nothing charged); failed: Stripe couldn't start the payment;
 * attention: Stripe's record doesn't match ours, so an admin must check it (no credit added).
 */
export type CardPaymentStatus = 'created' | 'paid' | 'expired' | 'failed' | 'attention';

export const CARD_PAYMENT_STATUS: Record<CardPaymentStatus, { label: string; tone: 'slate' | 'green' | 'amber' | 'red' }> = {
  created: { label: 'Started, not paid', tone: 'slate' },
  paid: { label: 'Paid', tone: 'green' },
  expired: { label: 'Not completed', tone: 'slate' },
  failed: { label: 'Couldn’t start', tone: 'amber' },
  attention: { label: 'Needs checking', tone: 'red' },
};

export const CARD_PURPOSE: Record<CardPurpose, string> = {
  wallet_topup: 'Lesson credit',
  lesson_balance: 'Lesson balance',
};

/** One card payment is between these amounts (AUD). */
export const CARD_MIN = 1;
export const CARD_MAX = 5000;

/** A learner can open this many payment pages per hour (stops runaway retries). */
export const CARD_ATTEMPTS_PER_HOUR = 15;

/** Stripe's payment page stays open this long. */
export const CARD_SESSION_MINUTES = 60;

export const toCents = (amount: number) => Math.round(amount * 100);

export function creditPackage(id: string) {
  return CREDIT_PACKAGES.find(p => p.id === id) ?? null;
}

/** The payment in the Stripe dashboard (test or live). */
export function stripePaymentUrl(paymentIntentId: string, testMode: boolean): string {
  return `https://dashboard.stripe.com/${testMode ? 'test/' : ''}payments/${encodeURIComponent(paymentIntentId)}`;
}
