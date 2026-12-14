// Two-step sign-in rule shared by the server checks and the app.
import { assert, describe, test } from 'vitest';
import { securityFrom, twoStepSatisfied } from '@shared/security';

describe('two-step sign-in for administrators', () => {
  test('accounts without the requirement are never blocked', () => {
    assert.equal(twoStepSatisfied(null), true);
    assert.equal(twoStepSatisfied({}), true);
    assert.equal(twoStepSatisfied({ mfa: false, firebase: {} }), true);
  });
  test('a required account needs a sign-in that used a second step', () => {
    assert.equal(twoStepSatisfied({ mfa: true }), false);
    assert.equal(twoStepSatisfied({ mfa: true, firebase: {} }), false);
    assert.equal(twoStepSatisfied({ mfa: true, firebase: { sign_in_second_factor: '' } }), false);
    assert.equal(twoStepSatisfied({ mfa: true, firebase: { sign_in_second_factor: 'totp' } }), true);
    assert.equal(twoStepSatisfied({ mfa: 'true', firebase: {} }), true, 'only the server-set boolean claim counts');
  });
  test('settings default to off; anything unknown is off', () => {
    assert.equal(securityFrom(null).adminTwoStep, 'off');
    assert.equal(securityFrom({ adminTwoStep: 'required' }).adminTwoStep, 'required');
    assert.equal(securityFrom({ adminTwoStep: 'yes' }).adminTwoStep, 'off');
  });
});
