// Domain model and business rules shared by the web app and Cloud Functions.
import {
  DEFAULT_TIMEZONE,
  WEEKDAYS,
  addDaysToKey,
  atLocalTime,
  dayKey,
  startOfDayKey,
  weekdayOfKey,
  type Weekday,
} from './time';

// ---------- Users ----------

export type Role = 'learner' | 'instructor' | 'admin';
export type VerificationStatus = 'not_submitted' | 'pending_review' | 'verified' | 'rejected';
export type Transmission = 'Auto' | 'Manual' | 'Auto & Manual';

export interface TimeRange {
  start: string; // "HH:mm"
  end: string;
}

export type OperatingHours = Partial<Record<Weekday, TimeRange[]>>;

export interface Pricing {
  lesson: number; // per hour, Safe Learners marketplace learners
  testPackage: number;
  privateLesson?: number; // per hour, learners the instructor invited themselves
  privateTestPackage?: number;
}

export interface ServiceArea {
  name: string; // e.g. "Schofields"
  state?: string;
  postcode?: string;
  lat?: number;
  lng?: number;
}

export interface CalendarSettings {
  lessonTypes?: LessonType[];
  bufferMinutes?: number; // travel time kept free between lessons
  minNoticeHours?: number;
  maxAdvanceDays?: number;
  smartScheduling?: boolean; // offer packed lesson blocks instead of every free time
  smartGapMinutes?: number; // block length for smart scheduling: 60 (1 hr) or 120 (2 hr)
  defaultView?: 'day' | 'week' | 'month';
}

export const DEFAULT_PRICING: Pricing = { lesson: 75, testPackage: 225 };

/** Mandatory-document status stored by the eligibility service (see shared/documents.ts). */
export interface ComplianceStatus {
  eligible: boolean;
  enforced?: boolean;
  calculatedAt?: Date;
}

export interface UserProfile {
  id: string;
  role: Role;
  firstName: string;
  surname?: string;
  email?: string;
  mobile?: string;
  dob?: string;
  gender?: string;
  photoUrl?: string;
  timezone?: string;
  /** Instructors: the Independent Contractor Agreement version they have signed (server-set). */
  agreementVersion?: string;
  accountStatus?: 'active' | 'disabled';
  /** Document eligibility (instructors). */
  compliance?: ComplianceStatus;
  /** Marked by an admin: document automation in test mode applies only to these accounts. */
  testAccount?: boolean;
  status?: 'invited' | 'claimed';
  invitedBy?: string;
  inviteEmail?: string;
  createdAt?: Date;

  // Learner
  instructorId?: string;
  walletBalance?: number;
  referralCode?: string;
  referredBy?: string;
  referralCount?: number;
  homeSuburb?: string;
  /** Answers from the learner's latest booking, offered again next time. */
  drivingExperience?: DrivingExperience;
  testBooked?: boolean;

  // Instructor
  bio?: string;
  languages?: string;
  startYear?: string;
  transmission?: Transmission;
  pricing?: Pricing;
  pendingPriceChange?: {
    newPrice: number;
    newTestPackage?: number;
    newPrivateLesson?: number;
    newPrivateTestPackage?: number;
    effectiveAt: Date;
    requestedAt?: Date;
  };
  operatingHours?: OperatingHours;
  servicedSuburbs?: string[];
  serviceAreas?: ServiceArea[];
  calendarSettings?: CalendarSettings;
  documentsPending?: boolean;
  privateInstructorIds?: string[];
  bookedInstructorIds?: string[];
  testLocations?: TestLocation[];
  vehicle?: VehicleDetails;
  verificationStatus?: VerificationStatus;
  verification?: VerificationDetails;
  verificationRejectionReason?: string;
  documentReviews?: Partial<Record<VerificationStepKey, DocumentReview>>;
  ratingAvg?: number;
  ratingCount?: number;
  bankingDetails?: { accountName: string; bsb: string; accountNumber: string; abn?: string };
}

export interface VehicleDetails {
  make?: string;
  model?: string;
  year?: string;
  colour?: string;
  ancap?: string;
  dualControls?: boolean;
  plateNumber?: string;
  photoUrl?: string;
}

export interface DocumentReview {
  status: 'pending' | 'approved' | 'rejected';
  note?: string;
  submittedAt?: Date;
  reviewedAt?: Date;
}

export interface VerificationDocument {
  url?: string;
  backUrl?: string;
  /** Private storage path (uploads since document records; opened through the server). */
  path?: string;
  backPath?: string;
  docId?: string;
  version?: number;
  number?: string;
  expiry?: string;
  /** Optional, entered by an admin (YYYY-MM-DD). */
  issueDate?: string;
  state?: string;
  submittedAt?: Date;
  /** Set when an admin entered or corrected the details by hand. */
  editedByAdminAt?: Date;
}

export interface VerificationDetails {
  driverLicence?: VerificationDocument;
  instructorLicence?: VerificationDocument;
  wwc?: VerificationDocument;
  vehicleRego?: VerificationDocument;
  rejectionReason?: string;
}

export const VERIFICATION_STEPS = [
  { key: 'driverLicence', label: "Driver's licence", hint: 'Front of your current Australian driver licence' },
  { key: 'instructorLicence', label: 'Driving instructor licence', hint: 'Your state-issued driving instructor licence' },
  { key: 'wwc', label: 'Working With Children Check', hint: 'Required to teach learners under 18' },
  { key: 'vehicleRego', label: 'Vehicle registration', hint: 'Certificate of registration for your lesson vehicle' },
] as const;
export type VerificationStepKey = (typeof VERIFICATION_STEPS)[number]['key'];

