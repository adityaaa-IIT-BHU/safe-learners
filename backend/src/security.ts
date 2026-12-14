// Two-step sign-in for administrators: the Cybria Super Admin switch, the status of every
// administrator, and resetting an administrator's authenticator (e.g. a lost phone). The checks
// themselves are in core.ts (server) and firestore.rules / storage.rules (database and files).
import { onCall, type CallableRequest } from 'firebase-functions/v2/https';
import { securityFrom, type TwoStepMode } from '../../shared/security';
import { adminAudit, applyClaims } from './admins';
import { FieldValue, auth, db, fail, forgetSecuritySettings, logger, requireSuperAdmin, securitySettings, superAdminConfig } from './core';

const opts = { region: 'australia-southeast1', cors: true };
const SETTINGS = db.doc('integrations/security');
const inEmulator = () => process.env.FUNCTIONS_EMULATOR === 'true';

interface AdminRow {
  uid: string; email: string | null; name: string; kind: 'super' | 'client'; status: string;
  enrolled: boolean; factors: { name: string | null; type: string; enrolledAt: string | null }[];
}

async function adminRows(): Promise<AdminRow[]> {
  const rows: AdminRow[] = [];
  const cfg = superAdminConfig();
  const supers = new Map<string, import('firebase-admin/auth').UserRecord>();
  for (const uid of cfg.uids) { const u = await auth.getUser(uid).catch(() => null); if (u) supers.set(u.uid, u); }
  for (const email of cfg.emails) { const u = await auth.getUserByEmail(email).catch(() => null); if (u && u.emailVerified) supers.set(u.uid, u); }
  const factorsOf = (u: import('firebase-admin/auth').UserRecord | null) => (u?.multiFactor?.enrolledFactors ?? []).map(f => ({ name: f.displayName ?? null, type: f.factorId, enrolledAt: f.enrollmentTime ?? null }));
  for (const u of supers.values()) {
    const factors = factorsOf(u);
    rows.push({ uid: u.uid, email: u.email ?? null, name: u.displayName || u.email || u.uid, kind: 'super', status: u.disabled ? 'disabled' : 'active', enrolled: factors.length > 0, factors });
  }
  for (const d of (await db.collection('adminAccounts').get()).docs) {
    if (supers.has(d.id)) continue;
    const a = d.data();
    const u = await auth.getUser(d.id).catch(() => null);
    const factors = factorsOf(u);
    rows.push({ uid: d.id, email: a.email ?? u?.email ?? null, name: `${a.firstName ?? ''} ${a.surname ?? ''}`.trim() || a.email || d.id, kind: 'client', status: String(a.status ?? ''), enrolled: factors.length > 0, factors });
  }
  return rows;
}

/** Whether authenticator-app codes are switched on for this project's sign-in service. */
async function authenticatorAvailable(): Promise<{ ok: boolean; detail: string }> {
  if (inEmulator()) return { ok: true, detail: 'Local test environment' };
  try {
    const c = await auth.projectConfigManager().getProjectConfig();
    const totp = c.multiFactorConfig?.providerConfigs?.find(p => p.totpProviderConfig);
    return totp?.state === 'ENABLED' ? { ok: true, detail: 'Authenticator apps enabled' } : { ok: false, detail: 'Authenticator-app codes are not enabled for this project’s sign-in service yet.' };
  } catch (err) {
    logger.warn('project config read failed', { error: String(err) });
    return { ok: false, detail: 'Could not read the sign-in service settings.' };
  }
}

export const securityOverview = onCall({ ...opts, timeoutSeconds: 120 }, async req => {
  requireSuperAdmin(req);
  const [s, admins, available] = await Promise.all([securitySettings(true), adminRows(), authenticatorAvailable()]);
  return { adminTwoStep: s.adminTwoStep, admins, authenticator: available };
});

/**
 * Turns two-step sign-in for administrators on or off. Turning it on updates every administrator's
 * sign-in claims and ends their sessions, so each signs in again (and sets up an authenticator app if
 * they haven't). Turning it off only updates the claims.
 */
export const saveSecuritySettings = onCall({ ...opts, timeoutSeconds: 300 }, async (req: CallableRequest) => {
  requireSuperAdmin(req);
  const mode = String(req.data?.adminTwoStep ?? '') as TwoStepMode;
  if (mode !== 'off' && mode !== 'required') fail('Choose Off or Required.', 'invalid-argument');
  const reason = typeof req.data?.reason === 'string' ? req.data.reason.trim().slice(0, 500) : '';
  if (reason.length < 3) fail('Please give a reason.', 'invalid-argument');
  const before = securityFrom((await SETTINGS.get()).data());
  if (before.adminTwoStep === mode) return { ok: true, changed: false, signedOut: 0 };
  if (mode === 'required') {
    const a = await authenticatorAvailable();
    if (!a.ok) fail(a.detail);
  }
  await SETTINGS.set({ adminTwoStep: mode, updatedAt: FieldValue.serverTimestamp(), updatedBy: req.auth!.uid }, { merge: true });
  forgetSecuritySettings();
  await securitySettings(true);
  let signedOut = 0;
  for (const a of await adminRows()) {
    if (a.status !== 'active') continue;
    await applyClaims(a.uid, { revoke: mode === 'required' && a.uid !== req.auth!.uid });
    if (mode === 'required' && a.uid !== req.auth!.uid) signedOut++;
  }
  await adminAudit(req, { action: 'security_changed', targetName: 'Two-step sign-in for administrators', before: { adminTwoStep: before.adminTwoStep }, after: { adminTwoStep: mode }, reason, details: { signedOut } });
  return { ok: true, changed: true, signedOut };
});

/** Removes an administrator's authenticator (e.g. a lost phone); they set up a new one at their next sign-in. */
export const resetAdminTwoStep = onCall(opts, async req => {
  requireSuperAdmin(req);
  const uid = String(req.data?.uid ?? '');
  const reason = typeof req.data?.reason === 'string' ? req.data.reason.trim().slice(0, 500) : '';
  if (reason.length < 3) fail('Please give a reason.', 'invalid-argument');
  const row = (await adminRows()).find(r => r.uid === uid);
  if (!row) fail('Administrator not found.', 'not-found');
  if (!row!.enrolled) fail('This administrator has no authenticator set up.');
  await auth.updateUser(uid, { multiFactor: { enrolledFactors: null } });
  await auth.revokeRefreshTokens(uid);
  if (row!.kind === 'client') await db.doc(`adminAccounts/${uid}`).set({ twoStep: { enrolled: false, resetAt: FieldValue.serverTimestamp() } }, { merge: true });
  await adminAudit(req, { action: 'two_step_reset', targetUid: uid, targetName: row!.name, before: { factors: row!.factors.length }, after: { factors: 0 }, reason });
  return { ok: true };
});
