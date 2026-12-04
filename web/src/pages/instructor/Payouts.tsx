// Instructor → Payouts: each approved fortnight with its activity statement, commission tax invoice
// and payout summary.
import { collection, orderBy, query } from 'firebase/firestore';
import { Banknote, FileText } from 'lucide-react';
import { useAuth } from '@/auth/AuthProvider';
import { Badge, Button, Card, EmptyState, PageHeader, formatMoney } from '@/components/ui';
import { useQuery } from '@/lib/data';
import { db } from '@/lib/firebase';
import { downloadActivityStatement, downloadCommissionInvoice, downloadPayoutSummary, type StatementDoc } from '@/lib/payouts';

const auDate = (iso?: string | null) => (iso ? iso.split('-').reverse().join('/') : '');

export function InstructorPayouts() {
  const { profile } = useAuth();
  const uid = profile?.id;
  const statements = useQuery(uid ? query(collection(db, 'users', uid, 'payoutStatements'), orderBy('periodStart', 'desc')) : null,
    (id, d) => ({ id, ...d } as StatementDoc), `instructor:payouts:${uid}`).data;
  return (
    <>
      <PageHeader title="Payouts" subtitle="You are paid every fortnight by bank transfer. Each payout comes with an activity statement, a tax invoice for the Safe Learners service fee and a payout summary." />
      {statements.length === 0 ? <Card><EmptyState icon={<Banknote className="size-6" />} title="No payouts yet" body="Your first statement appears here once a fortnight with completed, paid lessons has been approved." /></Card> : (
        <div className="space-y-3">
          {statements.map(s => (
            <Card key={s.id} className="p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="font-bold">{auDate(s.periodStart)} – {auDate(s.periodEnd)}</p>
                  <p className="text-sm text-ink-500">{s.totals.lessons} lesson(s) · lesson value {formatMoney(s.totals.gross)} · service fee {formatMoney(s.totals.commission)} + GST {formatMoney(s.totals.commissionGst)}</p>
                  {s.held?.length ? <p className="text-xs text-amber-700 dark:text-amber-300">{s.held.length} lesson(s) on hold until the learner has paid</p> : null}
                </div>
                <div className="text-right">
                  <p className="text-2xl font-extrabold">{formatMoney(s.totals.net)}</p>
                  {s.status === 'paid' ? <Badge tone="green">Paid {auDate(s.paidDate)}</Badge> : <Badge tone="blue">Approved – transfer pending</Badge>}
                </div>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button size="sm" variant="secondary" icon={<FileText className="size-4" />} onClick={() => downloadActivityStatement(s)}>Activity statement</Button>
                {s.totals.lessons > 0 && <Button size="sm" variant="secondary" icon={<FileText className="size-4" />} onClick={() => downloadCommissionInvoice(s)}>Tax invoice</Button>}
                {s.totals.lessons > 0 && <Button size="sm" variant="secondary" icon={<FileText className="size-4" />} onClick={() => downloadPayoutSummary(s)}>Payout summary</Button>}
              </div>
            </Card>
          ))}
        </div>
      )}
    </>
  );
}