export function fullName(u: Pick<UserProfile, 'firstName' | 'surname'> | undefined | null): string {
  if (!u) return '';
  return [u.firstName, u.surname].filter(Boolean).join(' ');
}

export function initials(name: string | undefined): string {
  return (name || '?')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map(p => p[0]!.toUpperCase())
    .join('');
}

/** Current prices, including a scheduled change once its start time has passed (before the job persists it). */
export function pricingOf(u: Pick<UserProfile, 'pricing' | 'pendingPriceChange'> | undefined | null, now: Date = new Date()): Pricing {
  const p: Pricing = { ...DEFAULT_PRICING, ...(u?.pricing || {}) };
  const pending = u?.pendingPriceChange;
  if (pending && pending.effectiveAt.getTime() <= now.getTime()) {
    p.lesson = pending.newPrice;
    if (pending.newTestPackage !== undefined) p.testPackage = pending.newTestPackage;
    if (pending.newPrivateLesson !== undefined) p.privateLesson = pending.newPrivateLesson;
    if (pending.newPrivateTestPackage !== undefined) p.privateTestPackage = pending.newPrivateTestPackage;
  }
  return p;
}

/** Learners an instructor invited themselves pay that instructor's private rates. */
export function isPrivateLearner(learner: Pick<UserProfile, 'invitedBy' | 'privateInstructorIds'> | undefined | null, instructorId: string): boolean {
  return !!learner && (learner.invitedBy === instructorId || !!learner.privateInstructorIds?.includes(instructorId));
}

/** The lesson/test prices a particular learner pays this instructor. */
export function pricingFor(
  instructor: Pick<UserProfile, 'id' | 'pricing' | 'pendingPriceChange'> | undefined | null,
  learner?: Pick<UserProfile, 'invitedBy' | 'privateInstructorIds'> | null,
  now: Date = new Date(),
): Pricing {
  const p = pricingOf(instructor, now);
  if (instructor && isPrivateLearner(learner, instructor.id)) {
    return { lesson: p.privateLesson ?? p.lesson, testPackage: p.privateTestPackage ?? p.testPackage };
  }
  return { lesson: p.lesson, testPackage: p.testPackage };
}

// ---------- Lessons ----------

export type LessonType = 'lesson-1h' | 'lesson-1.5h' | 'lesson-2h' | 'lesson-3h' | 'lesson-4h' | 'test-package';

export const LESSON_TYPES: Record<LessonType, { label: string; short: string; minutes: number }> = {
  'lesson-1h': { label: '1 Hour Driving Lesson', short: '1 hr lesson', minutes: 60 },
  'lesson-1.5h': { label: '1.5 Hour Driving Lesson', short: '1.5 hr lesson', minutes: 90 },
  'lesson-2h': { label: '2 Hour Driving Lesson', short: '2 hr lesson', minutes: 120 },
  'lesson-3h': { label: '3 Hour Driving Lesson', short: '3 hr lesson', minutes: 180 },
  'lesson-4h': { label: '4 Hour Driving Lesson', short: '4 hr lesson', minutes: 240 },
  'test-package': { label: 'Driving Test Package', short: 'Test package', minutes: 150 },
};

export const LESSON_TYPE_ORDER: LessonType[] = ['lesson-1h', 'lesson-1.5h', 'lesson-2h', 'lesson-3h', 'lesson-4h', 'test-package'];

/** Every instructor offers these; the rest are optional in calendar settings. */
export const REQUIRED_LESSON_TYPES: LessonType[] = ['lesson-1h', 'lesson-2h'];

export const DEFAULT_CALENDAR_SETTINGS: Required<CalendarSettings> = {
  lessonTypes: ['lesson-1h', 'lesson-1.5h', 'lesson-2h', 'test-package'],
  bufferMinutes: 0,
  minNoticeHours: 2,
  maxAdvanceDays: 60,
  smartScheduling: false,
  smartGapMinutes: 60,
  defaultView: 'week',
};

export function calendarOf(u: Pick<UserProfile, 'calendarSettings'> | undefined | null): Required<CalendarSettings> {
  const c = { ...DEFAULT_CALENDAR_SETTINGS, ...(u?.calendarSettings || {}) };
  const offered = new Set<LessonType>([...REQUIRED_LESSON_TYPES, ...(c.lessonTypes || [])]);
  c.lessonTypes = LESSON_TYPE_ORDER.filter(t => offered.has(t));
  return c;
}

