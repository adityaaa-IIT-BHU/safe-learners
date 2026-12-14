// Two-step sign-in for administrators: the code step at sign-in, and the one-time set-up of an
// authenticator app (Google Authenticator, Microsoft Authenticator and similar). Learners and
// instructors never see these screens.
import {
  TotpMultiFactorGenerator, getMultiFactorResolver, multiFactor, reload, sendEmailVerification,
  type MultiFactorError, type MultiFactorResolver, type TotpSecret,
} from 'firebase/auth';
import { KeyRound, LogOut, ShieldCheck, Smartphone } from 'lucide-react';
import QRCode from 'qrcode';
import { useEffect, useState, type ReactNode } from 'react';
import { AUTHENTICATOR_ISSUER } from '@shared/security';
import { useAuth } from '@/auth/AuthProvider';
import { Button, Input } from '@/components/ui';
import { errorMessage } from '@/lib/api';
import { auth } from '@/lib/firebase';

/** The second step a sign-in needs, if the password was right and the account uses two-step sign-in. */
export function secondStepNeeded(err: unknown): MultiFactorResolver | null {
  if ((err as { code?: string } | null)?.code !== 'auth/multi-factor-auth-required') return null;
  return getMultiFactorResolver(auth, err as MultiFactorError);
}

const cleanCode = (c: string) => c.replace(/\D/g, '').slice(0, 6);

