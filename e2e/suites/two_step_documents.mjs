// Client reply of 14 Dec 2026: two-step sign-in for administrators, manual document checks by client
// admins (no OCR purchase), and commission "10% including GST" (checked in client_decisions).
// The local sign-in emulator supports text-message codes only, so the second step here is a phone code;
// the server and database rules accept any second step, and the app itself uses authenticator apps.
import { mkdirSync, writeFileSync } from 'node:fs';
import { AUTH, FS, OWNER, P, PASSWORD, SUPER_EMAIL, call, checker, getDoc, list, post, seed, setDoc, signIn } from '../lib.mjs';

const { check, results } = checker();
const sleep = ms => new Promise(r => setTimeout(r, ms));
const AUTH2 = 'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v2';
const claimsOf = token => JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());
const read = (path, u) => fetch(`${FS}/${path}`, { headers: { Authorization: `Bearer ${u.token}` } }).then(r => r.status);
const range = { from: new Date(Date.now() - 7 * 864e5).toISOString(), to: new Date(Date.now() + 864e5).toISOString() };
const query = async (u, collection, field, value) => (await fetch(`${FS}:runQuery`, { method: 'POST', headers: { Authorization: `Bearer ${u.token}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ structuredQuery: { from: [{ collectionId: collection }], ...(field ? { where: { fieldFilter: { field: { fieldPath: field }, op: 'EQUAL', value: { stringValue: value } } } } : {}), limit: 20 } }) })).status;
const setPassword = uid => fetch(`${AUTH}/projects/${P}/accounts:update`, { method: 'POST', headers: OWNER, body: JSON.stringify({ localId: uid, password: PASSWORD, emailVerified: true }) });
const fresh = async email => { const u = await signIn(email); await call('onboardUser', u.token, {}); return signIn(email); };
const codeFor = async sessionInfo => (await (await fetch(`http://127.0.0.1:9099/emulator/v1/projects/${P}/verificationCodes`)).json()).verificationCodes.find(c => c.sessionInfo === sessionInfo)?.code;

/** Sets up a second step (phone code in the emulator) and returns the new sign-in token. */
async function enrol(token, phone) {
  const s = await post(`${AUTH2}/accounts/mfaEnrollment:start?key=fake`, { idToken: token, phoneEnrollmentInfo: { phoneNumber: phone } });
  const sessionInfo = s.phoneSessionInfo?.sessionInfo;
  const f = await post(`${AUTH2}/accounts/mfaEnrollment:finalize?key=fake`, { idToken: token, displayName: 'Test phone', phoneVerificationInfo: { sessionInfo, code: await codeFor(sessionInfo) } });
  return f.idToken ?? null;
}
/** Password sign-in; if a second step is needed, completes it with the code. */
async function signInTwoStep(email) {
  const r = await post(`${AUTH}/accounts:signInWithPassword?key=fake`, { email, password: PASSWORD, returnSecureToken: true });
  if (!r.mfaPendingCredential) return { token: r.idToken, asked: false };
  const factor = r.mfaInfo[0];
  const s = await post(`${AUTH2}/accounts/mfaSignIn:start?key=fake`, { mfaPendingCredential: r.mfaPendingCredential, mfaEnrollmentId: factor.mfaEnrollmentId, phoneSignInInfo: { phoneNumber: factor.phoneInfo } });
  const sessionInfo = s.phoneResponseInfo?.sessionInfo;
  const f = await post(`${AUTH2}/accounts/mfaSignIn:finalize?key=fake`, { mfaPendingCredential: r.mfaPendingCredential, phoneVerificationInfo: { sessionInfo, code: await codeFor(sessionInfo) } });
  return { token: f.idToken, asked: true };
}

const { bik, learner } = await seed();
const sup = await fresh(SUPER_EMAIL);
await call('ensureAdminRoles', sup.token, {});

// ---------- 1. Document Verification for client admins (manual checks) ----------
const roles = await list('adminRoles');
const cma = roles.find(r => r.id === 'client_main_admin');
check('Documents', 'Client Main Admin role includes Document Verification (view, edit, approve, reject)', cma?.perms?.documents === 'vear', JSON.stringify(cma?.perms));
check('Documents', 'OCR settings stay Cybria only (no role has them)', roles.every(r => !r.perms?.ocr));

// An older saved role (before 14 Dec) gains it once; admins using that role unchanged get it too.
let r = await call('createClientAdmin', sup.token, { email: 'ops.admin@test.local', firstName: 'Olivia', surname: 'Ops', roleId: 'client_main_admin' });
const opsUid = r.uid;
r = await call('createClientAdmin', sup.token, { email: 'im.admin@test.local', firstName: 'Ian', surname: 'Manager', roleId: 'instructor_manager' });
const imUid = r.uid;
r = await call('createClientAdmin', sup.token, { email: 'support.admin@test.local', firstName: 'Sam', surname: 'Support', roleId: 'learner_support' });
const supportUid = r.uid;
for (const uid of [opsUid, imUid, supportUid]) await setPassword(uid);
await setDoc('adminRoles/instructor_manager', { name: 'Instructor Manager', perms: { instructors: 'vcearx', scheduling: 've', bookings: 'v', reports: 'v' }, builtIn: true });
await setDoc(`adminAccounts/${imUid}`, { perms: { instructors: 'vcearx', scheduling: 've', bookings: 'v', reports: 'v' } }, ['perms']);
await call('ensureAdminRoles', sup.token, {});
check('Documents', 'Saved Instructor Manager role gains Document Verification once', (await getDoc('adminRoles/instructor_manager')).perms?.documents === 'vear');
check('Documents', 'Admins using that role unchanged get it too', (await getDoc(`adminAccounts/${imUid}`)).perms?.documents === 'vear');

let ops = await fresh('ops.admin@test.local');
let support = await fresh('support.admin@test.local');
// A document waiting for a manual check (automatic checks off).
await setDoc('integrations/documentSettings', { automation: false });
const docId = `${bik.uid}__wwc`;
await setDoc(`instructorDocuments/${docId}`, { instructorId: bik.uid, instructorName: 'Bik Singh', type: 'wwc', latestVersion: 1, latestStatus: 'uploaded', verifiedVersion: null, expiryState: 'valid', uploadedAt: new Date() });
await setDoc(`instructorDocuments/${docId}/versions/v001`, { n: 1, type: 'wwc', instructorId: bik.uid, files: [], entered: { number: 'WWC0012345E', expiry: null }, status: 'uploaded', uploadedAt: new Date(), uploadedMs: Date.now(), processing: { attempts: 0 }, trust: {} });
await setDoc(`documentJobs/${docId}__v001`, { docId, version: 1, instructorId: bik.uid, status: 'queued', attempts: 0, nextAttemptAt: 0, leaseUntil: 0, waitingFor: null, createdMs: Date.now() });
let v1 = null;
for (let i = 0; i < 20 && v1?.status !== 'processing_paused'; i++) { await sleep(1000); v1 = await getDoc(`instructorDocuments/${docId}/versions/v001`); }
check('Documents', 'With automatic checks off, an upload waits for a manual check', v1?.status === 'processing_paused', v1?.status);
const notes = (await list('notifications')).filter(n => n.userId === 'documents');
check('Documents', 'Client admins with document access are told there is a document to check (link to their own panel)', notes.some(n => n.title === 'Document to check' && n.link.startsWith('/admin/verifications?tab=documents')), JSON.stringify(notes.map(n => n.link)));
check('Documents', 'Admin with document access can read the documents and alerts', (await read(`instructorDocuments/${docId}`, ops)) === 200 && (await query(ops, 'notifications', 'userId', 'documents')) === 200);
check('Documents', 'Admin without document access can’t', (await read(`instructorDocuments/${docId}`, support)) === 403 && (await query(support, 'notifications', 'userId', 'documents')) === 403);
r = await call('decideDocument', ops.token, { docId, version: 1, action: 'approve' });
check('Documents', 'Approving without an expiry date is refused (enter it first)', /expiry date/i.test(r.error ?? ''), r.error);
r = await call('correctDocumentFields', ops.token, { docId, version: 1, corrections: { expiryDate: '30/06/2029' } });
check('Documents', 'Client admin enters the expiry date by hand', r.ok === true, r.error);
r = await call('decideDocument', ops.token, { docId, version: 1, action: 'approve' });
const parent = await getDoc(`instructorDocuments/${docId}`);
check('Documents', 'Client admin approves the document; it is verified with that expiry', r.status === 'verified' && parent.verifiedExpiry === '2029-06-30', r.error ?? JSON.stringify(parent));
const audit = await list('documentAudit');
check('Documents', 'The decision is recorded with the admin’s name', audit.some(a => a.action === 'document_approved' && a.actor?.uid === opsUid));
r = await call('decideDocument', support.token, { docId, version: 1, action: 'reject', reason: 'x' });
check('Documents', 'Admin without document access can’t decide', /permission/i.test(r.error ?? ''), r.error);
for (const [fn, data] of [['retryDocumentProcessing', { docId, version: 1 }], ['saveDocumentSettings', { settings: { automation: true } }], ['documentUsage', {}]]) {
  r = await call(fn, ops.token, data);
  check('Documents', `OCR and automation stay Cybria only: ${fn} refused for client admin`, /Cybria Super Admin only/.test(r.error ?? ''), r.error);
}

// ---------- 2. Two-step sign-in for administrators ----------
r = await call('securityOverview', ops.token, {});
check('Two-step', 'Client admins can’t see or change the security settings', /Cybria Super Admin only/.test(r.error ?? ''));
r = await call('securityOverview', sup.token, {});
check('Two-step', 'Off by default; Super Admin sees every administrator and who has set it up', r.adminTwoStep === 'off' && r.admins?.length === 4 && r.admins.some(a => a.kind === 'super') && r.admins.every(a => !a.enrolled), JSON.stringify(r.admins?.map(a => [a.kind, a.enrolled])));
r = await call('saveSecuritySettings', sup.token, { adminTwoStep: 'required', reason: '' });
check('Two-step', 'A reason is required', /reason/i.test(r.error ?? ''));
r = await call('saveSecuritySettings', sup.token, { adminTwoStep: 'required', reason: 'Approved by SafeLearners 14 Dec 2026' });
check('Two-step', 'Super Admin requires it; other administrators are signed out', r.ok === true && r.signedOut === 3, r.error ?? JSON.stringify(r));

// Super Admin: password only → no access until they set up the second step.
let s1 = await fresh(SUPER_EMAIL);
check('Two-step', 'Administrators’ sign-in now says two-step is required', claimsOf(s1.token).mfa === true && claimsOf(s1.token).sa === true);
r = await call('superDashboard', s1.token, { from: new Date(Date.now() - 864e5).toISOString(), to: new Date().toISOString() });
check('Two-step', 'Super Admin without the second step: server refuses', /Two-step sign-in is required/.test(r.error ?? ''), r.error);
check('Two-step', 'Super Admin without the second step: database refuses', (await read('adminAudit', s1)) === 403 || (await query(s1, 'adminAudit')) === 403);
const s2 = await enrol(s1.token, '+61400000001');
check('Two-step', 'Super Admin sets up the second step', !!s2 && claimsOf(s2).firebase?.sign_in_second_factor === 'phone');
r = await call('superDashboard', s2, { from: new Date(Date.now() - 864e5).toISOString(), to: new Date().toISOString() });
check('Two-step', 'With the second step: full access again', !r.error && (await query({ token: s2 }, 'adminAudit')) === 200, r.error);
let si = await signInTwoStep(SUPER_EMAIL);
check('Two-step', 'Next sign-in asks for the code after the password', si.asked === true && claimsOf(si.token).firebase?.sign_in_second_factor === 'phone');
const supT = si.token;

// Client admin.
ops = await fresh('ops.admin@test.local');
r = await call('adminDashboard', ops.token, range);
check('Two-step', 'Client admin without the second step: server refuses', /Two-step sign-in is required/.test(r.error ?? ''), r.error);
check('Two-step', 'Client admin without the second step: database refuses', (await read(`instructorDocuments/${docId}`, ops)) === 403);
check('Two-step', 'They can still read their own admin account (to be guided through set-up)', (await read(`adminAccounts/${opsUid}`, ops)) === 200);
const o2 = await enrol(ops.token, '+61400000002');
r = await call('adminDashboard', o2, range);
check('Two-step', 'Client admin with the second step: access restored', !r.error && (await read(`instructorDocuments/${docId}`, { token: o2 })) === 200, r.error);
await call('onboardUser', o2, {});
check('Two-step', 'Their admin account records that two-step is set up', (await getDoc(`adminAccounts/${opsUid}`)).twoStep?.enrolled === true);
await call('recordAdminLogin', o2, {});
check('Two-step', 'Login history records the second step', (await list('adminLogins')).some(l => l.uid === opsUid && l.secondFactor === 'phone'));

// Learners and instructors are not affected.
const l2 = await fresh('learner@test.local');
check('Two-step', 'Learners: no two-step requirement, normal access', claimsOf(l2.token).mfa !== true && (await read(`users/${learner.uid}`, l2)) === 200);
const b2 = await fresh('bik@test.local');
r = await call('getAvailability', b2.token, { instructorId: bik.uid, lessonType: 'lesson-1h', from: new Date().toISOString(), days: 2 });
check('Two-step', 'Instructors: no two-step requirement', claimsOf(b2.token).mfa !== true && (await read(`users/${bik.uid}`, b2)) === 200);

// Lost phone: Super Admin resets it.
r = await call('securityOverview', supT, {});
check('Two-step', 'Status shows who has set it up', r.admins.find(a => a.uid === opsUid)?.enrolled === true && r.admins.find(a => a.kind === 'super')?.enrolled === true && r.admins.find(a => a.uid === supportUid)?.enrolled === false);
r = await call('resetAdminTwoStep', ops.token, { uid: opsUid, reason: 'self' });
check('Two-step', 'Only Cybria can reset an authenticator', !!r.error);
r = await call('resetAdminTwoStep', supT, { uid: opsUid, reason: 'Lost phone (confirmed by phone call)' });
check('Two-step', 'Super Admin resets a client admin’s authenticator', r.ok === true, r.error);
si = await signInTwoStep('ops.admin@test.local');
check('Two-step', 'After a reset: password sign-in, no code asked, but no admin access until set up again', si.asked === false && /Two-step sign-in is required/.test((await call('adminDashboard', si.token, range)).error ?? ''));
const auditTrail = await list('adminAudit');
check('Two-step', 'Changes are in the admin audit trail', auditTrail.some(a => a.action === 'security_changed') && auditTrail.some(a => a.action === 'two_step_reset' && a.targetUid === opsUid));

// Turning it off.
r = await call('saveSecuritySettings', supT, { adminTwoStep: 'off', reason: 'Test: back to password only' });
check('Two-step', 'Super Admin can turn it off again', r.ok === true, r.error);
await sleep(6000); // the server re-reads the setting every few seconds
ops = await fresh('ops.admin@test.local');
r = await call('adminDashboard', ops.token, range);
check('Two-step', 'When off: client admins sign in with password only', claimsOf(ops.token).mfa !== true && !r.error, r.error);

const passed = results.filter(x => x.ok).length;
console.log(`\n${passed}/${results.length} passed`);
mkdirSync(new URL('../results/', import.meta.url), { recursive: true });
writeFileSync(new URL('../results/two_step_documents.json', import.meta.url), JSON.stringify({ at: new Date().toISOString(), passed, total: results.length, results }, null, 2));
process.exit(0);