export function lessonPrice(type: LessonType, pricing: Pricing): number {
  if (type === 'test-package') return round2(pricing.testPackage);
  return round2((LESSON_TYPES[type].minutes / 60) * pricing.lesson);
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Platform service fee taken from instructor earnings. */
export const PLATFORM_FEE_RATE = 0.15;

/** Learners can cancel for a refund up to this many hours before a lesson. */
export const FREE_CANCELLATION_HOURS = 24;

/** Price changes requested by instructors take effect at the next local midnight. */
export function priceChangeEffectiveAt(now: Date, timeZone: string = DEFAULT_TIMEZONE): Date {
  return startOfDayKey(addDaysToKey(dayKey(now, timeZone), 1), timeZone);
}

// ---------- Credit packages ----------

/** Standard Safe Learners hourly rate that wallet credit packages are priced against. */
export const CREDIT_HOURLY_RATE = 70;

/** Wallet credit learners can buy. Fixed prices, the same whichever instructor they book. */
export const CREDIT_PACKAGES = [
  { id: 'lesson-1h', hours: 1, price: 70, title: '1 hour lesson', blurb: 'Try a lesson, or top up for your next one' },
  { id: 'lesson-1.5h', hours: 1.5, price: 100, title: '1.5 hour lesson', blurb: 'A longer drive to build confidence' },
  { id: 'lesson-2h', hours: 2, price: 130, title: '2 hour lesson', blurb: 'Great for test routes and longer practice drives' },
  { id: 'package-5h', hours: 5, price: 315, title: '5 hour package', blurb: 'Ideal for overseas licence holders or a skills refresh' },
  { id: 'package-10h', hours: 10, price: 630, title: '10 hour package', blurb: 'Perfect for new learners starting their driving journey from scratch' },
] as const;

export type CreditPackageId = (typeof CREDIT_PACKAGES)[number]['id'];

/** Order summary for a credit package: value at the standard rate, saving, and price paid. */
export function creditPackagePrice(id: CreditPackageId): { hours: number; gross: number; discount: number; total: number } {
  const pkg = CREDIT_PACKAGES.find(p => p.id === id) ?? CREDIT_PACKAGES[0];
  const gross = round2(pkg.hours * CREDIT_HOURLY_RATE);
  return { hours: pkg.hours, gross, discount: round2(gross - pkg.price), total: pkg.price };
}

// ---------- Referrals ----------

export const REFERRAL_REWARD_REFERRER = 20;
export const REFERRAL_REWARD_FRIEND = 10;

// ---------- Bookings ----------

export type BookingStatus =
  | 'proposed' // instructor proposed, waiting for learner
  | 'confirmed'
  | 'late_cancel_requested' // learner asked to cancel inside the free-cancellation window
  | 'cancelled'
  | 'completed'
  | 'declined' // learner declined a proposal
  | 'withdrawn' // instructor withdrew a proposal
  | 'expired'; // learner didn't answer a proposal in time

export type DrivingExperience = 'new' | 'some' | 'international';

/** Questions learners answer when booking, so the instructor can plan the lesson. */
export const DRIVING_EXPERIENCE: Record<DrivingExperience, string> = {
  new: 'New learner',
  some: 'Some experience',
  international: 'International licence holder',
};

// events: instructor-only blocks (personal time / time off); open: extra open hours outside the weekly schedule
export type BookingKind = 'lesson' | 'event' | 'open';

export type PaymentStatus = 'unpaid' | 'part_paid' | 'paid' | 'refunded' | 'charged';

export interface BookingHistoryEntry {
  at: Date;
  action: string;
  by: 'learner' | 'instructor' | 'admin' | 'system';
  byName?: string;
}

export interface Booking {
  id: string;
  ref?: string;
  kind: BookingKind;
  status: BookingStatus;
  instructorId: string;
  instructorName?: string;
  instructorMobile?: string;
  learnerId?: string;
  learnerName?: string;
  lessonType?: LessonType;
  title?: string; // events
  startAt: Date;
  endAt: Date;
  timezone: string;
  transmission?: string;
  pickupLocation?: string;
  dropoffLocation?: string;
  testLocation?: string;
  testLocationAddress?: string;
  notes?: string;
  experience?: DrivingExperience;
  testBooked?: boolean;
  price?: number;
  paymentStatus?: PaymentStatus;
  /** Amount taken from the learner's wallet for this lesson (the rest, if any, is paid before the lesson). */
  walletPaid?: number;
  proposedBy?: 'learner' | 'instructor';
  /** Proposals only: when an unanswered proposal lapses and frees the time. */
  expiresAt?: Date;
  cancelledBy?: 'learner' | 'instructor' | 'admin';
  cancellationReason?: string;
  rescheduledFrom?: string;
  rescheduledTo?: string;
  reviewed?: boolean;
  instructorNotes?: string;
  /** Personal events: whether travel buffer applies around them (default yes). */
  applyBuffer?: boolean;
  /** Extra open hours saved before several suburbs were allowed; read through openHoursAreas. */
  area?: ServiceArea;
  /** Extra open hours: only bookable for pick ups in these suburbs (none = any service area). */
  areas?: ServiceArea[];
  repeatGroupId?: string;
  createdAt?: Date;
  history?: BookingHistoryEntry[];
  legacy?: boolean;
}

export const STATUS_META: Record<BookingStatus, { label: string; tone: 'green' | 'amber' | 'red' | 'blue' | 'slate' }> = {
  proposed: { label: 'Awaiting response', tone: 'amber' },
  confirmed: { label: 'Confirmed', tone: 'green' },
  late_cancel_requested: { label: 'Cancellation requested', tone: 'amber' },
  cancelled: { label: 'Cancelled', tone: 'red' },
  completed: { label: 'Completed', tone: 'blue' },
  declined: { label: 'Declined', tone: 'slate' },
  withdrawn: { label: 'Withdrawn', tone: 'slate' },
  expired: { label: 'Expired', tone: 'slate' },
};

/** Statuses that occupy the instructor's time. */
export const SLOT_HOLDING: BookingStatus[] = ['proposed', 'confirmed', 'late_cancel_requested'];

/** Bookings that are over without going ahead (shown in history, never on the calendar). */
export const CLOSED_STATUSES: BookingStatus[] = ['cancelled', 'declined', 'withdrawn', 'expired'];

/** Learners have this long to accept an instructor's proposal. */
export const PROPOSAL_EXPIRY_HOURS = 24;

/** A proposal lapses after PROPOSAL_EXPIRY_HOURS, or when the lesson would start, whichever is first. */
export function proposalExpiresAt(proposedAt: Date, startAt: Date): Date {
  return new Date(Math.min(proposedAt.getTime() + PROPOSAL_EXPIRY_HOURS * 3_600_000, startAt.getTime()));
}

/** When a proposal lapses (older proposals without a stored expiry count from when they were made). */
export function proposalExpiry(b: Pick<Booking, 'expiresAt' | 'createdAt' | 'startAt'>): Date {
  return b.expiresAt ?? (b.createdAt ? proposalExpiresAt(b.createdAt, b.startAt) : b.startAt);
}

export function isExpiredProposal(b: Pick<Booking, 'status' | 'expiresAt' | 'createdAt' | 'startAt'>, now: Date = new Date()): boolean {
  return b.status === 'proposed' && proposalExpiry(b).getTime() <= now.getTime();
}

export function holdsSlot(b: Pick<Booking, 'status' | 'kind' | 'expiresAt' | 'createdAt' | 'startAt'>, now: Date = new Date()): boolean {
  return b.kind !== 'open' && SLOT_HOLDING.includes(b.status) && !isExpiredProposal(b, now);
}

/** A finished lesson the learner hasn't rated yet. */
export function learnerCanReview(b: Pick<Booking, 'kind' | 'status' | 'reviewed' | 'endAt'>, now: Date = new Date()): boolean {
  return b.kind === 'lesson' && !b.reviewed && (b.status === 'completed' || (b.status === 'confirmed' && b.endAt.getTime() < now.getTime()));
}

/**
 * A pick up or drop off address that could be a real place, not just "12 Y".
 * The booking form also makes learners pick the address from Google's suggestions.
 */
export function isPlausibleAddress(value: string): boolean {
  const v = value.trim();
  return v.length >= 8 && /[a-z]{3,}/i.test(v);
}

export function overlaps(aStart: Date, aEnd: Date, bStart: Date, bEnd: Date): boolean {
  return aStart < bEnd && aEnd > bStart;
}

export function hoursUntil(date: Date, now: Date = new Date()): number {
  return (date.getTime() - now.getTime()) / 3_600_000;
}

/** A learner can rebook a cancelled lesson, or move a confirmed one outside the free-cancellation window. */
export function learnerCanReschedule(b: Booking, now: Date = new Date()): boolean {
  if (b.kind !== 'lesson' || b.rescheduledTo) return false;
  if (b.status === 'cancelled') return true;
  return b.status === 'confirmed' && hoursUntil(b.startAt, now) >= FREE_CANCELLATION_HOURS;
}

export function displayRef(b: Pick<Booking, 'ref' | 'id'>): string {
  return b.ref ? `#${b.ref}` : `#${b.id.slice(0, 6).toUpperCase()}`;
}

/** Booking reference: lesson day + month, then that day's sequence, e.g. 0909-01. */
export function formatBookingRef(startAt: Date, sequence: number, timeZone: string = DEFAULT_TIMEZONE): string {
  const key = dayKey(startAt, timeZone); // YYYY-MM-DD
  return `${key.slice(8, 10)}${key.slice(5, 7)}-${String(sequence).padStart(2, '0')}`;
}

// ---------- Service areas & search ----------

const STATES = ['NSW', 'ACT', 'VIC', 'QLD', 'SA', 'WA', 'TAS', 'NT'];

/** Parses "Kellyville NSW 2155", "Kellyville 2155", "Kellyville" or "2769" into a service area. */
export function parseAreaString(value: string): ServiceArea {
  const parts = value.trim().replace(/,/g, ' ').split(/\s+/);
  let postcode: string | undefined;
  let state: string | undefined;
  if (/^\d{4}$/.test(parts[parts.length - 1] ?? '')) postcode = parts.pop();
  if (STATES.includes((parts[parts.length - 1] ?? '').toUpperCase())) state = parts.pop()!.toUpperCase();
  return { name: parts.join(' ') || postcode || value.trim(), state, postcode };
}

/** Service areas with location data, falling back to the old plain suburb names. */
export function serviceAreasOf(u: Pick<UserProfile, 'serviceAreas' | 'servicedSuburbs'> | undefined | null): ServiceArea[] {
  if (u?.serviceAreas?.length) return u.serviceAreas;
  return (u?.servicedSuburbs ?? []).map(parseAreaString);
}

export function areaLabel(a: ServiceArea): string {
  if (/^\d{4}$/.test(a.name)) return a.name;
  return [a.name, a.state, a.postcode].filter(Boolean).join(' ');
}

export function distanceKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371;
  const rad = (d: number) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** How close a searched place must be to one of an instructor's suburbs to count as covered. */
export const NEARBY_KM = 3;

/**
 * Does an instructor cover a searched suburb or postcode?
 * Matches on postcode, on suburb name (any suburb sharing a searched postcode), or (when the search was located) on distance.
 */
export function coversArea(
  u: Pick<UserProfile, 'serviceAreas' | 'servicedSuburbs'>,
  query: string,
  located?: { lat: number; lng: number; postcode?: string; name?: string; localities?: string[] } | null,
): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const areas = serviceAreasOf(u);
  const isPostcode = /^\d{4}$/.test(q);
  const postcode = isPostcode ? q : located?.postcode;
  const names = (isPostcode
    ? [located?.name, ...(located?.localities ?? [])]
    : [q.replace(/\s+(nsw|act|vic|qld|sa|wa|tas|nt)\b.*$/i, '').replace(/\s+\d{4}$/, '')]
  ).filter((n): n is string => !!n).map(n => n.toLowerCase());
  return areas.some(a => {
    const an = a.name.toLowerCase();
    if (postcode && (a.postcode === postcode || an === postcode)) return true;
    if (names.some(name => an === name || an.includes(name) || (name.length > 3 && name.includes(an)))) return true;
    if (located && a.lat !== undefined && a.lng !== undefined && distanceKm(located, { lat: a.lat, lng: a.lng }) <= NEARBY_KM) return true;
    return false;
  });
}

