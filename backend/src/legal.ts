// The Independent Contractor Agreement (SafeLearners' lawyer, 14 Dec 2026). Every instructor signs it
// electronically (clause 12: electronic signatures are as effective as originals) before using the
// instructor portal. The signature is recorded by the server only, so nobody can change or back-date it:
//
//   users/{uid}/private/agreement            the current signature (instructor and admins can read)
//   instructorAgreements/{uid}__{version}    one permanent record per instructor and version
//   users/{uid}.agreementVersion             which version they have signed (for quick checks)
import { onCall, type CallableRequest } from 'firebase-functions/v2/https';
import { fullName } from '../../shared/domain';
import { AGREEMENT_VERSION, agreementDateParts, commissionClauseText, validAbn, type AgreementRecord } from '../../shared/legal';
import { resolveFor } from './commission';
import { FieldValue, db, fail, notifyAdmins, requireAuth, userFrom } from './core';

const opts = { region: 'australia-southeast1', cors: true };
const ipOf = (req: CallableRequest) => String(req.rawRequest?.headers?.['x-forwarded-for'] ?? req.rawRequest?.ip ?? '').split(',')[0].trim() || null;
const text = (v: unknown, max: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/** The instructor's current commission, as clause 2(b) shows it (also shown before they sign). */
export async function commissionTextFor(uid: string): Promise<string> {
  const c = await resolveFor(uid);
  return commissionClauseText(c.rate, c.gst, c.gstIncluded);
}

/** What the signing screen shows: the commission to fill in, and any earlier signature. */
export const agreementDetails = onCall(opts, async req => {
  const uid = requireAuth(req);
  const user = userFrom(await db.doc(`users/${uid}`).get());
  if (!user || user.role !== 'instructor') fail('The agreement is for instructors.', 'permission-denied');
  const signed = (await db.doc(`users/${uid}/private/agreement`).get()).data() as AgreementRecord | undefined;
  return { version: AGREEMENT_VERSION, commission: await commissionTextFor(uid), signed: signed ?? null, current: signed?.version === AGREEMENT_VERSION };
});

export const acceptInstructorAgreement = onCall(opts, async req => {
  const uid = requireAuth(req);
  const user = userFrom(await db.doc(`users/${uid}`).get());
  if (!user || user.role !== 'instructor') fail('The agreement is for instructors.', 'permission-denied');
  const d = req.data ?? {};
  if (d.version !== AGREEMENT_VERSION) fail('The agreement has been updated. Please reload the page and read the new version.');
  if (d.agree !== true) fail('Please tick the box to confirm you agree.', 'invalid-argument');
  const contractorName = text(d.contractorName, 120);
  const contractorAddress = text(d.contractorAddress, 200);
  const signatureName = text(d.signatureName, 120);
  const signerTitle = text(d.signerTitle, 80);
  const noAbnDeclaration = d.noAbnDeclaration === true;
  const abn = noAbnDeclaration ? null : String(d.abn ?? '').replace(/\D/g, '');
  if (contractorName.length < 2) fail('Enter your name, or your business’s name if you trade through one.', 'invalid-argument');
  if (contractorAddress.length < 8) fail('Enter your full address (street, suburb, state and postcode).', 'invalid-argument');
  if (!noAbnDeclaration && !validAbn(abn ?? '')) fail('Enter a valid 11-digit ABN, or tick that you will give Safe Learners the ATO declaration for not quoting an ABN.', 'invalid-argument');
  if (signatureName.length < 2) fail('Type your full name to sign.', 'invalid-argument');
  const legal = fullName(user).toLowerCase().replace(/\s+/g, ' ');
  if (!signatureName.toLowerCase().includes(user.firstName.trim().toLowerCase())) fail(`Sign with your own full name (${fullName(user)}).`, 'invalid-argument');

  const now = new Date();
  const { day, month } = agreementDateParts(now);
  const rec: AgreementRecord = {
    version: AGREEMENT_VERSION, signedAt: now.toISOString(), signedMs: now.getTime(),
    contractorName, contractorAddress, abn, noAbnDeclaration, signatureName, signerTitle,
    commission: await commissionTextFor(uid), day, month,
    email: (user.email ?? '').toLowerCase() || null, ip: ipOf(req),
    userAgent: String(req.rawRequest?.headers?.['user-agent'] ?? '').slice(0, 200) || null,
  };
  const permanent = db.doc(`instructorAgreements/${uid}__${AGREEMENT_VERSION}`);
  await db.runTransaction(async tx => {
    const bRef = db.doc(`users/${uid}/private/banking`);
    const [existing, bSnap] = await Promise.all([tx.get(permanent), tx.get(bRef)]);
    if (existing.exists) return; // already signed this version: keep the original signature
    const banking = bSnap.data();
    tx.create(permanent, { ...rec, uid, instructorName: fullName(user), accountName: legal, createdAt: FieldValue.serverTimestamp() });
    tx.set(db.doc(`users/${uid}/private/agreement`), { ...rec, recordedAt: FieldValue.serverTimestamp() });
    tx.update(db.doc(`users/${uid}`), { agreementVersion: AGREEMENT_VERSION, agreementSignedAt: FieldValue.serverTimestamp() });
    // Clause 5: keep the ABN with their billing details for tax invoices (only if they haven't set one).
    if (abn && !banking?.billing?.abn) tx.set(bRef, { billing: { ...(banking?.billing ?? {}), abn, businessName: banking?.billing?.businessName || contractorName } }, { merge: true });
  });
  await notifyAdmins({ type: 'agreement', title: 'Instructor agreement signed', body: `${fullName(user)} signed the Independent Contractor Agreement (${rec.commission}).`, link: `/admin/users/${uid}` });
  const saved = (await permanent.get()).data() as AgreementRecord;
  return { ok: true, signed: saved };
});
