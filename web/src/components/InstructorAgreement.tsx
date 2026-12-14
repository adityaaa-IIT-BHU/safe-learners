// Instructors sign the Independent Contractor Agreement (SafeLearners' lawyer, 14 Dec 2026) before using
// the instructor portal (clause 4(a): "before being permitted to utilise the Company's online platform").
// The signature itself is recorded by the server (acceptInstructorAgreement); this is the screen.
import { doc } from 'firebase/firestore';
import { FileDown, FileSignature, LogOut } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { AGREEMENT_TITLE, AGREEMENT_VERSION, agreementBlocks, validAbn, type AgreementRecord } from '@shared/legal';
import { useAuth, useProfile } from '@/auth/AuthProvider';
import { Button, Card, CardHeader, Input, PageLoader } from '@/components/ui';
import { downloadSignedAgreement } from '@/lib/agreementPdf';
import { api, errorMessage } from '@/lib/api';
import { useDoc } from '@/lib/data';
import { db } from '@/lib/firebase';
import { LegalBlocks } from '@/pages/public/Legal';

type Billing = { businessName?: string; abn?: string; address?: string; suburb?: string; state?: string; postcode?: string };

/** Whether this instructor still has to sign the current version. */
export const needsAgreement = (p: { role?: string; agreementVersion?: string } | null | undefined) => p?.role === 'instructor' && p.agreementVersion !== AGREEMENT_VERSION;