// ---------- Pick up / drop off locations ----------

/** A pick up or drop off address, with coordinates when it was picked from Google suggestions. */
export interface PlaceInput {
  address: string;
  lat?: number;
  lng?: number;
}

/** The suburb, state and postcode at the end of an address like "12 Yelta St, The Ponds NSW 2769". */
export function addressArea(address: string): ServiceArea {
  const parts = address.replace(/,?\s*Australia\s*$/i, '').split(',').map(s => s.trim()).filter(Boolean);
  return parseAreaString(parts.at(-1) ?? address);
}

/**
 * Is a place inside one of these suburbs? Same postcode, same suburb name, or (with coordinates)
 * within NEARBY_KM of a located suburb. Street names never count, only the suburb part of the address.
 */
export function placeInAreas(place: PlaceInput, areas: ServiceArea[]): boolean {
  const at = addressArea(place.address);
  const name = at.name.toLowerCase();
  return areas.some(a => {
    const an = a.name.toLowerCase();
    if (at.postcode && (a.postcode === at.postcode || an === at.postcode)) return true;
    if (name && !/^\d{4}$/.test(name) && an === name) return true;
    return place.lat !== undefined && place.lng !== undefined && a.lat !== undefined && a.lng !== undefined
      && distanceKm({ lat: place.lat, lng: place.lng }, { lat: a.lat, lng: a.lng }) <= NEARBY_KM;
  });
}

