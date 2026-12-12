import { collection, limit, orderBy, query } from 'firebase/firestore';
import { AlertTriangle, CreditCard, ExternalLink, RefreshCw, XCircle } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { CARD_PAYMENT_STATUS, CARD_PURPOSE, stripePaymentUrl, type CardPaymentStatus, type CardPurpose } from '@shared/payments';
import { useCardPayments } from '@/components/CardPayment';
import { Badge, Button, Card, CardHeader, EmptyState, Input, Select, Stat, cx, formatMoney } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { toDate, useQuery } from '@/lib/data';
import { db } from '@/lib/firebase';

interface CardPaymentRow {
  id: string;
  uid: string;
  learnerName?: string;
  learnerEmail?: string | null;
  purpose: CardPurpose;
  amount: number;
  description?: string;
  bookingId?: string | null;
  bookingRef?: string | null;
  status: CardPaymentStatus;
  testMode?: boolean;
  createdAt?: Date;
  paidAt?: Date;
  paymentIntentId?: string | null;
  error?: string;
  appliedAmount?: number;
  history?: { at: string; status: string; note?: string }[];
}

const when = (d?: Date) => (d ? d.toLocaleString('en-AU', { dateStyle: 'medium', timeStyle: 'short' }) : '—');

/** Finance → Card payments: every Stripe payment page opened, and what happened to it. */
export function CardPayments() {
  const settings = useCardPayments();
  const { data } = useQuery(
    query(collection(db, 'cardPayments'), orderBy('createdAt', 'desc'), limit(500)),
    (id, d) => ({ id, ...d, amount: Number(d.amount ?? 0), createdAt: toDate(d.createdAt), paidAt: toDate(d.paidAt) }) as CardPaymentRow,
    'admin:cardPayments',
  );
  const [statusF, setStatusF] = useState('');
  const [q, setQ] = useState('');
  const [checking, setChecking] = useState<string | null>(null);
  const paid = data.filter(p => p.status === 'paid');
  const attention = data.filter(p => p.status === 'attention');
  const needle = q.trim().toLowerCase();
  const list = data.filter(p => (!statusF || p.status === statusF)
    && (!needle || [p.learnerName, p.learnerEmail, p.bookingRef, p.paymentIntentId, p.id].some(x => (x ?? '').toLowerCase().includes(needle))));

  const check = async (p: CardPaymentRow) => {
    setChecking(p.id);
    try {
      const r = await api.confirmCardPayment({ paymentId: p.id });
      toast.success(`Stripe says: ${CARD_PAYMENT_STATUS[r.status as CardPaymentStatus]?.label ?? r.status}`);
    } catch (err) { toast.error(errorMessage(err)); } finally { setChecking(null); }
  };

  return (
    <div className="space-y-4">
      <Card className="flex items-start gap-3 p-5 text-sm">
        <CreditCard className="mt-0.5 size-5 shrink-0 text-ink-500" />
        {settings === null ? <p>Checking the Stripe connection…</p> : !settings.enabled ? (
          <p>Card payments are <strong>off</strong>. Learners are told payment is due before the lesson. They switch on once the Stripe keys are added to the server settings.</p>
        ) : (
          <div className="space-y-1">
            <p>Connected to Stripe in {settings.testMode ? <Badge tone="amber">test mode</Badge> : <Badge tone="green">live mode</Badge>}{settings.testMode && ' (no real money is taken)'}.</p>
            <p className="text-ink-500">{settings.webhook
              ? 'Stripe notifications are set up, so payments are confirmed even if the learner closes the page.'
              : 'Stripe notifications are not set up yet: payments are confirmed when the learner returns to the site, or with “Check with Stripe” below.'}</p>
            <p className="text-ink-500">Every card payment is added to the learner’s wallet as a payment received (method “Card (online, Stripe)”), so invoices, Xero and refunds treat it like any other paid credit.</p>
          </div>
        )}
      </Card>

      <div className="grid gap-4 sm:grid-cols-3">
        <Stat label="Paid by card" value={paid.length} icon={<CreditCard className="size-4" />} sub={formatMoney(paid.reduce((t, p) => t + p.amount, 0))} />
        <Stat label="Needs checking" value={attention.length} icon={<AlertTriangle className="size-4" />} sub={attention.length ? 'Paid in Stripe but not credited' : 'Nothing to check'} />
        <Stat label="Not completed" value={data.filter(p => p.status === 'expired' || p.status === 'created').length} icon={<XCircle className="size-4" />} sub="Payment page left or still open" />
      </div>

      <Card>
        <CardHeader title="Card payments" subtitle="Newest first. Learners pay on Stripe’s secure page; card details never reach SafeLearners." />
        <div className="flex flex-wrap gap-3 px-5 pb-4">
          <div className="min-w-[220px] flex-1"><Input placeholder="Search learner, booking or Stripe reference" value={q} onChange={e => setQ(e.target.value)} /></div>
          <Select value={statusF} onChange={e => setStatusF(e.target.value)} className="w-48">
            <option value="">All statuses</option>
            {Object.entries(CARD_PAYMENT_STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </Select>
        </div>
        {list.length === 0 ? <EmptyState title="No card payments yet" body="Payments appear here as soon as a learner opens the payment page." /> : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-ink-50 text-left text-xs uppercase tracking-wide text-ink-500 dark:bg-ink-800/50">
                <tr><th className="px-4 py-2">Started</th><th className="px-4 py-2">Learner</th><th className="px-4 py-2">For</th><th className="px-4 py-2 text-right">Amount</th><th className="px-4 py-2">Status</th><th className="px-4 py-2">Stripe</th></tr>
              </thead>
              <tbody className="divide-y divide-ink-100 dark:divide-ink-800">
                {list.map(p => (
                  <tr key={p.id} className="align-top">
                    <td className="whitespace-nowrap px-4 py-2">{when(p.createdAt)}{p.testMode && <span className="ml-2"><Badge tone="amber">test</Badge></span>}</td>
                    <td className="px-4 py-2"><p className="font-semibold">{p.learnerName || '—'}</p><p className="text-xs text-ink-500">{p.learnerEmail}</p></td>
                    <td className="px-4 py-2">
                      <p>{CARD_PURPOSE[p.purpose] ?? p.purpose}</p>
                      <p className="text-xs text-ink-500">{p.purpose === 'lesson_balance' && p.bookingId
                        ? <Link className="underline" to={`/admin/bookings?open=${p.bookingId}`}>{p.bookingRef ?? p.bookingId}</Link>
                        : p.description}</p>
                    </td>
                    <td className="whitespace-nowrap px-4 py-2 text-right font-semibold">{formatMoney(p.amount)}</td>
                    <td className="px-4 py-2">
                      <Badge tone={CARD_PAYMENT_STATUS[p.status]?.tone ?? 'slate'}>{CARD_PAYMENT_STATUS[p.status]?.label ?? p.status}</Badge>
                      {p.paidAt && <p className="mt-1 text-xs text-ink-500">Paid {when(p.paidAt)}</p>}
                      {p.error && <p className={cx('mt-1 max-w-xs text-xs', p.status === 'attention' ? 'text-red-700 dark:text-red-400' : 'text-ink-500')}>{p.error}</p>}
                    </td>
                    <td className="px-4 py-2">
                      {p.paymentIntentId ? (
                        <a className="inline-flex items-center gap-1 text-xs font-semibold underline" href={stripePaymentUrl(p.paymentIntentId, !!p.testMode)} target="_blank" rel="noreferrer">
                          Open in Stripe <ExternalLink className="size-3" />
                        </a>
                      ) : p.status === 'created' ? (
                        <Button size="sm" variant="secondary" icon={<RefreshCw className="size-4" />} loading={checking === p.id} onClick={() => check(p)}>Check with Stripe</Button>
                      ) : <span className="text-xs text-ink-400">—</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
