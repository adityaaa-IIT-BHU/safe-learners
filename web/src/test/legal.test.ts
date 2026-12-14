// SafeLearners' Refund Policy and Independent Contractor Agreement (14 Dec 2026).
import { assert, describe, test } from 'vitest';
import { AGREEMENT_VERSION, REFUND_POLICY, REFUND_REASONS, agreementBlocks, agreementDateParts, commissionClauseText, isRefundReason, refundReasonLabel, validAbn } from '@shared/legal';
import { statementPeriods } from '@/pages/instructor/Reports';

describe('refund policy', () => {
  test('every eligible situation in the policy is a reason learners can pick, plus "something else"', () => {
    const eligible = REFUND_POLICY.slice(REFUND_POLICY.findIndex(b => b.text === 'When Can You Request a Refund?'), REFUND_POLICY.findIndex(b => b.text === 'When Are Refunds Not Available?')).filter(b => b.kind === 'li');
    assert.equal(eligible.length, 7);
    assert.equal(REFUND_REASONS.length, 8);
    assert.equal(REFUND_REASONS.at(-1)!.code, 'other');
  });
  test('reason codes', () => {
    assert.isTrue(isRefundReason('instructor_no_show'));
    assert.isFalse(isRefundReason('change_of_mind'));
    assert.equal(refundReasonLabel('duplicate_payment'), 'A duplicate payment was made');
    assert.isNull(refundReasonLabel('nope'));
  });
  test('the policy promises refunds to the original payment method in 5-10 business days', () => {
    assert.match(REFUND_POLICY.at(-1)!.text, /original payment method within 5-10 business days/);
  });
});

describe('independent contractor agreement', () => {
  test('commission wording for clause 2(b)', () => {
    assert.equal(commissionClauseText(10, true, true), '10% (including GST)');
    assert.equal(commissionClauseText(10, true, false), '10% (plus GST)');
    assert.equal(commissionClauseText(12.5, false), '12.5%');
  });
  test('blanks are filled in; unsigned copies keep blank lines', () => {
    const filled = agreementBlocks({ day: '14th', month: 'December 2026', contractorName: 'Bik Singh', contractorAddress: '1 Main St, Blacktown NSW 2148', commission: '10% (including GST)' }).map(b => b.text).join('\n');
    assert.include(filled, 'executed on 14th day of December 2026.');
    assert.include(filled, 'AND: Bik Singh (the “Independent Contractor”) of 1 Main St, Blacktown NSW 2148');
    assert.include(filled, 'commission fee of 10% (including GST) for any booking fees');
    assert.notInclude(filled, 'XXX');
    const blank = agreementBlocks().map(b => b.text).join('\n');
    assert.include(blank, 'commission fee of ______ for any booking fees');
  });
  test('all 12 clauses are present', () => {
    const heads = agreementBlocks().filter(b => b.kind === 'h').map(b => b.text);
    assert.equal(heads.length, 13); // recitals + 12 clauses
    assert.equal(heads.at(-1), '12. MISCELLENOUS');
    assert.match(AGREEMENT_VERSION, /^\d{4}-\d{2}-\d{2}$/);
  });
  test('date wording', () => {
    assert.deepEqual(agreementDateParts(new Date('2026-12-14T02:00:00Z')), { day: '14th', month: 'December 2026' });
    assert.equal(agreementDateParts(new Date('2026-12-01T02:00:00Z')).day, '1st');
    assert.equal(agreementDateParts(new Date('2026-12-22T02:00:00Z')).day, '22nd');
    assert.equal(agreementDateParts(new Date('2026-12-11T02:00:00Z')).day, '11th');
  });
  test('ABN check digits', () => {
    assert.isTrue(validAbn('51 824 753 556'));
    assert.isTrue(validAbn('74679772840'));
    assert.isFalse(validAbn('12 345 678 901'));
    assert.isFalse(validAbn('5182475355'));
  });
});

describe('statements (clause 2(c))', () => {
  test('months, BAS quarters and financial years', () => {
    const m = statementPeriods('Monthly', '2026-12-14');
    assert.deepEqual(m[0], { label: 'December 2026', from: '2026-12-01', to: '2026-12-31' });
    assert.equal(m[2].from, '2026-10-01');
    assert.equal(m.length, 12);
    const q = statementPeriods('Quarterly', '2026-12-14');
    assert.deepEqual([q[0].from, q[0].to], ['2026-10-01', '2026-12-31']);
    assert.deepEqual([q[1].from, q[1].to], ['2026-07-01', '2026-09-30']);
    assert.deepEqual([q[3].from, q[3].to], ['2026-01-01', '2026-03-31']);
    const fy = statementPeriods('Annual', '2026-12-14');
    assert.deepEqual(fy[0], { label: 'Financial year 2026/27', from: '2026-07-01', to: '2027-06-30' });
    assert.equal(statementPeriods('Annual', '2027-03-01')[0].from, '2026-07-01');
    assert.equal(statementPeriods('Monthly', '2026-02-10')[0].to, '2026-02-28');
  });
});
