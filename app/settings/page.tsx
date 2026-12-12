import { ArrowUpRight } from "lucide-react";
import { PageHeader, Panel, SectionTitle, StatusPill } from "@/components/kit";
import { MailAccounts } from "@/components/mail-accounts";
import { outlookClientId, publicAccounts } from "@/lib/accounts";
import { listRepos } from "@/lib/github";
import { primaryEmail } from "@/lib/gmail";
import { readSkillsStatus, skillsFor } from "@/lib/skills";
import { readHeartbeat } from "@/lib/store";
import { ago } from "@/lib/utils";
import { LogoutButton } from "./logout";
import { SkillFromGithub } from "./skill-from-github";
import { page } from "@/lib/guard";
import Link from "next/link";
import { AiKeys } from "@/components/ai-keys";
import { CalendarConnect } from "@/components/calendar-connect";
import { ObsidianConnect } from "@/components/obsidian-connect";
import { DangerZone, PasswordForm, ProfileForm } from "@/components/account-settings";
import { People } from "@/components/people";
import { currentTenant } from "@/lib/tenant";
import { swr } from "@/lib/swr";
import { findUser } from "@/lib/users";

export const dynamic = "force-dynamic";

// What is connected, read from the environment — values never leave the server.
const CONNECTIONS = [
  { label: "Linear", env: "LINEAR_API_KEY", what: "Issues → agents", how: "Personal API key in /etc/agent-dashboard.env" },
  { label: "GitHub (write)", env: "GITHUB_TOKEN", what: "Branches + PRs", how: "Fine-grained token for the repos below" },
  { label: "GitHub (read)", env: "GITHUB_READ_TOKEN", what: "Brain: commits, PRs", how: "Read-only token for all repos" },
  { label: "Groq", env: "GROQ_API_KEY", what: "Voice, drafting, judge", how: "Free tier key" },
  { label: "NVIDIA Nemotron", env: "NVIDIA_API_KEY", what: "Dossiers, brain, Hermes", how: "Free key from build.nvidia.com" },
  { label: "PC hand-off", env: "HANDOFF_TOKEN", what: "/handoff, brain uploads", how: "~/.agent-dashboard/handoff.env on the PC" },
  { label: "Obsidian vault", env: "MEMORY_VAULT_DIR", what: "Memory + brain", how: "Run deploy/vault-access.sh on the VPS" },
  { label: "Codex CLI", env: "CODEX_BIN", what: "Codex on the VPS", how: "Installed for the agent user" },
];

// Everyone but the owner: their profile, their AI keys, their account.
function AccountSettings() {
  const t = currentTenant();
  const u = findUser(t.id);
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="Settings" sub={u?.email} />
      <Panel className="mb-8 flex flex-wrap items-center justify-between gap-3 !rounded-[14px] px-4 py-3.5">
        <span className="text-sm text-muted">Connect your AI, calendar and Obsidian step by step.</span>
        <Link href="/setup" className="flex h-10 items-center rounded-[11px] border border-line px-4 text-sm hover:bg-white/5">
          Open the setup guide
        </Link>
      </Panel>
      <SectionTitle right="your keys, stored encrypted">AI keys</SectionTitle>
      <div id="ai" className="mb-8 scroll-mt-20">
        <AiKeys />
      </div>
      <SectionTitle right="Today and the planner read it">Calendar</SectionTitle>
      <div className="mb-8">
        <CalendarConnect />
      </div>
      <SectionTitle right="two-way sync with your vault">Obsidian</SectionTitle>
      <div className="mb-8">
        <ObsidianConnect />
      </div>
      <SectionTitle>Profile</SectionTitle>
      <div className="mb-8">
        <ProfileForm name={t.name} tz={t.tz} />
      </div>
      <SectionTitle>Password</SectionTitle>
      <div className="mb-8">
        <PasswordForm />
      </div>
      <SectionTitle>Account</SectionTitle>
      <div className="mb-8">
        <DangerZone />
      </div>
      <LogoutButton />
    </div>
  );
}

