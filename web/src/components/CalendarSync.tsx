// "Sync with my phone calendar": a private link the learner or instructor adds once to Google Calendar,
// Apple Calendar (iPhone) or Outlook. Lessons then appear there and follow any change or cancellation.
import { CalendarSync as SyncIcon, Copy, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button, Modal } from '@/components/ui';
import { api, errorMessage } from '@/lib/api';

export function CalendarSyncButton({ className }: { className?: string }) {
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = async (reset = false) => {
    setBusy(true);
    try { const r = await api.calendarFeedLink({ reset }); setUrl(r.url); if (reset) toast.success('New link created. The old link no longer works.'); }
    catch (err) { toast.error(errorMessage(err)); } finally { setBusy(false); }
  };
  const webcal = url?.replace(/^https?:\/\//, 'webcal://') ?? '';
  const option = (label: string, help: string, href: string) => (
    <a href={href} target="_blank" rel="noreferrer" className="block rounded-xl border border-ink-200 p-3 hover:bg-ink-50 dark:border-ink-700 dark:hover:bg-ink-800">
      <p className="font-semibold">{label}</p><p className="text-xs text-ink-500">{help}</p>
    </a>
  );
  return (
    <>
      <Button variant="secondary" className={className} icon={<SyncIcon className="size-4" />} onClick={() => { setOpen(true); if (!url) void load(); }}>Sync to my calendar</Button>
      <Modal open={open} onClose={() => setOpen(false)} title="Show your lessons in your own calendar">
        <div className="space-y-3 text-sm">
          <p>Add this private link to your phone or computer calendar once. Your Safe Learners lessons then appear there automatically, including new bookings, changes and cancellations, with a reminder an hour before each lesson.</p>
          {!url ? <p className="text-ink-500">{busy ? 'Creating your link…' : 'Could not create the link.'}</p> : (
            <>
              {option('Google Calendar', 'Opens Google Calendar and adds the subscription (Android phones too).', `https://calendar.google.com/calendar/r?cid=${encodeURIComponent(webcal)}`)}
              {option('iPhone, iPad or Mac (Apple Calendar)', 'Tap, then confirm “Subscribe”.', webcal)}
              {option('Outlook', 'Opens Outlook on the web and adds the calendar.', `https://outlook.live.com/calendar/0/addfromweb?url=${encodeURIComponent(url)}&name=${encodeURIComponent('Safe Learners')}`)}
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="ghost" icon={<Copy className="size-4" />} onClick={() => { void navigator.clipboard.writeText(url); toast.success('Link copied'); }}>Copy link for another app</Button>
                <Button size="sm" variant="ghost" icon={<RefreshCw className="size-4" />} loading={busy} onClick={() => load(true)}>Create a new link</Button>
              </div>
              <p className="text-xs text-ink-500">Keep this link private: anyone with it can see your lesson times and pick up addresses. If you shared it by mistake, create a new link. Calendar apps check for changes on their own schedule: usually within an hour on iPhone and Outlook, and every few hours in Google Calendar. Safe Learners always shows the latest.</p>
            </>
          )}
        </div>
      </Modal>
    </>
  );
}