export function SignAgreement() {
  const me = useProfile();
  const { signOut } = useAuth();
  const [details, setDetails] = useState<{ commission: string; signed: AgreementRecord | null } | null>(null);
  const { data: banking, loading } = useDoc(doc(db, 'users', me.id, 'private', 'banking'), (_, d) => d as { billing?: Billing });
  const fullName = `${me.firstName} ${me.surname ?? ''}`.trim();
  const [f, setF] = useState({ contractorName: '', contractorAddress: '', abn: '', noAbn: false, signatureName: '', signerTitle: '', agree: false });
  const [busy, setBusy] = useState(false);

  useEffect(() => { api.agreementDetails({}).then(setDetails).catch(err => toast.error(errorMessage(err))); }, []);
  useEffect(() => {
    if (loading) return;
    const b = banking?.billing ?? {};
    const addr = [b.address, b.suburb, [b.state, b.postcode].filter(Boolean).join(' ')].filter(Boolean).join(', ');
    setF(x => ({ ...x, contractorName: x.contractorName || b.businessName || fullName, contractorAddress: x.contractorAddress || addr, abn: x.abn || b.abn || '' }));
  }, [loading]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!details) return <PageLoader />;
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF(x => ({ ...x, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  const abnOk = f.noAbn || validAbn(f.abn);
  const ready = f.agree && f.contractorName.trim().length >= 2 && f.contractorAddress.trim().length >= 8 && abnOk && f.signatureName.trim().length >= 2;

  return (
    <div className="min-h-screen bg-ink-50 px-4 py-8 dark:bg-ink-950">
      <div className="mx-auto max-w-3xl space-y-5">
        <div className="flex items-start gap-3">
          <FileSignature className="mt-1 size-7 shrink-0 text-brand-600" />
          <div>
            <h1 className="text-2xl font-extrabold tracking-tight">{details.signed ? 'Please sign the updated agreement' : 'Sign your instructor agreement'}</h1>
            <p className="mt-1 text-sm text-ink-600 dark:text-ink-300">Before you use Safe Learners, please read and sign the {AGREEMENT_TITLE}. Your commission is <strong>{details.commission}</strong> of each booking. You can download a signed copy from Settings at any time.</p>
          </div>
        </div>

        <Card>
          <div className="max-h-[50vh] overflow-y-auto p-5 text-sm leading-relaxed text-ink-700 dark:text-ink-300 [&_h2]:mb-1 [&_h2]:mt-5 [&_h2]:font-bold [&_p]:mt-2">
            <h2 className="!mt-0 text-center text-base">{AGREEMENT_TITLE.toUpperCase()}</h2>
            <LegalBlocks blocks={agreementBlocks({ contractorName: f.contractorName, contractorAddress: f.contractorAddress, commission: details.commission, day: 'today’s', month: '(the date you sign)' })} />
          </div>
        </Card>

        <Card>
          <CardHeader title="Your details and signature" subtitle="These go into the agreement. If you trade through a company or business, use its name and address." />
          <form className="grid gap-4 p-5 sm:grid-cols-2" onSubmit={async e => {
            e.preventDefault();
            setBusy(true);
            try {
              await api.acceptInstructorAgreement({ version: AGREEMENT_VERSION, agree: f.agree, contractorName: f.contractorName, contractorAddress: f.contractorAddress, abn: f.noAbn ? undefined : f.abn, noAbnDeclaration: f.noAbn, signatureName: f.signatureName, signerTitle: f.signerTitle || undefined });
              toast.success('Thank you, your agreement is signed. A copy is in Settings.');
            } catch (err) { toast.error(errorMessage(err)); } finally { setBusy(false); }
          }}>
            <Input label="Name of the Independent Contractor" value={f.contractorName} onChange={set('contractorName')} hint="Your full name, or your business’s registered name" />
            <Input label="ABN" inputMode="numeric" value={f.abn} onChange={set('abn')} disabled={f.noAbn} error={!f.noAbn && f.abn.replace(/\D/g, '').length === 11 && !abnOk ? 'This ABN doesn’t look right. Please check it.' : undefined} />
            <Input label="Address" value={f.contractorAddress} onChange={set('contractorAddress')} wrapperClassName="sm:col-span-2" hint="Street, suburb, state and postcode (notices under the agreement go here)" />
            <label className="flex items-start gap-2 text-sm sm:col-span-2">
              <input type="checkbox" className="mt-1" checked={f.noAbn} onChange={set('noAbn')} />
              <span>I don’t have an ABN. I will give Safe Learners a completed ATO declaration of my reasons for not quoting an ABN (clause 5(a)(ii)).</span>
            </label>
            <Input label="Signature: type your full name" value={f.signatureName} onChange={set('signatureName')} placeholder={fullName} />
            <Input label="Title or position (if signing for a company)" value={f.signerTitle} onChange={set('signerTitle')} placeholder="e.g. Director (optional)" />
            <label className="flex items-start gap-2 text-sm sm:col-span-2">
              <input type="checkbox" className="mt-1" checked={f.agree} onChange={set('agree')} />
              <span>I have read the {AGREEMENT_TITLE} above and agree to it. I understand that typing my name and pressing <strong>Sign agreement</strong> is my electronic signature, which is as effective as a signature on paper.</span>
            </label>
            <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
              <Button type="submit" icon={<FileSignature className="size-4" />} loading={busy} disabled={!ready}>Sign agreement</Button>
              <Link to="/instructor-agreement" target="_blank" className="text-sm font-semibold underline">Open in a new tab</Link>
              <button type="button" className="ml-auto inline-flex items-center gap-1 text-sm font-semibold text-ink-500 underline" onClick={() => signOut()}><LogOut className="size-4" />Sign out</button>
            </div>
          </form>
        </Card>
      </div>
    </div>
  );
}

/** Settings card: the signed agreement, with a download (instructor) — also used by admins on a user's page. */
export function AgreementCard({ uid, name, admin = false }: { uid: string; name: string; admin?: boolean }) {
  const { data: rec, loading } = useDoc(doc(db, 'users', uid, 'private', 'agreement'), (_, d) => d as AgreementRecord);
  const [busy, setBusy] = useState(false);
  if (loading) return null;
  const current = rec?.version === AGREEMENT_VERSION;
  return (
    <Card className="h-fit p-5">
      <FileSignature className="size-6 text-ink-400" />
      <h3 className="mt-3 font-bold">{AGREEMENT_TITLE}</h3>
      {rec ? (
        <>
          <p className="mt-1 text-sm text-ink-500">
            Signed {new Date(rec.signedAt).toLocaleDateString('en-AU', { day: 'numeric', month: 'long', year: 'numeric' })} by {rec.signatureName}{rec.signerTitle ? ` (${rec.signerTitle})` : ''} for {rec.contractorName}. Commission at signing: {rec.commission}.
            {!current && <strong className="mt-1 block text-amber-700">An updated version needs signing{admin ? ' (they’ll be asked at their next sign-in)' : ''}.</strong>}
            {admin && rec.noAbnDeclaration && <strong className="mt-1 block text-amber-700">No ABN quoted: collect the ATO declaration (clause 5).</strong>}
          </p>
          <Button variant="secondary" className="mt-4" icon={<FileDown className="size-4" />} loading={busy} onClick={async () => {
            setBusy(true);
            try { await downloadSignedAgreement(rec, name); } catch (err) { toast.error(errorMessage(err)); } finally { setBusy(false); }
          }}>Download signed copy</Button>
        </>
      ) : (
        <p className="mt-1 text-sm text-ink-500">{admin ? 'Not signed yet. They’ll be asked to sign at their next sign-in to the instructor portal.' : 'Not signed yet.'} <Link to="/instructor-agreement" target="_blank" className="font-semibold underline">Read the agreement</Link></p>
      )}
    </Card>
  );
}
