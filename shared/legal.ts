// SafeLearners' legal documents as supplied by their lawyer (14 December 2026): the Refund Policy and the
// Independent Contractor Agreement that every instructor signs. The wording is kept exactly as supplied;
// only the blanks are filled in (contractor, date, commission). Changing any wording means a new
// version: bump the version so instructors are asked to sign again.
import { pct } from './commission';

export const COMPANY = {
  legalName: 'AM & BN Group Pty Ltd',
  acn: '679 772 840',
  abn: '74 679 772 840',
  tradingName: 'Safe Learners Driver Education',
  /** As written in the agreement. */
  agreementName: 'AM & BN Group Pty Ltd A.C.N. 679 772 840 trading as Safe Learners Driver Education',
  /** For tax invoices and footers. */
  display: 'AM & BN Group Pty Ltd trading as Safe Learners Driver Education',
};

// ---------- Refund policy ----------

export const REFUND_POLICY_VERSION = '14 December 2026';

/** The reasons the policy says may qualify for a refund (what learners pick from), plus "other". */
export const REFUND_REASONS = [
  { code: 'no_instructor_area', label: 'No driving instructors are available in my area' },
  { code: 'no_instructor_4_weeks', label: 'No instructors are available for bookings within the next 4 weeks' },
  { code: 'duplicate_payment', label: 'A duplicate payment was made' },
  { code: 'exchange_credits', label: 'I want to exchange my booking credits (e.g. test package ↔ lesson hours)' },
  { code: 'completed_10_hours', label: 'I have completed over 10 hours of lessons and no longer need my remaining credits' },
  { code: 'instructor_no_show', label: 'My instructor did not arrive for the scheduled lesson' },
  { code: 'instructor_cancelled', label: 'My instructor cancelled my booking' },
  { code: 'other', label: 'Something else' },
] as const;
export type RefundReasonCode = typeof REFUND_REASONS[number]['code'];
export const refundReasonLabel = (code: string | null | undefined) => REFUND_REASONS.find(r => r.code === code)?.label ?? null;
export const isRefundReason = (v: unknown): v is RefundReasonCode => REFUND_REASONS.some(r => r.code === v);

/** Policy text: a list of blocks so the page and any PDF use the same words. */
export interface LegalBlock { kind: 'h' | 'p' | 'li' | 'li2'; text: string }

export const REFUND_POLICY: LegalBlock[] = [
  { kind: 'p', text: 'Safe Learners™ is the trademark of AM & BN Group Pty Ltd trading as Safe Learners Driver Education.' },
  { kind: 'p', text: 'We aim for all bookings made through the Safe Learners platform to proceed smoothly, but we understand that unexpected issues may arise. If a booking does not meet your expectations and you wish to request a refund, please contact our Support Team. We strive to offer fair refunds for learners. To check if you\'re eligible, see the guidelines below. Any decision to grant a refund is at Safe Learners’ sole discretion, but a refund will generally be agreed if you meet the eligibility criteria below.' },
  { kind: 'h', text: 'When Can You Request a Refund?' },
  { kind: 'p', text: 'You may qualify for a refund in situations such as:' },
  { kind: 'li', text: 'No driving instructors are available in your area.' },
  { kind: 'li', text: 'No instructors are available for bookings within the next 4 weeks.' },
  { kind: 'li', text: 'A duplicate payment has been made.' },
  { kind: 'li', text: 'You wish to exchange your booking credits, such as:' },
  { kind: 'li2', text: 'Converting a test package credit into lesson hours.' },
  { kind: 'li2', text: 'Swapping driving lesson credits for a driving test package.' },
  { kind: 'li', text: 'You have completed over 10 hours of lessons and no longer need your remaining credits.' },
  { kind: 'li', text: 'Your instructor did not arrive for the scheduled lesson.' },
  { kind: 'li', text: 'Your instructor cancelled your booking.' },
  { kind: 'h', text: 'When Are Refunds Not Available?' },
  { kind: 'p', text: 'You won’t be eligible for a refund in the following cases, among others:' },
  { kind: 'li', text: 'Your credit balance is zero or the credits have expired.' },
  { kind: 'li', text: 'Change of mind, such as:' },
  { kind: 'li2', text: 'Finding a cheaper service.' },
  { kind: 'li2', text: 'Completing your logbook hours and no longer needing lessons.' },
  { kind: 'li2', text: 'Deciding not to use the service anymore.' },
  { kind: 'li2', text: 'Moving to a new location since the original purchase.' },
  { kind: 'li', text: 'Your preferred instructor is unavailable, but other instructors are.' },
  { kind: 'li', text: 'Dissatisfaction with the instructor’s quality (though you can rate them via your learner account or switch instructors online at any time).' },
  { kind: 'li', text: 'Errors made by you, including:' },
  { kind: 'li2', text: 'Not having the correct license.' },
  { kind: 'li2', text: 'Booking the wrong service.' },
  { kind: 'li2', text: 'Providing incorrect pick-up address or contact details.' },
  { kind: 'li2', text: 'Not meeting licensing requirements for your driving test.' },
  { kind: 'li2', text: 'Failing to book your test with the test centre.' },
  { kind: 'li', text: 'External factors such as issues with the local licensing authority.' },
  { kind: 'li', text: 'You cancelled late and were charged by your instructor.' },
  { kind: 'li', text: 'You have an ongoing payment dispute.' },
  { kind: 'h', text: 'How to Address Your Request' },
  { kind: 'p', text: 'To request a refund or file a complaint, please contact Safe Learners™. Providing detailed information will assist us in handling your request more quickly. If your refund is approved, it will be returned to your original payment method within 5-10 business days, depending on your bank\'s processing time.' },
];

