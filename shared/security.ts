// Two-step sign-in for administrators (SafeLearners approved it on 14 Dec 2026). Shared by the web app
// and Cloud Functions.
//
// When required, every administrator (client admins and Cybria Super Admins) must sign in with their
// password and a 6-digit code from an authenticator app. Learners and instructors are not affected.
// The setting is stored in integrations/security and changed only by Cybria Super Admin.

export type TwoStepMode = 'off' | 'required';

export interface SecuritySettings {
  adminTwoStep: TwoStepMode;
}

export const DEFAULT_SECURITY: SecuritySettings = { adminTwoStep: 'off' };

export function securityFrom(raw: Record<string, unknown> | null | undefined): SecuritySettings {
  return { adminTwoStep: raw?.adminTwoStep === 'required' ? 'required' : 'off' };
}

/** Sign-in token fields used for the check (custom claim `mfa`, and Firebase's own second-factor record). */
export interface TwoStepToken {
  mfa?: unknown;
  firebase?: { sign_in_second_factor?: unknown };
}

/** True unless the account must use two-step sign-in and this sign-in did not. */
export function twoStepSatisfied(token: TwoStepToken | null | undefined): boolean {
  if (!token || token.mfa !== true) return true;
  return typeof token.firebase?.sign_in_second_factor === 'string' && token.firebase.sign_in_second_factor.length > 0;
}

export const TWO_STEP_MESSAGE = 'Two-step sign-in is required for administrators. Sign out, then sign in again with the 6-digit code from your authenticator app.';
/** Name of the app shown in authenticator apps. */
export const AUTHENTICATOR_ISSUER = 'Safe Learners';