/** Enter the 6-digit code to finish signing in. */
export function SecondStepForm({ resolver, onDone, onCancel }: { resolver: MultiFactorResolver; onDone: () => void; onCancel: () => void }) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const hint = resolver.hints.find(h => h.factorId === TotpMultiFactorGenerator.FACTOR_ID);
  return (
    <form className="space-y-4" noValidate onSubmit={async e => {
      e.preventDefault();
      if (!hint) return;
      setBusy(true); setError(null);
      try {
        await resolver.resolveSignIn(TotpMultiFactorGenerator.assertionForSignIn(hint.uid, cleanCode(code)));
        onDone();
      } catch (err) { setError(errorMessage(err)); setCode(''); } finally { setBusy(false); }
    }}>
      <div className="flex items-start gap-3 rounded-xl bg-brand-50 p-3 text-sm dark:bg-brand-500/10">
        <Smartphone className="mt-0.5 size-5 shrink-0" />
        <p>Open your authenticator app and enter the 6-digit code for <b>{AUTHENTICATOR_ISSUER}</b>{hint?.displayName ? ` (${hint.displayName})` : ''}.</p>
      </div>
      {!hint && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">This account’s second step can’t be used here. Ask Cybria to reset your two-step sign-in.</p>}
      <Input label="6-digit code" inputMode="numeric" autoComplete="one-time-code" autoFocus maxLength={7} value={code} onChange={e => setCode(cleanCode(e.target.value))} />
      {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">{error}</p>}
      <Button type="submit" size="lg" className="w-full" loading={busy} disabled={cleanCode(code).length !== 6 || !hint}>Verify and sign in</Button>
      <p className="text-center text-sm"><button type="button" className="font-semibold text-ink-500 underline" onClick={onCancel}>Back</button></p>
      <p className="text-center text-xs text-ink-500">Lost your phone? Ask Cybria to reset your two-step sign-in.</p>
    </form>
  );
}

function Frame({ children }: { children: ReactNode }) {
  const { signOut, user } = useAuth();
  return (
    <div className="flex min-h-dvh items-center justify-center bg-ink-50 p-4 dark:bg-ink-950">
      <div className="w-full max-w-lg space-y-5 rounded-2xl bg-white p-6 shadow-xl dark:bg-ink-900">
        <div className="flex items-center gap-3">
          <ShieldCheck className="size-9 shrink-0 text-brand-600" />
          <div><p className="text-lg font-extrabold">Two-step sign-in</p><p className="text-xs text-ink-500">{user?.email}</p></div>
        </div>
        {children}
        <p className="border-t border-ink-100 pt-3 text-right text-sm dark:border-ink-800">
          <button className="inline-flex items-center gap-1 font-semibold text-ink-500 underline" onClick={() => signOut()}><LogOut className="size-4" />Sign out</button>
        </p>
      </div>
    </div>
  );
}

/**
 * Shown instead of the admin panel while an administrator who must use two-step sign-in is signed in
 * without it: set up an authenticator app (first time), or sign in again with the code.
 */
export function TwoStepSetup() {
  const { user, twoStep, refreshToken, signOut } = useAuth();
  const [secret, setSecret] = useState<TotpSecret | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [verifySent, setVerifySent] = useState(false);
  const [needsReSignIn, setNeedsReSignIn] = useState(false);
  const [recentLoginNeeded, setRecentLoginNeeded] = useState(false);

  useEffect(() => {
    if (!secret || !user?.email) { setQr(null); return; }
    QRCode.toDataURL(secret.generateQrCodeUrl(user.email, AUTHENTICATOR_ISSUER), { margin: 1, width: 220 }).then(setQr).catch(() => setQr(null));
  }, [secret, user?.email]);

  if (!user) return null;

  if (twoStep.enrolled || needsReSignIn) {
    return (
      <Frame>
        <p className="text-sm">{needsReSignIn
          ? 'Your authenticator app is set up. To finish, sign out and sign in again: after your password you’ll be asked for the 6-digit code.'
          : 'Your account uses two-step sign-in, but this session started without the code. Please sign out and sign in again with your password and the 6-digit code from your authenticator app.'}</p>
        <Button size="lg" className="w-full" icon={<LogOut className="size-4" />} onClick={() => signOut()}>Sign out and sign in again</Button>
      </Frame>
    );
  }

  const run = async (key: string, fn: () => Promise<void>) => {
    setBusy(key); setError(null);
    try { await fn(); } catch (err) {
      const c = (err as { code?: string }).code;
      if (c === 'auth/requires-recent-login') setRecentLoginNeeded(true);
      setError(errorMessage(err));
    } finally { setBusy(null); }
  };

  if (!user.emailVerified) {
    return (
      <Frame>
        <p className="text-sm">Administrators sign in with their password and a code from an authenticator app on their phone. First, please confirm your email address.</p>
        {verifySent && <p className="rounded-xl bg-green-50 p-3 text-sm text-green-800 dark:bg-green-500/10 dark:text-green-300">We’ve sent an email to {user.email}. Open the link in it, then come back here.</p>}
        {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
        <div className="flex flex-wrap gap-2">
          <Button loading={busy === 'send'} variant={verifySent ? 'secondary' : 'primary'} onClick={() => run('send', async () => { await sendEmailVerification(user, { url: `${window.location.origin}/admin` }); setVerifySent(true); })}>{verifySent ? 'Send again' : 'Send confirmation email'}</Button>
          <Button variant="secondary" loading={busy === 'check'} onClick={() => run('check', async () => {
            await reload(user);
            if (!auth.currentUser?.emailVerified) throw new Error('Your email isn’t confirmed yet. Open the link in the email first.');
            await refreshToken();
          })}>I’ve confirmed it</Button>
        </div>
      </Frame>
    );
  }

  return (
    <Frame>
      <p className="text-sm">Administrators of Safe Learners sign in with their password <b>and</b> a 6-digit code from an authenticator app on their phone. Setting it up takes about two minutes and is needed once.</p>
      {!secret ? (
        <>
          <ol className="list-inside list-decimal space-y-1 text-sm text-ink-600 dark:text-ink-300">
            <li>Install a free authenticator app on your phone, for example <b>Google Authenticator</b> or <b>Microsoft Authenticator</b>.</li>
            <li>Press <b>Start set-up</b> below and scan the QR code with the app.</li>
            <li>Type the 6-digit code the app shows.</li>
          </ol>
          {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
          <Button size="lg" className="w-full" icon={<KeyRound className="size-4" />} loading={busy === 'start'} onClick={() => run('start', async () => {
            const session = await multiFactor(user).getSession();
            setSecret(await TotpMultiFactorGenerator.generateSecret(session));
          })}>Start set-up</Button>
        </>
      ) : (
        <form className="space-y-4" noValidate onSubmit={e => {
          e.preventDefault();
          run('enrol', async () => {
            await multiFactor(user).enroll(TotpMultiFactorGenerator.assertionForEnrollment(secret, cleanCode(code)), 'Authenticator app');
            await refreshToken();
            // The new sign-in token normally includes the second step; if not, a fresh sign-in finishes it.
            const t = await user.getIdTokenResult();
            if (!t.signInSecondFactor) setNeedsReSignIn(true);
          });
        }}>
          <div className="grid items-center gap-4 sm:grid-cols-[auto_1fr]">
            <div className="mx-auto rounded-xl border border-ink-200 bg-white p-2 dark:border-ink-700">{qr ? <img src={qr} alt="QR code to scan with your authenticator app" width={180} height={180} /> : <div className="size-[180px]" />}</div>
            <div className="space-y-2 text-sm">
              <p>Scan this QR code with your authenticator app.</p>
              <p className="text-ink-500">Can’t scan it? In the app choose “Enter a setup key” and type:</p>
              <p className="break-all rounded-lg bg-ink-100 p-2 font-mono text-sm tracking-wider dark:bg-ink-800">{secret.secretKey.match(/.{1,4}/g)?.join(' ')}</p>
              <p className="text-xs text-ink-500">Account: {user.email} · Time-based</p>
            </div>
          </div>
          <Input label="6-digit code from the app" inputMode="numeric" autoComplete="one-time-code" autoFocus maxLength={7} value={code} onChange={e => setCode(cleanCode(e.target.value))} />
          {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
          <Button type="submit" size="lg" className="w-full" loading={busy === 'enrol'} disabled={cleanCode(code).length !== 6}>Turn on two-step sign-in</Button>
          <p className="text-xs text-ink-500">Keep the app on your phone: you’ll need a new code each time you sign in. If you lose your phone, Cybria can reset it.</p>
        </form>
      )}
      {recentLoginNeeded && (
        <Button variant="secondary" className="w-full" onClick={() => signOut()}>Sign out and sign in again</Button>
      )}
    </Frame>
  );
}
