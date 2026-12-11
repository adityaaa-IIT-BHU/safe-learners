// Calendar subscription feed (iCalendar, RFC 5545): a private link each learner or instructor adds
// once to Google Calendar, Apple Calendar or Outlook. Their lessons then appear and stay up to date
// (new bookings, moves and cancellations) whenever the calendar app refreshes the link.
import type { Booking } from './domain';
import { LESSON_TYPES } from './domain';

export type FeedRole = 'learner' | 'instructor';

/** Escapes text values (backslash, comma, semicolon, new lines). */
export function icsText(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/([,;])/g, '\\$1').replace(/\r?\n/g, '\\n');
}

/** UTC date-time, e.g. 20261211T093000Z. */
export function icsDate(d: Date): string {
  return d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

/** Lines longer than 75 octets are folded (continuation lines start with a space). */
export function fold(line: string): string {
  const bytes = new TextEncoder().encode(line);
  if (bytes.length <= 75) return line;
  const out: string[] = [];
  let cur = '';
  let len = 0;
  for (const ch of line) {
    const n = new TextEncoder().encode(ch).length;
    if (len + n > (out.length ? 74 : 75)) { out.push(cur); cur = ''; len = 0; }
    cur += ch;
    len += n;
  }
  out.push(cur);
  return out.join('\r\n ');
}

const lessonLabel = (b: Pick<Booking, 'lessonType'>) => (b.lessonType ? LESSON_TYPES[b.lessonType]?.label : null) ?? 'Driving lesson';

/** Which bookings belong in someone's calendar (cancelled ones stay briefly so apps remove them). */
export function feedable(b: Booking, role: FeedRole): boolean {
  if (b.kind === 'open') return false;
  if (b.kind === 'event') return role === 'instructor' && b.status !== 'cancelled';
  return ['confirmed', 'proposed', 'late_cancel_requested', 'completed', 'cancelled'].includes(b.status);
}

/** The whole calendar for one person. */
export function buildFeed(bookings: Booking[], role: FeedRole, opts: { appUrl: string; calendarName: string; now?: Date }): string {
  const now = opts.now ?? new Date();
  const lines: string[] = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Safe Learners//Lessons//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    `X-WR-CALNAME:${icsText(opts.calendarName)}`, 'X-WR-TIMEZONE:Australia/Sydney', 'REFRESH-INTERVAL;VALUE=DURATION:PT1H', 'X-PUBLISHED-TTL:PT1H',
  ];
  for (const b of bookings) {
    if (!feedable(b, role)) continue;
    const isEvent = b.kind === 'event';
    const other = role === 'instructor' ? b.learnerName : b.instructorName;
    const status = b.status === 'cancelled' ? 'CANCELLED' : b.status === 'proposed' || b.status === 'late_cancel_requested' ? 'TENTATIVE' : 'CONFIRMED';
    const prefix = b.status === 'cancelled' ? 'Cancelled: ' : b.status === 'proposed' ? 'Proposed: ' : b.status === 'late_cancel_requested' ? 'Cancellation requested: ' : '';
    const summary = isEvent ? `${b.title || 'Personal time'}` : `${prefix}${lessonLabel(b)}${other ? ` with ${other}` : ''}`;
    const link = isEvent ? `${opts.appUrl}/instructor/calendar` : `${opts.appUrl}/${role}/bookings/${b.id}`;
    const desc = isEvent ? 'Safe Learners calendar block' : [
      b.ref ? `Booking ${b.ref}` : '',
      b.pickupLocation ? `Pick up: ${b.pickupLocation}` : '',
      b.dropoffLocation && b.dropoffLocation !== b.pickupLocation ? `Drop off: ${b.dropoffLocation}` : '',
      b.testLocation ? `Test centre: ${[b.testLocation, b.testLocationAddress].filter(Boolean).join(', ')}` : '',
      b.status === 'cancelled' && b.cancellationReason ? `Cancelled: ${b.cancellationReason}` : '',
      `Open in Safe Learners: ${link}`,
    ].filter(Boolean).join('\n');
    const stamp = b.createdAt ?? now;
    const ev = [
      'BEGIN:VEVENT',
      `UID:${b.id}@safelearners.com.au`,
      `DTSTAMP:${icsDate(now)}`,
      `CREATED:${icsDate(stamp)}`,
      `LAST-MODIFIED:${icsDate(now)}`,
      `DTSTART:${icsDate(b.startAt)}`,
      `DTEND:${icsDate(b.endAt)}`,
      `SUMMARY:${icsText(summary)}`,
      `STATUS:${status}`,
      `TRANSP:${b.status === 'cancelled' ? 'TRANSPARENT' : 'OPAQUE'}`,
      b.pickupLocation ? `LOCATION:${icsText(b.pickupLocation)}` : '',
      `DESCRIPTION:${icsText(desc)}`,
      `URL:${link}`,
    ];
    // Reminders before upcoming lessons (shown by calendar apps that honour subscription alarms).
    if (!isEvent && b.status !== 'cancelled' && b.startAt > now) {
      ev.push('BEGIN:VALARM', 'ACTION:DISPLAY', 'TRIGGER:-PT1H', `DESCRIPTION:${icsText(summary)} in 1 hour`, 'END:VALARM');
    }
    ev.push('END:VEVENT');
    lines.push(...ev.filter(Boolean));
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}
