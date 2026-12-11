// Calendar subscription feed: content, statuses, privacy between roles, escaping and line folding.
import { assert, describe, test } from 'vitest';
import { buildFeed, fold, icsText } from '@shared/calendarFeed';
import type { Booking } from '@shared/domain';

const now = new Date('2026-12-11T00:00:00Z');
const b = (over: Partial<Booking>): Booking => ({
  id: 'b1', kind: 'lesson', status: 'confirmed', instructorId: 'i1', instructorName: 'Bik Singh', learnerId: 'l1', learnerName: 'Priya Shah',
  lessonType: 'lesson-1h', startAt: new Date('2026-12-15T00:00:00Z'), endAt: new Date('2026-12-15T01:00:00Z'), timezone: 'Australia/Sydney',
  ref: 'SL-1512-001', pickupLocation: '1 Main St, Blacktown NSW 2148', ...over,
} as Booking);
const opts = { appUrl: 'https://app.test', calendarName: 'Safe Learners – Test', now };

describe('calendar feed', () => {
  test('a valid calendar with the lesson, its address and a reminder', () => {
    const ics = buildFeed([b({})], 'learner', opts);
    assert.ok(ics.startsWith('BEGIN:VCALENDAR\r\n') && ics.endsWith('END:VCALENDAR\r\n'));
    assert.match(ics, /UID:b1@safelearners\.com\.au/);
    assert.match(ics, /SUMMARY:1 Hour Driving Lesson with Bik Singh/);
    assert.match(ics, /LOCATION:1 Main St\\, Blacktown NSW 2148/);
    assert.match(ics, /DTSTART:20261215T000000Z/);
    assert.match(ics, /TRIGGER:-PT1H/);
    assert.match(ics, /STATUS:CONFIRMED/);
  });
  test('instructors see the learner’s name; learners see the instructor’s', () => {
    assert.match(buildFeed([b({})], 'instructor', opts), /with Priya Shah/);
  });
  test('cancelled lessons are marked cancelled (so calendar apps remove them) and have no reminder', () => {
    const ics = buildFeed([b({ status: 'cancelled', cancellationReason: 'Instructor unwell' })], 'learner', opts);
    assert.match(ics, /STATUS:CANCELLED/);
    assert.match(ics, /SUMMARY:Cancelled: /);
    assert.notMatch(ics, /VALARM/);
  });
  test('proposals are tentative; personal time only in the instructor’s calendar; extra open hours never', () => {
    assert.match(buildFeed([b({ status: 'proposed' })], 'learner', opts), /STATUS:TENTATIVE/);
    const ev = b({ id: 'e1', kind: 'event', title: 'Dentist', learnerId: undefined });
    assert.match(buildFeed([ev], 'instructor', opts), /SUMMARY:Dentist/);
    assert.notMatch(buildFeed([ev], 'learner', opts), /Dentist/);
    assert.notMatch(buildFeed([b({ id: 'o1', kind: 'open', title: 'Extra hours' })], 'instructor', opts), /BEGIN:VEVENT/);
  });
  test('text is escaped and long lines are folded at 75 octets', () => {
    assert.equal(icsText('a,b;c\\d\ne'), 'a\\,b\\;c\\\\d\\ne');
    const long = `DESCRIPTION:${'x'.repeat(200)}`;
    const folded = fold(long);
    for (const line of folded.split('\r\n')) assert.ok(new TextEncoder().encode(line).length <= 75);
    assert.equal(folded.replace(/\r\n /g, ''), long);
  });
});
