// Finance → Payouts: fortnightly instructor payout runs. A draft is prepared automatically after each
// fortnight; an administrator with Finance approval access approves it and records each transfer.
import { collection, orderBy, query } from 'firebase/firestore';
import { Banknote, CheckCircle2, Download, FileText, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { PAYOUT_RUN_STATUS, type PayoutRunStatus } from '@shared/payouts';
import { useAuth } from '@/auth/AuthProvider';
import { Badge, Button, Card, CardHeader, EmptyState, Input, Modal, Textarea, formatMoney } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';
import { useQuery } from '@/lib/data';
import { db } from '@/lib/firebase';
import { downloadActivityStatement, downloadCommissionInvoice, downloadPayoutSummary, downloadRunCsv, type StatementDoc } from '@/lib/payouts';

interface Run { id: string; periodStart: string; periodEnd: string; status: PayoutRunStatus; instructors: number; held: number; totals: { lessons: number; gross: number; commission: number; commissionGst: number; net: number }; approvedBy?: string; history?: { at: string; action: string; by: string }[] }
const auDate = (iso: string) => iso.split('-').reverse().join('/');
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney' }).format(new Date());

export function Payouts() {
  const { can } = useAuth();
  const runs = useQuery(query(collection(db, 'payoutRuns'), orderBy('periodStart', 'desc')), (id, d) => ({ id, ...d } as Run), 'admin:payoutRuns').data;
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = runs.find(r => r.id === open) ?? null;
  return (
    <div className="space-y-4">
      <Card className="p-4 text-sm text-ink-600 dark:text-ink-300">
        Instructors are paid every fortnight (Monday to Sunday). After each fortnight a draft is prepared automatically from completed lessons and kept late-cancellation fees, using the commission fixed when each lesson was confirmed. Lessons not yet paid for through Safe Learners stay on hold and move to a later run once paid. An administrator with Finance approval access approves the run; each instructor then sees their activity statement, commission tax invoice and payout summary. Transfers are made from the Safe Learners bank account and recorded here.
      </Card>
      <div className="flex flex-wrap gap-2">
        {can('finance', 'edit') && <Button variant="secondary" icon={<RefreshCw className="size-4" />} loading={busy} onClick={async () => {
          setBusy(true);
          try { const r = await api.payoutBuildNow({}); toast.success(`Draft ready: ${r.instructors} instructor(s), ${r.lessons} lesson(s), ${formatMoney(r.net)}${r.held ? `, ${r.held} on hold` : ''}`); setOpen(r.runId); } catch (err) { toast.error(errorMessage(err)); } finally { setBusy(false); }
        }}>Prepare / refresh draft for the last fortnight</Button>}
      </div>
      {runs.length === 0 ? <Card><EmptyState icon={<Banknote className="size-6" />} title="No payout runs yet" body="The first draft is prepared automatically the day after the first fortnight ends." /></Card> : (
        <Card className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-ink-50 text-left text-xs uppercase text-ink-500 dark:bg-ink-800/60"><tr><th className="px-4 py-2">Fortnight</th><th className="px-4 py-2">Status</th><th className="px-4 py-2 text-right">Instructors</th><th className="px-4 py-2 text-right">Lessons</th><th className="px-4 py-2 text-right">Payouts</th><th className="px-4 py-2 text-right">Service fees + GST</th><th className="px-4 py-2 text-right">On hold</th></tr></thead>
            <tbody className="divide-y divide-ink-100 dark:divide-ink-800">
              {runs.map(r => (
                <tr key={r.id} className="cursor-pointer hover:bg-ink-50 dark:hover:bg-ink-800/40" onClick={() => setOpen(r.id)}>
                  <td className="px-4 py-2 font-semibold underline">{auDate(r.periodStart)} – {auDate(r.periodEnd)}</td>
                  <td className="px-4 py-2"><Badge tone={PAYOUT_RUN_STATUS[r.status].tone}>{PAYOUT_RUN_STATUS[r.status].label}</Badge></td>
                  <td className="px-4 py-2 text-right">{r.instructors}</td>
                  <td className="px-4 py-2 text-right">{r.totals?.lessons ?? 0}</td>
                  <td className="px-4 py-2 text-right font-semibold">{formatMoney(r.totals?.net ?? 0)}</td>
                  <td className="px-4 py-2 text-right">{formatMoney((r.totals?.commission ?? 0) + (r.totals?.commissionGst ?? 0))}</td>
                  <td className="px-4 py-2 text-right">{r.held || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
      {run && <RunDetail run={run} onClose={() => setOpen(null)} />}
    </div>
  );
}

function RunDetail({ run, onClose }: { run: Run; onClose: () => void }) {
  const { can } = useAuth();
  const statements = useQuery(query(collection(db, 'payoutRuns', run.id, 'statements')), (id, d) => ({ id, ...d } as StatementDoc), `admin:payoutStatements:${run.id}`).data
    .sort((a, b) => a.instructorName.localeCompare(b.instructorName));
  const [busy, setBusy] = useState(false);
  const [paying, setPaying] = useState<StatementDoc | null>(null);
  const [ref, setRef] = useState('');
  const [date, setDate] = useState(today());
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState('');
  const missingBank = statements.filter(s => s.lines.length && s.bankMissing);
  const act = async (fn: () => Promise<unknown>, done: string) => { setBusy(true); try { await fn(); toast.success(done); return true; } catch (err) { toast.error(errorMessage(err)); return false; } finally { setBusy(false); } };

  return (
    <Modal open onClose={onClose} size="xl" title={`Payout run ${auDate(run.periodStart)} – ${auDate(run.periodEnd)}`}>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={PAYOUT_RUN_STATUS[run.status].tone}>{PAYOUT_RUN_STATUS[run.status].label}</Badge>
          <span className="text-sm text-ink-500">{run.totals.lessons} lesson(s) · lesson value {formatMoney(run.totals.gross)} · service fees {formatMoney(run.totals.commission)} + GST {formatMoney(run.totals.commissionGst)} · <b className="text-ink-900 dark:text-white">payouts {formatMoney(run.totals.net)}</b></span>
          <span className="flex-1" />
          <Button size="sm" variant="ghost" icon={<Download className="size-4" />} onClick={() => downloadRunCsv(run.id, statements)}>Export (CSV)</Button>
        </div>
        {run.status === 'draft' && (
          <Card className="space-y-2 p-4 text-sm">
            <p>Check the statements below, then approve. Approving fixes the run, numbers the commission tax invoices and shows the documents to each instructor. It does not send money.</p>
            {missingBank.length > 0 && <p className="text-amber-700 dark:text-amber-300">No bank account on file for: {missingBank.map(s => s.instructorName).join(', ')}. Ask them to add it in Settings before you transfer.</p>}
            <div className="flex flex-wrap gap-2">
              {can('finance', 'approve') ? <Button icon={<CheckCircle2 className="size-4" />} loading={busy} disabled={!statements.some(s => s.lines.length)} onClick={() => act(() => api.payoutApprove({ runId: run.id }), 'Run approved; instructors can now see their documents')}>Approve run</Button>
                : <p className="text-ink-500">Approval needs Finance approval access.</p>}
              {can('finance', 'edit') && <Button variant="ghost" onClick={() => { setCancelling(true); setReason(''); }}>Cancel draft</Button>}
            </div>
          </Card>
        )}
        {statements.length === 0 ? <EmptyState title="No lessons to pay in this run" /> : (
          <div className="overflow-x-auto rounded-xl border border-ink-200 dark:border-ink-700">
            <table className="w-full text-sm">
              <thead className="bg-ink-50 text-left text-xs uppercase text-ink-500 dark:bg-ink-800/60"><tr><th className="px-3 py-2">Instructor</th><th className="px-3 py-2 text-right">Lessons</th><th className="px-3 py-2 text-right">Value</th><th className="px-3 py-2 text-right">Fee + GST</th><th className="px-3 py-2 text-right">Payout</th><th className="px-3 py-2">Bank</th><th className="px-3 py-2">Documents</th><th className="px-3 py-2">Transfer</th></tr></thead>
              <tbody className="divide-y divide-ink-100 dark:divide-ink-800">
                {statements.map(s => (
                  <tr key={s.id}>
                    <td className="px-3 py-2 font-semibold">{s.instructorName}{s.held?.length ? <span className="block text-xs font-normal text-amber-700 dark:text-amber-300">{s.held.length} on hold</span> : null}</td>
                    <td className="px-3 py-2 text-right">{s.totals.lessons}</td>
                    <td className="px-3 py-2 text-right">{formatMoney(s.totals.gross)}</td>
                    <td className="px-3 py-2 text-right">{formatMoney(s.totals.commission + s.totals.commissionGst)}</td>
                    <td className="px-3 py-2 text-right font-semibold">{formatMoney(s.totals.net)}</td>
                    <td className="px-3 py-2 text-xs">{s.bankMasked ?? <Badge tone="amber">Missing</Badge>}</td>
                    <td className="px-3 py-2">
                      <div className="flex flex-wrap gap-1">
                        <Button size="sm" variant="ghost" icon={<FileText className="size-3.5" />} onClick={() => downloadActivityStatement(s)}>Activity</Button>
                        {s.lines.length > 0 && <Button size="sm" variant="ghost" icon={<FileText className="size-3.5" />} onClick={() => downloadCommissionInvoice(s)}>Invoice</Button>}
                        {s.lines.length > 0 && <Button size="sm" variant="ghost" icon={<FileText className="size-3.5" />} onClick={() => downloadPayoutSummary(s)}>Summary</Button>}
                      </div>
                    </td>
                    <td className="px-3 py-2 text-xs">
                      {s.status === 'paid' ? <span>Paid {s.paidDate ? auDate(s.paidDate) : ''}<br />{s.paidReference}</span>
                        : s.status === 'approved' && s.lines.length && can('finance', 'approve') ? <Button size="sm" variant="secondary" onClick={() => { setPaying(s); setRef(''); setDate(today()); }}>Record transfer</Button>
                        : s.lines.length ? <span className="text-ink-500">After approval</span> : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {(run.history ?? []).length > 0 && <div className="text-xs text-ink-500">{[...(run.history ?? [])].reverse().map((h, i) => <p key={i}>{new Date(h.at).toLocaleString('en-AU', { dateStyle: 'medium', timeStyle: 'short' })} · {h.action} · {h.by}</p>)}</div>}
      </div>
      <Modal open={!!paying} onClose={() => setPaying(null)} title={`Record transfer to ${paying?.instructorName ?? ''}`}
        footer={<Button loading={busy} disabled={ref.trim().length < 2 || !date} onClick={async () => { if (await act(() => api.payoutMarkPaid({ runId: run.id, instructorId: paying!.instructorId, reference: ref.trim(), paidDate: date }), 'Transfer recorded; the instructor has been told')) setPaying(null); }}>Record transfer</Button>}>
        {paying && <div className="space-y-3 text-sm">
          <p>Transfer <b>{formatMoney(paying.totals.net)}</b> to {paying.bankMasked ?? 'the instructor’s account (missing)'} from the Safe Learners bank account first, then record it here.</p>
          <Input label="Date of transfer" type="date" max={today()} value={date} onChange={e => setDate(e.target.value)} />
          <Input label="Bank transfer reference" value={ref} onChange={e => setRef(e.target.value)} />
        </div>}
      </Modal>
      <Modal open={cancelling} onClose={() => setCancelling(false)} title="Cancel this draft?"
        footer={<Button variant="danger" loading={busy} disabled={reason.trim().length < 3} onClick={async () => { if (await act(() => api.payoutCancel({ runId: run.id, reason: reason.trim() }), 'Draft cancelled')) { setCancelling(false); onClose(); } }}>Cancel draft</Button>}>
        <Textarea label="Reason (recorded)" value={reason} onChange={e => setReason(e.target.value)} />
        <CardHeader title="" />
      </Modal>
    </Modal>
  );
}