/** How much of a lesson was paid from the wallet. Bookings from before `walletPaid` only recorded 'paid' (the full price). */
export function walletPaidOf(b: Pick<Booking, 'walletPaid' | 'paymentStatus' | 'price'>): number {
  if (typeof b.walletPaid === 'number') return b.walletPaid;
  return b.paymentStatus === 'paid' ? b.price ?? 0 : 0;
}

/** Wallet credit can still be returned for this lesson (paid in full or in part, not yet refunded or kept as a fee). */
export function refundableFromWallet(b: Pick<Booking, 'walletPaid' | 'paymentStatus' | 'price'>): number {
  return b.paymentStatus === 'paid' || b.paymentStatus === 'part_paid' ? walletPaidOf(b) : 0;
}

/** Suburbs extra open hours are limited to; empty means any of the instructor's suburbs. Older entries hold one `area`. */
export function openHoursAreas(b: Pick<Booking, 'area' | 'areas'>): ServiceArea[] {
  if (b.areas?.length) return b.areas;
  return b.area ? [b.area] : [];
}

/** "Schofields, Tallawong or The Ponds" for who can book extra hours. */
export function areasOrList(areas: ServiceArea[]): string {
  const names = areas.map(a => a.name);
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} or ${names.at(-1)}` : names.join('');
}

/** "Blacktown, Marayong, Quakers Hill and 4 more" for messages. */
export function areasSummary(areas: ServiceArea[], max = 4): string {
  const names = [...new Set(areas.map(a => a.name))];
  if (names.length <= max) return names.join(', ');
  return `${names.slice(0, max).join(', ')} and ${names.length - max} more`;
}

// ---------- Availability ----------

export interface Slot {
  start: Date;
  end: Date;
}

export interface BusyInterval {
  start: Date;
  end: Date;
  /** Travel buffer around this block; defaults to the instructor's setting (0 for events without a buffer). */
  bufferMinutes?: number;
}

export interface TestLocation {
  name: string;
  address?: string;
  lat?: number;
  lng?: number;
}

interface Span {
  start: number; // ms
  end: number;
}

function mergeSpans(spans: Span[]): Span[] {
  const sorted = spans.filter(x => x.end > x.start).sort((a, b) => a.start - b.start);
  const out: Span[] = [];
  for (const sp of sorted) {
    const last = out[out.length - 1];
    if (last && sp.start <= last.end) last.end = Math.max(last.end, sp.end);
    else out.push({ ...sp });
  }
  return out;
}

function subtractSpans(from: Span[], remove: Span[]): Span[] {
  let result = from;
  for (const r of mergeSpans(remove)) {
    const next: Span[] = [];
    for (const f of result) {
      if (r.end <= f.start || r.start >= f.end) next.push(f);
      else {
        if (r.start > f.start) next.push({ start: f.start, end: r.start });
        if (r.end < f.end) next.push({ start: r.end, end: f.end });
      }
    }
    result = next;
  }
  return result;
}

/**
 * Open start times for one local day.
 * Free time = weekly hours (plus any extra open hours) minus busy time, where each busy block is
 * padded by the travel buffer.
 *
 * Smart scheduling off: starts every `stepMinutes` through each free gap, plus the start that
 * finishes exactly at the end of the gap.
 *
 * Smart scheduling on (`smartBlockMinutes` = 60 or 120): lessons are packed into blocks, the way the
 * client's reference calendar shows them. Starts begin at the start of each free gap (the start of
 * the working day, or straight after an existing lesson plus its travel buffer) and repeat every
 * block length plus travel buffer, e.g. 9:00, 10:45, 12:30 for 1 hr blocks with a 45 min buffer.
 * The start that finishes flush with the end of the gap is offered too, so the last space before
 * the next lesson can still be filled.
 */
export function openSlotsForDay(opts: {
  day: string; // YYYY-MM-DD in the instructor's zone
  durationMinutes: number;
  hours: OperatingHours;
  busy: BusyInterval[];
  extraOpen?: BusyInterval[];
  timeZone?: string;
  stepMinutes?: number;
  bufferMinutes?: number;
  minNoticeMinutes?: number;
  smartBlockMinutes?: number; // 0 = off
  latest?: Date;
  now?: Date;
}): Slot[] {
  const {
    day,
    durationMinutes,
    hours,
    busy,
    extraOpen = [],
    timeZone = DEFAULT_TIMEZONE,
    stepMinutes = 30,
    bufferMinutes = 0,
    minNoticeMinutes = 120,
    smartBlockMinutes = 0,
    latest,
    now = new Date(),
  } = opts;
  const MIN = 60_000;
  const dayStart = startOfDayKey(day, timeZone).getTime();
  const dayEnd = startOfDayKey(addDaysToKey(day, 1), timeZone).getTime();

  const open = mergeSpans([
    ...(hours[weekdayOfKey(day)] || []).map(r => ({
      start: atLocalTime(day, r.start, timeZone).getTime(),
      end: atLocalTime(day, r.end, timeZone).getTime(),
    })),
    ...extraOpen.map(x => ({ start: Math.max(x.start.getTime(), dayStart), end: Math.min(x.end.getTime(), dayEnd) })),
  ]);
  const padded = busy.map(b => ({
    start: b.start.getTime() - (b.bufferMinutes ?? bufferMinutes) * MIN,
    end: b.end.getTime() + (b.bufferMinutes ?? bufferMinutes) * MIN,
  }));
  const free = subtractSpans(open, padded);
  // Where free time stops because a lesson or event starts (not because working hours end).
  const busyStarts = new Set(padded.map(p => p.start));

  const duration = durationMinutes * MIN;
  const earliest = now.getTime() + minNoticeMinutes * MIN;
  const smart = smartBlockMinutes > 0;
  // Smart scheduling steps by a whole block plus the travel buffer the next lesson needs.
  const step = (smart ? smartBlockMinutes + bufferMinutes : stepMinutes) * MIN;
  const starts = new Set<number>();
  for (const f of free) {
    const candidates: number[] = [];
    for (let t = f.start; t + duration <= f.end; t += step) candidates.push(t);
    // Finishing flush with the next lesson fills the space before it; at the end of the day it would leave a gap instead.
    if (f.end - duration >= f.start && (!smart || busyStarts.has(f.end))) candidates.push(f.end - duration);
    for (const t of candidates) {
      if (t < earliest || (latest && t > latest.getTime())) continue;
      starts.add(t);
    }
  }
  return [...starts].sort((a, b) => a - b).map(t => ({ start: new Date(t), end: new Date(t + duration) }));
}

export function openSlotsForRange(opts: {
  fromDay: string;
  days: number;
  durationMinutes: number;
  hours: OperatingHours;
  busy: BusyInterval[];
  extraOpen?: BusyInterval[];
  timeZone?: string;
  bufferMinutes?: number;
  minNoticeMinutes?: number;
  smartBlockMinutes?: number;
  latest?: Date;
  now?: Date;
}): Record<string, Slot[]> {
  const out: Record<string, Slot[]> = {};
  for (let i = 0; i < opts.days; i++) {
    const day = addDaysToKey(opts.fromDay, i);
    const slots = openSlotsForDay({ ...opts, day });
    if (slots.length) out[day] = slots;
  }
  return out;
}

export function hasAnyHours(hours: OperatingHours | undefined): boolean {
  return !!hours && WEEKDAYS.some(d => (hours[d] || []).length > 0);
}

// ---------- Legacy data (bookings written by the old single-page site) ----------

const LEGACY_STATUS: Record<string, BookingStatus> = {
  CONFIRMED: 'confirmed',
  PROPOSED: 'proposed',
  PENDING: 'proposed',
  pending: 'proposed',
  LATE_CANCEL_PENDING: 'late_cancel_requested',
  CANCELLED: 'cancelled',
  CANCELLED_CHARGED: 'cancelled',
  RESCHEDULED: 'cancelled',
  COMPLETED: 'completed',
  DECLINED: 'declined',
  declined: 'declined',
  confirmed: 'confirmed',
  WITHDRAWN: 'withdrawn',
};

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** Parses "Wed, 9 Sep 2026" or "2026-09-09" into a day key. */
export function parseLegacyDate(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const iso = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (iso) return value;
  const m = value.match(/(\d{1,2})\s+([A-Za-z]{3})[a-z]*\s+(\d{4})/);
  if (!m) return null;
  const month = MONTHS.indexOf(m[2].toLowerCase()) + 1;
  if (!month) return null;
  return `${m[3]}-${String(month).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
}

