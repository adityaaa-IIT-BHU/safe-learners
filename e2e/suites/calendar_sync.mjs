// Calendar sync: private subscription links for learners and instructors that serve their lessons
// as a live calendar (new bookings, moves and cancellations included).
import { mkdirSync, writeFileSync } from 'node:fs';
import { FN, SUPER_EMAIL, at, call, checker, dayAhead, seed, setDoc, signIn } from '../lib.mjs';

const { check, results } = checker();
const { bik, learner, other } = await seed();
const feed = async url => { const path = new URL(url).pathname.replace(/^\/cal\//, ''); const r = await fetch(`${FN}/calendarFeed/${path}`); return { status: r.status, type: r.headers.get('content-type') ?? '', text: await r.text() }; };
const base = { kind: 'lesson', instructorId: bik.uid, instructorName: 'Bik Singh', learnerId: learner.uid, learnerName: 'Safe Learner', lessonType: 'lesson-1h', price: 75, timezone: 'Australia/Sydney', createdAt: new Date() };
const put = (id, d, hhmm, extra = {}) => setDoc(`bookings/${id}`, { ...base, ref: id.toUpperCase(), startAt: at(d, hhmm), endAt: new Date(at(d, hhmm).getTime() + 3_600_000), pickupLocation: '1 Main St, Blacktown NSW 2148', ...extra });
await put('c_lesson', dayAhead(2), '10:00', { status: 'confirmed' });
await put('c_cancel', dayAhead(3), '10:00', { status: 'cancelled', cancellationReason: 'Instructor unwell' });
await put('c_other', dayAhead(4), '10:00', { status: 'confirmed', learnerId: other.uid, learnerName: 'Other Learner' });
await setDoc('bookings/c_event', { kind: 'event', status: 'confirmed', instructorId: bik.uid, title: 'Dentist', startAt: at(dayAhead(5), '12:00'), endAt: at(dayAhead(5), '13:00'), timezone: 'Australia/Sydney' });

let r = await call('calendarFeedLink', learner.token, {});
check('Link', 'A learner gets a private calendar link on the site address', /\/cal\/[a-f0-9]{48}\.ics$/.test(r.url ?? ''), r.error ?? r.url);
const lUrl = r.url;
const again = await call('calendarFeedLink', learner.token, {});
check('Link', 'Asking again returns the same link', again.url === lUrl);
let f = await feed(lUrl);
check('Feed', 'The link serves a calendar', f.status === 200 && /text\/calendar/.test(f.type) && f.text.startsWith('BEGIN:VCALENDAR'), `${f.status} ${f.type}`);
check('Feed', 'Learner sees their lesson with the instructor and pick up address', /UID:c_lesson@/.test(f.text) && /with Bik Singh/.test(f.text) && /LOCATION:1 Main St/.test(f.text));
check('Feed', 'A cancelled lesson is sent as cancelled, so calendar apps remove it', /UID:c_cancel@[\s\S]*?STATUS:CANCELLED/.test(f.text));
check('Feed', 'Learner sees nothing of other learners or the instructor’s personal time', !/c_other/.test(f.text) && !/Dentist/.test(f.text));

r = await call('calendarFeedLink', bik.token, {});
f = await feed(r.url);
check('Feed', 'Instructor’s calendar has all their lessons (learner names) and personal time', /UID:c_lesson@/.test(f.text) && /UID:c_other@/.test(f.text) && /with Other Learner/.test(f.text) && /SUMMARY:Dentist/.test(f.text));

// Changes follow automatically.
await put('c_lesson', dayAhead(2), '14:00', { status: 'confirmed' });
await put('c_new', dayAhead(6), '09:00', { status: 'confirmed' });
f = await feed(lUrl);
const start = at(dayAhead(2), '14:00').toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
check('Feed', 'A moved lesson shows its new time, and a new booking appears, on the next refresh', f.text.includes(`DTSTART:${start}`) && /UID:c_new@/.test(f.text));

// Security.
r = await call('calendarFeedLink', learner.token, { reset: true });
check('Security', 'Creating a new link stops the old one working at once', (await feed(lUrl)).status === 404 && (await feed(r.url)).status === 200);
check('Security', 'A made-up link shows nothing', (await feed(`https://x/cal/${'a'.repeat(48)}.ics`)).status === 404);
const sup = await signIn(SUPER_EMAIL);
check('Security', 'Calendar links are only for learners and instructors', !!(await call('calendarFeedLink', sup.token, {})).error);
await setDoc(`users/${learner.uid}`, { accountStatus: 'disabled' }, ['accountStatus']);
check('Security', 'A disabled account’s calendar stops working', (await feed(r.url)).status === 404);

const passed = results.filter(x => x.ok).length;
console.log(`\n${passed}/${results.length} passed`);
mkdirSync(new URL('../results/', import.meta.url), { recursive: true }); writeFileSync(new URL('../results/calendar_sync.json', import.meta.url), JSON.stringify({ at: new Date().toISOString(), passed, total: results.length, results }, null, 2));
