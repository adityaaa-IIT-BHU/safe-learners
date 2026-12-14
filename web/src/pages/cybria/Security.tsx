// Super Admin → Security: two-step sign-in for administrators (on/off), who has set up an
// authenticator app, and resetting one (e.g. a lost phone). Every action is checked on the server.
import { Lock, RotateCcw, ShieldCheck, ShieldOff } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { useAuth } from '@/auth/AuthProvider';
import { Badge, Button, Card, CardHeader, EmptyState, Modal, PageHeader, PageLoader, Textarea } from '@/components/ui';
import { api, errorMessage, type SecurityOverview } from '@/lib/api';

const when = (d?: string | null) => (d ? new Date(d).toLocaleDateString('en-AU', { dateStyle: 'medium' }) : '');

export function Security() {
  const { user, refreshToken } = useAuth();
  const [data, setData] = useState<SecurityOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [changing, setChanging] = useState<'off' | 'required' | null>(null);
  const [resetting, setResetting] = useState<SecurityOverview['admins'][number] | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => { api.securityOverview({}).then(setData).catch(err => setError(errorMessage(err))); }, []);
  useEffect(load, [load]);

  if (error) return <Card><EmptyState icon={<ShieldOff className="size-6" />} title="Couldn’t load security settings" body={error} /></Card>;
  if (!data) return <PageLoader />;
  const on = data.adminTwoStep === 'required';
  const active = data.admins.filter(a => a.status === 'active');
  const notSetUp = active.filter(a => !a.enrolled);

  return (
    <>
      <PageHeader title="Security" subtitle="Two-step sign-in for administrators: a password plus a 6-digit code from an authenticator app. Learners and instructors are not affected." />
      <Card>
        <CardHeader title="Two-step sign-in for administrators" subtitle={on
          ? 'Required: every client admin and Cybria Super Admin must enter a code from their authenticator app each time they sign in.'
          : 'Off: administrators sign in with their password only.'}
          action={on ? <Badge tone="green"><ShieldCheck className="size-3" />Required</Badge> : <Badge tone="amber">Off</Badge>} />
        <div className="space-y-3 p-5 text-sm">
          {!data.authenticator.ok && <p className="rounded-xl bg-amber-50 p-3 text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">{data.authenticator.detail} It must be switched on in the sign-in service before two-step sign-in can be required.</p>}
          {on && notSetUp.length > 0 && <p className="rounded-xl bg-blue-50 p-3 text-blue-900 dark:bg-blue-500/10 dark:text-blue-200">{notSetUp.length} administrator(s) haven’t set up their authenticator app yet. They’ll be asked to at their next sign-in; until then they can’t use the admin panel.</p>}
          <div className="flex flex-wrap gap-2">
            {on
              ? <Button variant="secondary" icon={<ShieldOff className="size-4" />} onClick={() => { setChanging('off'); setReason(''); }}>Turn off</Button>
              : <Button icon={<Lock className="size-4" />} disabled={!data.authenticator.ok} onClick={() => { setChanging('required'); setReason(''); }}>Require two-step sign-in</Button>}
          </div>
        </div>
      </Card>

      <Card className="mt-4">
        <CardHeader title="Administrators" subtitle="Who has an authenticator app set up. Reset one if an administrator loses their phone: they set up a new app at their next sign-in." />
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs uppercase text-ink-400"><th className="px-4 py-2">Administrator</th><th className="px-4 py-2">Type</th><th className="px-4 py-2">Account</th><th className="px-4 py-2">Authenticator app</th><th className="px-4 py-2" /></tr></thead>
            <tbody className="divide-y divide-ink-100 dark:divide-ink-800">
              {data.admins.map(a => (
                <tr key={a.uid}>
                  <td className="px-4 py-2"><p className="font-semibold">{a.name}</p><p className="text-xs text-ink-500">{a.email}</p></td>
                  <td className="px-4 py-2">{a.kind === 'super' ? <Badge tone="blue">Cybria Super Admin</Badge> : <Badge>Client admin</Badge>}</td>
                  <td className="px-4 py-2">{a.status === 'active' ? 'Active' : a.status}</td>
                  <td className="px-4 py-2">{a.enrolled ? <Badge tone="green">Set up {when(a.factors[0]?.enrolledAt)}</Badge> : <Badge tone={on ? 'amber' : 'slate'}>Not set up</Badge>}</td>
                  <td className="px-4 py-2 text-right">{a.enrolled && <Button size="sm" variant="secondary" icon={<RotateCcw className="size-4" />} onClick={() => { setResetting(a); setReason(''); }}>Reset</Button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Modal open={!!changing} onClose={() => setChanging(null)} title={changing === 'required' ? 'Require two-step sign-in?' : 'Turn off two-step sign-in?'}
        footer={<><Button variant="ghost" onClick={() => setChanging(null)}>Back</Button>
          <Button variant={changing === 'off' ? 'danger' : 'primary'} loading={busy} disabled={reason.trim().length < 3} onClick={async () => {
            setBusy(true);
            try {
              const r = await api.saveSecuritySettings({ adminTwoStep: changing!, reason: reason.trim() });
              toast.success(changing === 'required' ? `Two-step sign-in is now required.${r.signedOut ? ` ${r.signedOut} other administrator(s) will be asked to sign in again.` : ''}` : 'Two-step sign-in turned off.');
              setChanging(null);
              // Your own sign-in picks up the change straight away (you may be asked to set up your app).
              await api.onboardUser({}).catch(() => undefined);
              await refreshToken();
              load();
            } catch (err) { toast.error(errorMessage(err)); } finally { setBusy(false); }
          }}>{changing === 'required' ? 'Require it' : 'Turn off'}</Button></>}>
        <div className="space-y-3 text-sm">
          {changing === 'required'
            ? <p>Every administrator (client admins and Cybria Super Admins, you included: {user?.email}) will need a code from an authenticator app to sign in. Other administrators are signed out now; anyone who hasn’t set up an app will be guided through it at their next sign-in.</p>
            : <p>Administrators will sign in with their password only. Their authenticator apps stay set up, ready if you turn it on again.</p>}
          <Textarea label="Reason (recorded)" rows={2} value={reason} onChange={e => setReason(e.target.value)} />
        </div>
      </Modal>

      <Modal open={!!resetting} onClose={() => setResetting(null)} title={`Reset ${resetting?.name ?? ''}’s authenticator?`}
        footer={<><Button variant="ghost" onClick={() => setResetting(null)}>Back</Button>
          <Button variant="danger" loading={busy} disabled={reason.trim().length < 3} onClick={async () => {
            setBusy(true);
            try { await api.resetAdminTwoStep({ uid: resetting!.uid, reason: reason.trim() }); toast.success('Reset. They’ll set up a new authenticator app at their next sign-in.'); setResetting(null); load(); }
            catch (err) { toast.error(errorMessage(err)); } finally { setBusy(false); }
          }}>Reset</Button></>}>
        <div className="space-y-3 text-sm">
          <p>Their current authenticator app stops working and they are signed out. At their next sign-in (password only) they set up a new app. Check it really is them asking before you reset.</p>
          <Textarea label="Reason (recorded)" rows={2} value={reason} onChange={e => setReason(e.target.value)} />
        </div>
      </Modal>
    </>
  );
}