/** Parses "10:00 am", "1:30 PM" or "14:30" into "HH:mm". */
export function parseLegacyTime(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const m = value.trim().match(/^(\d{1,2}):(\d{2})\s*(am|pm)?$/i);
  if (!m) return null;
  let h = Number(m[1]);
  const ap = m[3]?.toLowerCase();
  if (ap === 'pm' && h < 12) h += 12;
  if (ap === 'am' && h === 12) h = 0;
  return `${String(h).padStart(2, '0')}:${m[2]}`;
}

export function legacyLessonType(value: unknown): LessonType {
  const v = String(value || '').toLowerCase();
  if (v.includes('test')) return 'test-package';
  if (v.includes('1.5')) return 'lesson-1.5h';
  if (v.includes('4')) return 'lesson-4h';
  if (v.includes('3')) return 'lesson-3h';
  if (v.includes('2')) return 'lesson-2h';
  return 'lesson-1h';
}

export function mapLegacyStatus(status: unknown): BookingStatus {
  if (typeof status === 'string' && status in STATUS_META) return status as BookingStatus;
  return LEGACY_STATUS[String(status)] ?? 'confirmed';
}

/**
 * Normalises a raw booking document (new or legacy shape). `toDate` converts the store's timestamp type.
 * Returns null for documents that can't be placed on a calendar.
 */
