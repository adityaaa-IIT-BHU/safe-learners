// Instructor commission: which rate applies, and how a lesson price splits into commission and
// instructor earnings. Shared by the web app and Cloud Functions so both agree.
//
// Priority: 1. the instructor's custom rate, 2. the introductory rate (if the instructor holds an
// introductory place and the offer is on), 3. the default platform rate.
//
// Transaction-date rule: a lesson's commission is fixed when the booking is confirmed, using the rates
// in force on that day (Sydney time). It never changes afterwards, even if rates change before the
// lesson takes place. A rescheduled lesson keeps the rate of the booking it replaces.

/** Rates are percentages with up to two decimals (e.g. 15 or 12.5). */
export type Pct = number;

/** One version of the global commission structure; the latest one in force applies. */
export interface CommissionVersion {
  id: string;
  defaultRate: Pct;
  introEnabled: boolean;
  introRate: Pct;
  /** How many instructors can hold an introductory place. */
  introPlaces: number;
  /** YYYY-MM-DD (Sydney) from which this version applies to newly confirmed lessons. */
  effectiveFrom: string;
  /** GST (10%) applies to the commission and is taken from the instructor's share. */
  gstOnCommission?: boolean;
  /**
   * With GST: the rate already includes GST (10% incl. GST: the instructor keeps 90%), instead of GST
   * being added on top (10% + GST: the instructor keeps 89%). SafeLearners chose "including" on 14 Dec 2026.
   */
  gstIncluded?: boolean;
  createdMs?: number;
  byName?: string;
  reason?: string;
}

/** A custom rate for one instructor from a date; rate null means "back to the standard rate". */
export interface CustomRateEntry {
  id: string;
  rate: Pct | null;
  effectiveFrom: string;
  createdMs?: number;
  byName?: string;
  reason?: string;
}

export type IntroStatus = 'allocated' | 'excluded';
export interface IntroState {
  status: IntroStatus;
  place?: number;
  /** Onboarding date used for the allocation (YYYY-MM-DD). */
  basisDate?: string;
  reason?: string;
}

export type CommissionCategory = 'custom' | 'introductory' | 'default';
export const CATEGORY_LABEL: Record<CommissionCategory, string> = { custom: 'Custom', introductory: 'Introductory', default: 'Default' };

export interface ResolvedCommission {
  rate: Pct;
  /** GST applies to the commission (from the version in force). */
  gst: boolean;
  /** With gst: the rate includes GST rather than GST being added on top. */
  gstIncluded?: boolean;
  category: CommissionCategory;
  versionId: string;
  customId?: string;
}

/**
 * Before any admin sets a structure: 10% including GST, as SafeLearners asked on 14 December 2026
 * (3 December: 10% plus GST; before that the app showed 15%). Admins can change it from Commission Management.
 */
export const INITIAL_VERSION: CommissionVersion = {
  id: 'initial', defaultRate: 10, introEnabled: false, introRate: 10, introPlaces: 10, effectiveFrom: '2000-01-01', gstOnCommission: true, gstIncluded: true,
};

/** How GST applies to a version: added on top, included in the rate, or none. */
export type GstMode = 'added' | 'included' | 'none';
export const gstModeOf = (v: { gstOnCommission?: boolean; gstIncluded?: boolean } | { gst?: boolean; gstIncluded?: boolean }): GstMode => {
  const on = 'gstOnCommission' in v ? v.gstOnCommission === true : (v as { gst?: boolean }).gst === true;
  return on ? (v.gstIncluded === true ? 'included' : 'added') : 'none';
};
export const GST_MODE_LABEL: Record<GstMode, string> = {
  included: 'Including GST (the rate already contains GST)',
  added: 'Plus GST (GST is added on top of the rate)',
  none: 'No GST',
};
/** GST charged on the commission when gstOnCommission is set (percent). */
export const GST_RATE = 10;

const byDate = <T extends { effectiveFrom: string; createdMs?: number }>(a: T, b: T) =>
  a.effectiveFrom.localeCompare(b.effectiveFrom) || (a.createdMs ?? 0) - (b.createdMs ?? 0);

/** The latest entry in force on `day` (later-created wins on the same date). */
export function inForce<T extends { effectiveFrom: string; createdMs?: number }>(list: T[] | undefined, day: string): T | undefined {
  return [...(list ?? [])].filter(x => x.effectiveFrom <= day).sort(byDate).at(-1);
}

