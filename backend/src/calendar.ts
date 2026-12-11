// Calendar sync: each learner or instructor can get a private calendar link (…/cal/<token>.ics) to add
// once to Google Calendar, Apple Calendar or Outlook. The link serves their lessons as a live iCalendar
// feed, so new bookings, moves and cancellations show up when the calendar app refreshes it. The token
// is random and secret; resetting it stops the old link working at once.
//   calendarTokens/{token}            → { uid, role }          (server only)
//   users/{uid}/private/calendarFeed  → { token }              (that user)
import { randomBytes } from 'node:crypto';
import { onCall, onRequest } from 'firebase-functions/v2/https';
import { buildFeed, type FeedRole } from '../../shared/calendarFeed';
import { fullName } from '../../shared/domain';
import { APP_URL, FieldValue, bookingFrom, db, fail, logger, requireAuth, userFrom } from './core';

const REGION = 'australia-southeast1';
const DAY = 86_400_000;
const feedUrl = (token: string) => `${APP_URL}/cal/${token}.ics`;

/** Returns the caller's calendar link, creating it on first use; reset: true replaces it with a new one. */
export const calendarFeedLink = onCall({ region: REGION, cors: true }, async req => {
  const uid = requireAuth(req);
  const user = userFrom(await db.doc(`users/${uid}`).get());
  if (!user || (user.role !== 'learner' && user.role !== 'instructor')) fail('Calendar links are for learners and instructors.', 'permission-denied');
  const mine = db.doc(`users/${uid}/private/calendarFeed`);
  const current = (await mine.get()).data()?.token as string | undefined;
  if (current && req.data?.reset !== true && (await db.doc(`calendarTokens/${current}`).get()).exists) return { url: feedUrl(current) };
  const token = randomBytes(24).toString('hex');
  const batch = db.batch();
  if (current) batch.delete(db.doc(`calendarTokens/${current}`));
  batch.set(db.doc(`calendarTokens/${token}`), { uid, role: user.role, createdAt: FieldValue.serverTimestamp() });
  batch.set(mine, { token, createdAt: FieldValue.serverTimestamp() });
  await batch.commit();
  return { url: feedUrl(token), reset: !!current };
});

/** The feed itself (public URL, protected by the secret token). */
export const calendarFeed = onRequest({ region: REGION, memory: '256MiB' }, async (req, res) => {
  const m = /([a-f0-9]{48})(?:\.ics)?$/.exec(req.path) ?? /^([a-f0-9]{48})$/.exec(String(req.query.t ?? ''));
  const token = m?.[1];
  const entry = token ? (await db.doc(`calendarTokens/${token}`).get()).data() : null;
  if (!entry) { res.status(404).type('text/plain').send('Calendar not found. Get a new link from your Safe Learners account.'); return; }
  const user = userFrom(await db.doc(`users/${entry.uid}`).get());
  if (!user || user.accountStatus === 'disabled') { res.status(404).type('text/plain').send('Calendar not available.'); return; }
  const role = entry.role as FeedRole;
  const now = Date.now();
  const snap = await db.collection('bookings').where(role === 'instructor' ? 'instructorId' : 'learnerId', '==', entry.uid).get();
  const bookings = snap.docs.map(d => bookingFrom(d)).filter((b): b is NonNullable<typeof b> => !!b)
    // From 60 days ago to a year ahead; cancellations only recent ones, so calendar apps remove them.
    .filter(b => b.startAt.getTime() >= now - 60 * DAY && b.startAt.getTime() <= now + 400 * DAY)
    .filter(b => b.status !== 'cancelled' || b.startAt.getTime() >= now - 7 * DAY);
  const ics = buildFeed(bookings, role, { appUrl: APP_URL, calendarName: `Safe Learners – ${fullName(user)}` });
  logger.info('calendar feed served', { role, events: bookings.length });
  res.set('Cache-Control', 'private, max-age=300');
  res.set('Content-Disposition', 'inline; filename="safe-learners.ics"');
  res.status(200).type('text/calendar; charset=utf-8').send(ics);
});