export function normaliseBooking(id: string, raw: Record<string, any>, toDate: (v: any) => Date | undefined): Booking | null {
  const timezone: string = raw.timezone || DEFAULT_TIMEZONE;
  let startAt = toDate(raw.startAt);
  let endAt = toDate(raw.endAt);
  let legacy = false;

  if (!startAt) {
    const day = parseLegacyDate(raw.date);
    const time = parseLegacyTime(raw.startTime ?? raw.time);
    if (!day || !time) return null;
    legacy = true;
    startAt = atLocalTime(day, time, timezone);
    const endTime = parseLegacyTime(raw.endTime);
    endAt = endTime ? atLocalTime(day, endTime, timezone) : undefined;
    if (!endAt || endAt <= startAt) {
      const minutes = raw.duration ? Number(raw.duration) * 60 : LESSON_TYPES[legacyLessonType(raw.lessonType)].minutes;
      endAt = new Date(startAt.getTime() + minutes * 60_000);
    }
  }
  if (!endAt) endAt = new Date(startAt.getTime() + 60 * 60_000);

  const kind: BookingKind = raw.kind ?? (raw.type === 'personal' ? 'event' : 'lesson');
  return {
    id,
    ref: raw.ref ?? raw.bookingRef,
    kind,
    status: mapLegacyStatus(raw.status),
    instructorId: raw.instructorId,
    instructorName: raw.instructorName,
    instructorMobile: raw.instructorMobile,
    learnerId: raw.learnerId,
    learnerName: raw.learnerName,
    lessonType: kind === 'lesson' ? (raw.lessonType in LESSON_TYPES ? raw.lessonType : legacyLessonType(raw.lessonType)) : undefined,
    title: raw.title ?? (kind === 'event' ? raw.learnerName : undefined),
    startAt,
    endAt,
    timezone,
    transmission: raw.transmission,
    pickupLocation: raw.pickupLocation ?? raw.location,
    dropoffLocation: raw.dropoffLocation,
    testLocation: raw.testLocation,
    testLocationAddress: raw.testLocationAddress,
    area: raw.area && typeof raw.area.name === 'string' ? raw.area : undefined,
    areas: Array.isArray(raw.areas) ? raw.areas.filter((a: any) => a && typeof a.name === 'string') : undefined,
    notes: raw.notes,
    experience: raw.experience in DRIVING_EXPERIENCE ? raw.experience : undefined,
    testBooked: typeof raw.testBooked === 'boolean' ? raw.testBooked : undefined,
    price: typeof raw.price === 'number' ? raw.price : undefined,
    paymentStatus: raw.paymentStatus ?? (raw.status === 'CANCELLED_CHARGED' ? 'charged' : undefined),
    walletPaid: typeof raw.walletPaid === 'number' ? raw.walletPaid : undefined,
    proposedBy: raw.proposedBy,
    expiresAt: toDate(raw.expiresAt),
    cancelledBy: raw.cancelledBy,
    cancellationReason: raw.cancellationReason,
    rescheduledFrom: raw.rescheduledFrom,
    rescheduledTo: raw.rescheduledTo,
    reviewed: raw.reviewed,
    instructorNotes: raw.instructorNotes,
    applyBuffer: raw.applyBuffer,
    repeatGroupId: raw.repeatGroupId,
    createdAt: toDate(raw.createdAt),
    history: Array.isArray(raw.history)
      ? raw.history.map((h: any) => ({ ...h, at: toDate(h.at) ?? new Date(0) }))
      : undefined,
    legacy,
  };
}