/** The next entry after `day`, if one is scheduled. */
export function nextScheduled<T extends { effectiveFrom: string; createdMs?: number }>(list: T[] | undefined, day: string): T | undefined {
  return [...(list ?? [])].filter(x => x.effectiveFrom > day).sort(byDate)[0];
}

export function activeVersion(versions: CommissionVersion[] | undefined, day: string): CommissionVersion {
  return inForce(versions, day) ?? INITIAL_VERSION;
}

export function resolveCommission(
  input: { versions?: CommissionVersion[]; custom?: CustomRateEntry[]; intro?: IntroState | null },
  day: string,
): ResolvedCommission {
  const v = activeVersion(input.versions, day);
  const c = inForce(input.custom, day);
  const gst = v.gstOnCommission === true;
  const gstIncluded = gst && v.gstIncluded === true;
  if (c && c.rate !== null) return { rate: c.rate, gst, gstIncluded, category: 'custom', versionId: v.id, customId: c.id };
  // Instructors who hold a place keep it; the switch stops new places being given.
  if (input.intro?.status === 'allocated') return { rate: v.introRate, gst, gstIncluded, category: 'introductory', versionId: v.id };
  return { rate: v.defaultRate, gst, gstIncluded, category: 'default', versionId: v.id };
}

/** The first date on or after `day` where the resolved rate or category changes, if any is scheduled. */
export function upcomingChange(
  input: { versions?: CommissionVersion[]; custom?: CustomRateEntry[]; intro?: IntroState | null },
  day: string,
): (ResolvedCommission & { effectiveFrom: string }) | null {
  const now = resolveCommission(input, day);
  const dates = [...new Set([...(input.versions ?? []), ...(input.custom ?? [])].map(x => x.effectiveFrom).filter(d => d > day))].sort();
  for (const d of dates) {
    const r = resolveCommission(input, d);
    if (r.rate !== now.rate || r.category !== now.category || r.gst !== now.gst || !!r.gstIncluded !== !!now.gstIncluded) return { ...r, effectiveFrom: d };
  }
  return null;
}

const money = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

/**
 * Splits a lesson price into the platform's commission (excluding GST), GST on that commission (when
 * charged) and the instructor's earnings. Cents exact: commission + commissionGst + earnings always
 * equals the price. Plus GST: $75 at 10% → $7.50 + $0.75 GST, instructor $66.75. Including GST: $75 at
 * 10% → $7.50 in total, of which GST is $0.68 (one eleventh) and the fee $6.82; instructor $67.50.
 */
export function splitCommission(price: number, rate: Pct, gst = false, included = false): { commission: number; commissionGst: number; earnings: number } {
  const p = money(price);
  if (gst && included) {
    const total = money((p * rate) / 100);
    const commissionGst = money((total * GST_RATE) / (100 + GST_RATE));
    return { commission: money(total - commissionGst), commissionGst, earnings: money(p - total) };
  }
  const commission = money((p * rate) / 100);
  const commissionGst = gst ? money((commission * GST_RATE) / 100) : 0;
  return { commission, commissionGst, earnings: money(p - commission - commissionGst) };
}

/** "10%", "10% + GST" or "10% incl. GST". */
export const rateLabel = (rate: Pct, gst?: boolean, included?: boolean) => `${pct(rate)}${gst ? (included ? ' incl. GST' : ' + GST') : ''}`;

/** A valid percentage: 0 to 100 (below 100), at most two decimals. */
export function validRate(v: unknown): v is Pct {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 && v < 100 && Math.abs(v * 100 - Math.round(v * 100)) < 1e-6;
}

export const pct = (r: Pct) => `${Number.isInteger(r) ? r : r.toFixed(2).replace(/0$/, '')}%`;

/** Commission ledger entry statuses (one entry per confirmed lesson). */
export type LedgerStatus = 'booked' | 'completed' | 'void' | 'late_fee';
export const LEDGER_LABEL: Record<LedgerStatus, string> = {
  booked: 'Booked', completed: 'Completed', void: 'Cancelled (no commission)', late_fee: 'Late-cancellation fee',
};
/** Statuses whose commission counts towards totals. */
export const COUNTED: LedgerStatus[] = ['booked', 'completed', 'late_fee'];