// ---------- Independent Contractor Agreement ----------

/** Bump when the wording changes: every instructor is then asked to sign the new version. */
export const AGREEMENT_VERSION = '2026-12-14';
export const AGREEMENT_TITLE = 'Independent Contractor Agreement';
/** Clause 2(d): commission changes need 4 weeks' written notice. */
export const COMMISSION_NOTICE_DAYS = 28;

/** The commission as written into clause 2(b), e.g. "10% (including GST)". */
export function commissionClauseText(rate: number, gst: boolean, included?: boolean): string {
  return `${pct(rate)}${gst ? (included ? ' (including GST)' : ' (plus GST)') : ''}`;
}

export interface AgreementFill {
  /** e.g. "14th day of December 2026"; blank lines when not signed yet. */
  day?: string;
  month?: string;
  contractorName?: string;
  contractorAddress?: string;
  commission?: string;
}

const blank = (v: string | undefined, width = 12) => (v && v.trim()) || '_'.repeat(width);

/** "14th" / "December 2026" for the opening line. */
export function agreementDateParts(d: Date, timeZone = 'Australia/Sydney'): { day: string; month: string } {
  const day = Number(new Intl.DateTimeFormat('en-AU', { day: 'numeric', timeZone }).format(d));
  const sfx = day % 10 === 1 && day !== 11 ? 'st' : day % 10 === 2 && day !== 12 ? 'nd' : day % 10 === 3 && day !== 13 ? 'rd' : 'th';
  return { day: `${day}${sfx}`, month: new Intl.DateTimeFormat('en-AU', { month: 'long', year: 'numeric', timeZone }).format(d) };
}