/**
 * Normalises a document expiry date to "YYYY-MM-DD", or null if it can't be read.
 * Accepts ISO dates, Australian DD/MM/YYYY, "03 JUL 2029", and two-digit years (a date
 * input typed as "08/04/29" arrives as year 0029, which would otherwise look long expired).
 */
export function normaliseExpiry(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  const v = value.trim();
  let y: number, m: number, d: number;
  let match: RegExpMatchArray | null;
  if ((match = v.match(/^(\d{1,6})-(\d{1,2})-(\d{1,2})$/))) {
    [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  } else if ((match = v.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/))) {
    [d, m, y] = [Number(match[1]), Number(match[2]), Number(match[3])]; // Australian order
  } else if ((match = v.match(/^(\d{1,2})\s+([A-Za-z]{3})[a-z]*\.?\s+(\d{2}|\d{4})$/))) {
    d = Number(match[1]);
    m = MONTHS.indexOf(match[2].toLowerCase()) + 1;
    y = Number(match[3]);
  } else {
    return null;
  }
  if (y < 100) y += 2000;
  if (y < 1900 || y > 2200 || m < 1 || m > 12 || d < 1 || d > 31) return null;
  const check = new Date(Date.UTC(y, m - 1, d));
  if (check.getUTCMonth() !== m - 1) return null; // e.g. 31/02
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** True when an expiry date is before today (in the given zone). Unreadable dates are not "expired". */
export function isExpired(value: unknown, timeZone: string = DEFAULT_TIMEZONE, now: Date = new Date()): boolean {
  const iso = normaliseExpiry(value);
  return !!iso && iso < dayKey(now, timeZone);
}

/**
 * Verification documents uploaded on the previous website, from the old flat fields
 * (now kept in users/{uid}/private/profile.legacy).
 */
export function legacyVerificationDocs(r: Record<string, any> | undefined | null): Partial<Record<VerificationStepKey, VerificationDocument>> {
  const out: Partial<Record<VerificationStepKey, VerificationDocument>> = {};
  if (!r) return out;
  if (r.driverLicenseUrl) out.driverLicence = { url: r.driverLicenseUrl, number: r.licenseNumber, expiry: r.licenseExpiry };
  if (r.instructorLicenseUrl) out.instructorLicence = { url: r.instructorLicenseUrl, number: r.instructorLicenseNumber, expiry: r.instructorLicenseExpiry };
  if (r.wwcCheckUrl) out.wwc = { url: r.wwcCheckUrl, number: r.wwcNumber, expiry: r.wwcExpiry };
  if (r.vehicleRegoUrl) out.vehicleRego = { url: r.vehicleRegoUrl, number: r.plateNumber, expiry: r.regoExpiry };
  return out;
}

/** Vehicle details from new or legacy (flat) user fields. */
export function vehicleOf(raw: Record<string, any>): VehicleDetails {
  return {
    make: raw.vehicle?.make ?? raw.vehicleMake,
    model: raw.vehicle?.model ?? raw.vehicleModel,
    year: raw.vehicle?.year,
    colour: raw.vehicle?.colour,
    ancap: raw.vehicle?.ancap ?? raw.ancap,
    dualControls: raw.vehicle?.dualControls ?? (raw.dualControls === undefined ? undefined : raw.dualControls === 'Yes' || raw.dualControls === true),
    plateNumber: raw.vehicle?.plateNumber ?? raw.plateNumber,
    photoUrl: raw.vehicle?.photoUrl ?? raw.vehiclePhotoUrl,
  };
}

export function normaliseUser(id: string, raw: Record<string, any>, toDate: (v: any) => Date | undefined): UserProfile {
  const pending = raw.pendingPriceChange;
  return {
    ...raw,
    id,
    role: raw.role === 'admin' || raw.role === 'instructor' ? raw.role : 'learner',
    firstName: raw.firstName || (raw.email ? String(raw.email).split('@')[0] : 'User'),
    photoUrl: raw.photoUrl ?? raw.instructorPhotoUrl,
    vehicle: vehicleOf(raw),
    verificationStatus: raw.verificationStatus ?? (raw.role === 'instructor' ? 'not_submitted' : undefined),
    pendingPriceChange: pending
      ? {
        newPrice: Number(pending.newPrice),
        newTestPackage: pending.newTestPackage === undefined ? undefined : Number(pending.newTestPackage),
        newPrivateLesson: pending.newPrivateLesson === undefined ? undefined : Number(pending.newPrivateLesson),
        newPrivateTestPackage: pending.newPrivateTestPackage === undefined ? undefined : Number(pending.newPrivateTestPackage),
        effectiveAt: toDate(pending.effectiveAt) ?? new Date(), requestedAt: toDate(pending.requestedAt) }
      : undefined,
    createdAt: toDate(raw.createdAt),
    documentReviews: raw.documentReviews
      ? Object.fromEntries(Object.entries(raw.documentReviews as Record<string, Record<string, unknown>>).map(([k, r]) => [
        k, { ...r, submittedAt: toDate(r.submittedAt), reviewedAt: toDate(r.reviewedAt) },
      ]))
      : undefined,
  } as UserProfile;
}

/** Firestore range-query helper: the local day key for "today" in a zone. */
export function todayKey(timeZone: string = DEFAULT_TIMEZONE, now: Date = new Date()): string {
  return dayKey(now, timeZone);
}
