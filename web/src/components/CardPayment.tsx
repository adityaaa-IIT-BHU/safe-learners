import { CreditCard, FlaskConical } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { api, errorMessage, type CardPaymentResult } from '@/lib/api';
import { Button, formatMoney } from './ui';

type Settings = { enabled: boolean; testMode: boolean; webhook: boolean };
let settingsPromise: Promise<Settings> | null = null;

/** Whether card payments are switched on (asked once per page load). null while loading. */
export function useCardPayments(): Settings | null {
  const [s, setS] = useState<Settings | null>(null);
  useEffect(() => {
    settingsPromise ??= api.cardPaymentSettings({}).catch(() => {
      settingsPromise = null;
      return { enabled: false, testMode: false, webhook: false };
    });
    let live = true;
    settingsPromise.then(v => live && setS(v));
    return () => { live = false; };
  }, []);
  return s;
}

/** Sends the learner to Stripe's secure payment page. */
export function PayByCardButton({ request, children, className, size = 'lg' }: {
  request: Parameters<typeof api.createCardCheckout>[0];
  children: ReactNode;
  className?: string;
  size?: 'sm' | 'md' | 'lg';
}) {
  const [busy, setBusy] = useState(false);
  return (
    <Button size={size} className={className} loading={busy} icon={<CreditCard className="size-5" />} onClick={async () => {
      setBusy(true);
      try {
        const { url } = await api.createCardCheckout(request);
        window.location.assign(url);
      } catch (err) {
        toast.error(errorMessage(err));
        setBusy(false);
      }
    }}>{children}</Button>
  );
}

/** Shown while Stripe is in test mode, so testers know which card to use and that nothing is charged. */
export function TestModeNote() {
  return (
    <p className="flex items-start gap-2 rounded-xl bg-amber-50 p-3 text-xs text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
      <FlaskConical className="mt-0.5 size-4 shrink-0" />
      <span><strong>Test mode, no real money.</strong> Pay with card 4242 4242 4242 4242, any future expiry date and any 3-digit CVC.</span>
    </p>
  );
}

/**
 * After Stripe sends the learner back (?card=success|cancelled&payment=…): checks the payment with
 * Stripe, tells the learner the result, and tidies the address bar.
 */
export function useCardReturn(onDone?: (r: CardPaymentResult) => void) {
  const [params, setParams] = useSearchParams();
  const handled = useRef<string | null>(null);
  const outcome = params.get('card');
  const paymentId = params.get('payment');
  useEffect(() => {
    if (!outcome || !paymentId || handled.current === paymentId) return;
    handled.current = paymentId;
    const cancel = outcome === 'cancelled';
    (async () => {
      try {
        let r = await api.confirmCardPayment({ paymentId, cancel });
        // Straight after paying, Stripe can take a moment to mark it paid.
        for (let i = 0; !cancel && r.status === 'created' && i < 4; i++) {
          await new Promise(res => setTimeout(res, 2000));
          r = await api.confirmCardPayment({ paymentId });
        }
        if (r.status === 'paid') {
          toast.success(r.purpose === 'lesson_balance'
            ? (r.appliedAmount ? `Payment received. ${formatMoney(r.appliedAmount)} paid for this lesson.` : `Payment received. ${formatMoney(r.amount)} is in your wallet as credit.`)
            : `Payment received. ${formatMoney(r.amount)} added to your wallet.`);
        } else if (cancel || r.status === 'expired') toast.message('Payment cancelled. Nothing was charged.');
        else if (r.status === 'attention') toast.error('We received your payment but need to check it. Our team has been told and will sort it out.');
        else toast.message('Your payment is still being confirmed. It will appear here shortly.');
        onDone?.(r);
      } catch (err) {
        toast.error(errorMessage(err));
      } finally {
        const next = new URLSearchParams(params);
        next.delete('card');
        next.delete('payment');
        setParams(next, { replace: true });
      }
    })();
  }, [outcome, paymentId]); // eslint-disable-line react-hooks/exhaustive-deps
}