async function SettingsPage() {
  if (!currentTenant().owner) return AccountSettings(); // called, not rendered later: it reads the user's data now
  const [repos, mainEmail] = await Promise.all([
    swr("repos", () => listRepos(), [] as Awaited<ReturnType<typeof listRepos>>, { ttlMs: 5 * 60_000 }),
    swr("primary-email", () => primaryEmail(), null as string | null, { ttlMs: 60 * 60_000 }),
  ]);
  const hb = readHeartbeat();
  const alive = !!hb.at && Date.now() - new Date(hb.at).getTime() < 60_000;
  const connected = CONNECTIONS.filter((c) => !!process.env[c.env]).length;
  const skills = readSkillsStatus();
  const pcAt = [skills.claude?.at, skills.codex?.at, skills.manifestAt].filter(Boolean).sort().pop();
  const gh = skills.github;
  const fromGithub = Object.entries(skills.fromGithub ?? {});

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader
        title="Settings"
        sub="What the OS is connected to, and what agents may touch."
        readout={[/^[0-9a-f]{7,40}$/.test(process.env.COMMIT_SHA ?? "") && `build ${process.env.COMMIT_SHA!.slice(0, 7)}`, `${connected}/${CONNECTIONS.length} connected`, alive ? "runner online" : "runner offline"]}
      />

      <SectionTitle right="invite-only sign-up">People</SectionTitle>
      <div className="mb-8">
        <People />
      </div>

      <SectionTitle right="mail + calendar, merged into the Inbox and Today">Email accounts</SectionTitle>
      <div className="mb-8">
        <MailAccounts initial={publicAccounts()} outlookReady={!!outlookClientId()} mainEmail={mainEmail} />
      </div>

      <SectionTitle>System</SectionTitle>
      <div className="mb-8 grid grid-cols-1 gap-2 sm:grid-cols-2">
        <Panel className="flex min-h-[72px] items-center gap-3 !rounded-[14px] px-4 py-3">
          <span className="min-w-0 flex-1">
            <span className="block text-[15px]">Runner</span>
            <span className="block truncate font-mono text-[11px] text-faint">{alive ? `heartbeat ${ago(hb.at)}` : `last seen ${ago(hb.at)}`}</span>
          </span>
          <StatusPill tone={alive ? "ok" : "bad"} pulse={alive}>
            {alive ? "Online" : "Offline"}
          </StatusPill>
        </Panel>
        {CONNECTIONS.map((c) => {
          const on = !!process.env[c.env];
          return (
            <Panel key={c.env} className="flex min-h-[72px] items-center gap-3 !rounded-[14px] px-4 py-3">
              <span className="min-w-0 flex-1">
                <span className="block text-[15px]">{c.label}</span>
                <span className="block truncate font-mono text-[11px] text-faint" title={on ? c.what : c.how}>
                  {on ? c.what : c.how}
                </span>
              </span>
              <StatusPill tone={on ? "ok" : "warn"}>{on ? "Connected" : "Not set"}</StatusPill>
            </Panel>
          );
        })}
      </div>

      <SectionTitle right="AGENT_REPOS + token access">Repos agents can work on</SectionTitle>
      <Panel className="mb-8 overflow-hidden">
        {repos.length === 0 ? (
          <p className="px-4 py-5 text-sm text-muted">The GitHub token can&apos;t see any repos yet.</p>
        ) : (
          repos.map((r) => (
            <a
              key={r.name}
              href={`https://github.com/${r.name}`}
              target="_blank"
              rel="noreferrer"
              className="group flex min-h-14 items-center gap-3 border-b border-line px-4 py-3 last:border-0 hover:bg-white/[0.025]"
            >
              <span className="min-w-0 flex-1 truncate font-mono text-[13px]" translate="no">
                {r.name}
              </span>
              <span className="font-mono text-[11px] text-faint">{r.base}</span>
              <ArrowUpRight className="h-4 w-4 text-faint transition-colors group-hover:text-text" aria-hidden />
            </a>
          ))
        )}
      </Panel>

      <SectionTitle right="stays on the VPS when the PC is off">Skills</SectionTitle>
      <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
        {(
          [
            ["Claude", String(skillsFor("claude").length)],
            ["Codex", String(skillsFor("codex").length)],
            ["PC sync", pcAt ? ago(pcAt) : "never"],
          ] as const
        ).map(([label, value]) => (
          <Panel key={label} className="flex min-h-[64px] flex-col justify-center !rounded-[14px] px-4 py-3 last:col-span-2 sm:last:col-span-1">
            <span className="hud-label !text-[9.5px]">{label}</span>
            <span className="font-mono text-[15px] tabular-nums">{value}</span>
          </Panel>
        ))}
      </div>
      <Panel className="mb-8 flex flex-col gap-3 px-4 py-4">
        <p className="text-sm text-muted">
          Your PC sends its skills on its own every 2 hours while it&apos;s on. To add one without the PC, paste a GitHub link to a skill folder — or a repo full of them.
        </p>
        <SkillFromGithub />
        {gh?.at && (
          <p className="font-mono text-[11px] break-all text-faint" role="status">
            {gh.error ? (
              <span className="text-bad">✗ {gh.error}</span>
            ) : (
              <>
                {[gh.installed?.length && `installed ${gh.installed.join(", ")}`, gh.unchanged?.length && `${gh.unchanged.length} already current`, gh.skipped?.length && `skipped ${gh.skipped.map((s) => `${s.name} (${s.why})`).join(", ")}`]
                  .filter(Boolean)
                  .join(" · ") || "nothing to install"}
              </>
            )}{" "}
            · {ago(gh.at)}
          </p>
        )}
        {fromGithub.length > 0 && (
          <ul className="flex flex-col border-t border-line pt-2">
            {fromGithub.map(([name, s]) => (
              <li key={name} className="flex min-h-9 items-center gap-3 text-[13px]">
                <span className="font-mono text-command">/{name}</span>
                <a href={s.url} target="_blank" rel="noreferrer" className="min-w-0 flex-1 truncate font-mono text-[11px] text-faint hover:text-text">
                  {s.url?.replace(/^https:\/\/(www\.)?github\.com\//, "")}
                </a>
                <span className="font-mono text-[11px] text-faint">{s.commit?.slice(0, 7)}</span>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <SectionTitle>Keyboard</SectionTitle>
      <Panel className="mb-8 flex flex-col gap-2 px-4 py-4 text-sm text-muted">
        <p className="flex items-center justify-between gap-3">
          Search, jump anywhere, start a roast or ask memory
          <kbd className="rounded-md border border-line px-1.5 py-0.5 font-mono text-[11px] text-text">⌘&nbsp;K / Ctrl&nbsp;K</kbd>
        </p>
        <p className="flex items-center justify-between gap-3">
          Send a message
          <kbd className="rounded-md border border-line px-1.5 py-0.5 font-mono text-[11px] text-text">⌘&nbsp;↵ / Ctrl&nbsp;↵</kbd>
        </p>
      </Panel>

      <LogoutButton />
    </div>
  );
}

export default page(SettingsPage);
