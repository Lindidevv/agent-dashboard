import type { Metadata } from "next";

export const metadata: Metadata = { title: "Privacy" };

// Public (no sign-in): the privacy policy Google's OAuth consent screen links to (2026-12-07).
export default function PrivacyPage() {
  return (
    <main className="mx-auto max-w-2xl px-5 py-12 text-[15px] leading-relaxed text-muted">
      <h1 className="text-2xl font-semibold text-text">Privacy</h1>
      <p className="mt-2 text-xs text-faint">Last updated 7 December 2026</p>

      <p className="mt-6">
        Agent Dashboard is a personal planning tool. It is run by its owner for their own accounts and for people they invite. It is not sold or
        offered to the public.
      </p>

      <h2 className="mt-8 font-semibold text-text">What it reads from Google</h2>
      <p className="mt-2">
        When you connect a Google account, the dashboard reads your calendar events and your email so it can plan your day and turn requests into
        tasks. It can add events to your calendar and save email drafts. It never sends email on your behalf.
      </p>

      <h2 className="mt-8 font-semibold text-text">Where it goes</h2>
      <p className="mt-2">
        The data is stored on the dashboard&apos;s own server and used only to show you your day, your tasks and your plan. Short excerpts may be
        sent to an AI model provider to summarise or plan, and are not used for anything else. Nothing is sold, shared for advertising, or used to
        train models by us.
      </p>

      <h2 className="mt-8 font-semibold text-text">Google user data</h2>
      <p className="mt-2">
        Agent Dashboard&apos;s use of information received from Google APIs adheres to the Google API Services User Data Policy, including the
        Limited Use requirements.
      </p>

      <h2 className="mt-8 font-semibold text-text">Removing it</h2>
      <p className="mt-2">
        You can disconnect at any time from your Google account&apos;s third-party access settings. Ask the owner to delete your stored data and it
        will be removed.
      </p>
    </main>
  );
}