export function agreementBlocks(f: AgreementFill = {}): LegalBlock[] {
  return [
    { kind: 'p', text: `THIS AGREEMENT (the “Agreement”) is executed on ${blank(f.day, 5)} day of ${blank(f.month, 15)}.` },
    { kind: 'p', text: `BETWEEN: ${COMPANY.agreementName} (the “Company”).` },
    { kind: 'p', text: `AND: ${blank(f.contractorName, 35)} (the “Independent Contractor”) of ${blank(f.contractorAddress, 35)}` },
    { kind: 'h', text: 'RECITALS' },
    { kind: 'li', text: 'A. The Company operates an online platform connecting learner drivers and driving instructors.' },
    { kind: 'li', text: 'B. The Independent Contractor is a licensed driving instructor.' },
    { kind: 'li', text: 'C. The Independent Contractor desires to utilise the Company’s online platform to connect with and be engaged by learner drivers to provide driving instructor services. Tthe Independent Contractor will perform as an independent contractor for the Company, on the terms and conditions set forth below.' },
    { kind: 'h', text: '1. STATUS OF INDEPENDENT CONTRACTOR' },
    { kind: 'li', text: '(a) The parties acknowledge that in utilising the Company’s online platform and performing driving instructor services to the learner drivers booking through the Company’s online platform, the Independent Contractor, and any person employed or engaged by the Independent Contract to perform the services, acts as an independent contractor and not as an employee, partner or agent of the Company;' },
    { kind: 'li', text: '(b) The Independent Contractor and any person it employs or engages shall have no authority to act for or to bind the Company in any manner whatsoever other than as expressly contemplated by this Agreement.' },
    { kind: 'li', text: '(c) As a consequence of the independent contractor relationship, the Independent Contractor agrees and represents, and the Company agrees, that the Independent Contractor:' },
    { kind: 'li2', text: 'i. has the right to control and direct the means and methods of performing the services by itself and its agents or employees, subject to the general approval and direction of the Company;' },
    { kind: 'li2', text: 'ii. Maintains a place of business at a place other than the premises of the Company;' },
    { kind: 'li2', text: 'iii. Will provide and use its own vehicle in providing the services, and will provide and utilise its own any other equipment required in providing the services;' },
    { kind: 'li2', text: 'iv. Is not entitled to payment of salary, holiday pay, sick pay, severance pay, long service leave or any other entitlement which an employee has in respect of his or her employer;' },
    { kind: 'li2', text: 'v. Is solely responsible for all wages and ordinary and necessary expenses of its employees and agents, including payments in relation to any taxes such as, but not limited to, income tax, PAYGWT, pay-roll tax, sales tax or any other payments imposed on an employer in respect of employees under the law of Australia and New South Wales;' },
    { kind: 'li2', text: 'vi. Is solely responsible for providing superannuation, sickness benefits and Worker’s Compensation in respect of its employees;' },
    { kind: 'li2', text: 'vii. Is solely responsible for ensuring compliance with all relevant laws of Australia and New South Wales with respect to its provision of the services, and will be fully liable for negligent or willful injurious acts or omissions of itself and its agents or employees causing harm to persons or property.' },
    { kind: 'li2', text: 'viii. Agrees to indemnify the Company against any claims brought by Workcover for breaches of Occupational Health & Safety legislation or regulations, arising as a result of conduct of the Independent Contractor, its employees, agents or any person engaged by the Independent Contractor to perform the services.' },
    { kind: 'li', text: '(d) The Independent Contractor agrees not to represent itself as the Company’s agent or an agent of any client of the Company for any purpose to any party unless specifically authorized to do so, in advance and in writing, and then only for the limited purpose(s) stated in such authorization' },
    { kind: 'h', text: '2. SCOPE OF WORK, FEES AND PAYMENT' },
    { kind: 'li', text: '(a) The learner drivers that book the Independent Contractor for driving instructor services via the Company’s online platform, will pay the fees for the booking to the Company via the online platform.' },
    { kind: 'li', text: `(b) The Independent Contractor will pay the Company a commission fee of ${blank(f.commission, 6)} for any booking fees paid by a learner driver, which fee the Company will retain from the learner driver’s payment, and will remit the balance to the Independent Contractor upon receipt of a valid tax invoice in accordance with clause 2(c)` },
    { kind: 'li', text: '(c) Invoices will be issued via the Company’s platform. The platform will show the instructor their past and future bookings and show the fees earned after commission. The Company will also provide the Contractor monthly or quarterly statements and also an annual statement.' },
    { kind: 'li', text: '(d) The Company may vary the commission fee set out in clause 2(b), on 4 weeks’ written notice to the Independent Contractor.' },
    { kind: 'h', text: '3. TERMINATION' },
    { kind: 'li', text: '(a) The Company may terminate this agreement, and refuse the Independent Contractor access to the online platform, at any time on 3 weeks’ notice, or with immediate effect by written notice, if the Independent Contractor:' },
    { kind: 'li2', text: 'i. Is guilty of serious misconduct' },
    { kind: 'li2', text: 'ii. is in breach of any provision set out in this agreement and fails to take reasonable steps to remedy the breach within a reasonable time as determined by the Company ;' },
    { kind: 'li2', text: 'iii. is in breach of any applicable Company regulation or policy; or' },
    { kind: 'li2', text: 'iv. displays insufficient skill, professionalism and expertise to provide the services to the standard required by the Company.' },
    { kind: 'h', text: '4. INDEPENDENT CONTRACTOR’S OBLIGATIONS' },
    { kind: 'p', text: 'The Independent Contractor agrees to:' },
    { kind: 'li', text: '(a) Before being permitted to utilise the Company’s online platform, provide the Company with copies of its driver’s licence, current address, phone number, email address, instructor’s licence, vehicle registration certificates and all insurances required under clause 6.' },
    { kind: 'li', text: '(b) Provide the Company with any renewed driver’s or instructor’s licence, or insurance policies and vehicle registrations, from time to time, within 24 hours of obtaining same.' },
    { kind: 'li', text: '(c) Notify the Company within 24 hours of its driver’s licence ,instructor’s licence, vehicle registration or required insurance policy expiring, being suspended, cancelled or revoked.' },
    { kind: 'li', text: '(d) Not further sub-contract or appoint any other person to perform of any services required by the Company under this Agreement, without the express prior written consent of the Company, which consent the Company may withhold at its discretion.' },
    { kind: 'li', text: '(e) perform the services with all due care, skill, expertise and the level of professional knowledge that would reasonably be expected in the circumstances;' },
    { kind: 'li', text: '(f) comply with the reasonable instructions and directions as may be given by the Company from time to time; and' },
    { kind: 'li', text: '(g) The Independent Contractor will provide the Services as an Independent Contractor and not as an employee of the Company.' },
    { kind: 'li', text: '(h) The Independent Contractor agrees to comply with all Company statutes, regulations and policies, as well as any State and Federal legislation which apply to the Independent Contractor in relation to the services.' },
    { kind: 'h', text: '5. TAXATION' },
    { kind: 'li', text: '(a) The Independent Contractor must provide the Company with:' },
    { kind: 'li2', text: 'i. a valid Australian Business Number (“ABN”); or' },
    { kind: 'li2', text: 'ii. a completed Australian Tax Office (“ATO”) declaration form relating to reasons for not quoting an ABN.' },
    { kind: 'li', text: '(b) The Independent Contractor warrants that the information provided to the Company relating to taxation is correct. In the event that the information provided by the Independent Contractor is incorrect, the Independent Contractor indemnifies the Company from any loss, liability or expense incurred from this incorrect information.' },
    { kind: 'h', text: '6. INSURANCE' },
    { kind: 'li', text: '(a) The Independent Contractor indemnifies the Company against all claims, demands, charges or expenses made against or incurred by the Company as a result of any breach by the Independent Contractor, its employees, agents or contractors, of this Agreement, or any negligent or willful act or omission by the Independent Contractor, its employees, agents or contractors, or that arise as a result (direct or indirect) of the Independent Contractor’s performance of the services, except to the extent to which such claims, demands, charges or expenses are caused by or contributed to by the Company.' },
    { kind: 'li', text: '(b) The Independent Contractor agrees to take out and maintain Public Liability Insurance to the amount of $20,000,000.00 dollars, comprehensive insurance and CTP insurance on any vehicle it uses in providing the services, and must provide written proof of maintenance of such insurance to the Company on request.' },
    { kind: 'li', text: '(c) The Independent Contractor agrees to take out and maintain Worker’s Compensation Insurance in the amounts prescribed by statute, and must provide written proof of maintenance of such insurance to the Company on request.' },
    { kind: 'h', text: '7. INDEMNIFICATION' },
    { kind: 'li', text: '(a) The Independent Contractor shall defend, indemnify, hold harmless and insure the Company from any and all damages expenses or liability, resulting from or arising out of any negligence or misconduct on the Independent Contractor’s part, or from any breach or default of this Agreement which is caused or occasioned by the acts of the Independent Contractor, or which arise as a result of the Independent Contractor’s performance of the services. The Independent Contractor shall insure that its employees and affiliates take all actions necessary to comply with the terms and conditions set forth in this Agreement' },
    { kind: 'li', text: '(b) The Independent Contractor indemnifies the Company and holds the Company harmless against any claims brought by Workcover for breaches of Occupational Health & Safety legislation, rules and regulations, arising as a result of conduct of the Independent Contractor, its employees, agents or any person engaged by the Independent Contractor to perform the services.' },
    { kind: 'h', text: '8. CONFIDENTIALITY AND PRIVACY' },
    { kind: 'li', text: '(a) The Independent Contractor covenants to keep confidential and ensure its employees, agents and contractors keep confidential:' },
    { kind: 'li2', text: 'i. all confidential information expressed by the Company (“Confidential Information”)' },
    { kind: 'li2', text: 'ii. all information provided by the Company to the Contractor for the purposes of this Agreement;' },
    { kind: 'li2', text: 'iii. all information created as a result of this Agreement; and agrees not to disclose such information without the prior written approval of the Company' },
    { kind: 'li', text: '(b) The Independent Contractor agrees to comply with the Privacy Acts, any approved Privacy Codes and with the Company’s Privacy Policy and Guidelines as amended from time to time in respect of any personal or health information held by the Company which the Independent Contractor becomes aware of or has access to in connection with this Agreement and any personal or health information collected, held, managed, used, disclosed or transferred by the Contractor in connection with this Agreement.' },
    { kind: 'li', text: '(c) The expression "personal or health information" used above means personal information as defined in the Privacy and Personal Information Protection Act 1998 or health information as defined in the Health Records and Information Privacy Act 2002.' },
    { kind: 'li', text: '(d) The term “Privacy Acts” used above means the Privacy and Personal Information Protection Act 1998 and the Health Records and Information Privacy Act 2002' },
    { kind: 'h', text: '9. NON-RECRUIT and NON-SOLICITATION' },
    { kind: 'p', text: 'The Independent Contractor shall not during this Agreement and for a period of one year immediately following termination of this Agreement, either directly or indirectly, recruit any of the Company’s employees or other independent contractors, or approach or try to solicit any client of the Company, for the purpose of any outside business.' },
    { kind: 'h', text: '10. GOVERNING LAW' },
    { kind: 'p', text: 'This agreement is governed in accordance with the laws of the New South Wales, Australia. The Parties submit to the exclusive jurisdiction of the courts of the New South Wales and any courts which may hear appeals from those courts.' },
    { kind: 'h', text: '11. NOTICES' },
    { kind: 'p', text: 'Any notice to be given hereunder by any party to the other, may be affected either by email, or by mail, postage pre-paid. Emailed and mailed notices shall be addressed to the parties at the addresses appearing in the introductory paragraphs of this Agreement, but each party may change their address by written notice in accordance with this paragraph. Notices emailed shall be deemed communicated as of the date the email was sent; mailed notices shall be deemed communicated as of five (5) days after mailing. The Independent Contractor agrees to keep the Company current as to their email and mailing addresses, as well as telephone and mobile numbers.' },
    { kind: 'h', text: '12. MISCELLENOUS' },
    { kind: 'li', text: '(a) Entire agreement. This Agreement is an entire document and supersedes any and all other Agreements, either oral or in writing, between the parties hereto.' },
    { kind: 'li', text: '(b) Amendment. This Agreement may only be amended in writing.' },
    { kind: 'li', text: '(c) Assignment. A Party will not assign or transfer all or any of its rights or obligations under this Agreement without the prior written consent of the other Party.' },
    { kind: 'li', text: '(d) Severance. Any illegal or invalid provision of this Agreement will be severable and all other provisions will remain in full force and effect.' },
    { kind: 'li', text: '(e) Waiver. The failure of either party at any time to insist on performance of any provision of this Agreement is not a waiver of its right at any later time to insist on performance of that or any other provision of the Agreement.' },
    { kind: 'li', text: '(f) No merger. This Agreement shall not be terminated by the merger or consolidation of the Company into or with any other entity.' },
    { kind: 'p', text: 'IN WITNESS WHEREOF the undersigned have executed this Agreement as of the day and year first written above. The parties hereto agree that electronic or facsimile signatures shall be as effective as if originals.' },
  ];
}

/** What an instructor's electronic signature records (users/{uid}/private/agreement; server writes only). */
export interface AgreementRecord {
  version: string;
  signedAt: string; // ISO
  signedMs: number;
  contractorName: string;
  contractorAddress: string;
  abn: string | null;
  noAbnDeclaration: boolean;
  signatureName: string;
  signerTitle: string;
  commission: string;
  day: string;
  month: string;
  email: string | null;
  ip: string | null;
  userAgent: string | null;
}

export const validAbn = (abn: string): boolean => {
  const d = abn.replace(/\D/g, '');
  if (d.length !== 11) return false;
  const w = [10, 1, 3, 5, 7, 9, 11, 13, 15, 17, 19];
  const n = d.split('').map(Number);
  n[0] -= 1;
  return n.reduce((s, x, i) => s + x * w[i], 0) % 89 === 0;
};
