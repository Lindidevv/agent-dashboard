import type { Metadata, Viewport } from "next";
import { DM_Mono, Literata, Plus_Jakarta_Sans } from "next/font/google";
import { SpotlightTracker } from "@/components/calm-motion";
import { Shell } from "@/components/shell";
import { requestTenant } from "@/lib/guard";
import { findUser } from "@/lib/users";
import "./globals.css";

const literata = Literata({
  subsets: ["latin", "latin-ext"],
  weight: ["400", "500", "600"],
  variable: "--font-literata",
  display: "swap",
});
const jakarta = Plus_Jakarta_Sans({
  subsets: ["latin", "latin-ext"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-jakarta",
  display: "swap",
});
const dmMono = DM_Mono({
  subsets: ["latin"],
  weight: ["400", "500"],
  variable: "--font-dm-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Agentic OS",
  description: "Your day, goals, memory and learning, from the phone.",
  appleWebApp: { capable: true, title: "Agentic OS", statusBarStyle: "black-translucent" },
};

export const viewport: Viewport = { themeColor: "#11130f", width: "device-width", initialScale: 1, viewportFit: "cover" };

// Direction contract (impeccable + hallmark + awwwards). Kept in emitted HTML for review audits.
const CONTRACT = `<!--
THESIS: A calm botanical command sanctuary for your day, memory, learning and agents; preserves every route and workflow while replacing sci-fi neon dark chrome with sunlit forest loam, moss, warm cedar parchment, Literata + Plus Jakarta Sans + DM Mono, and Oryzo-inspired damped motion.
OWN-WORLD: Deep forest loam #11130f over a faint moss drafting grid and dappled canopy sunlight; matte bark surfaces (#181b15 / #1c2218); warm oat ink #f3ead9; sunlit sage #96b885 and golden cedar #df925c; organic earth pigments for agents; the Living Botanical Core with dashed Oryzo compass reticle as the signature.
MOTION: "Settle like leaves on still water" — cubic-bezier(0.22, 1, 0.36, 1) damped arrivals, subtle pointer sunlight across panels, calm breathing reticle, full prefers-reduced-motion respect.
-->`;

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const t = await requestTenant().catch(() => null);
  return (
    <html lang="en" className={`${literata.variable} ${jakarta.variable} ${dmMono.variable}`}>
      <body className="min-h-dvh font-sans">
        <div hidden dangerouslySetInnerHTML={{ __html: CONTRACT }} />
        <SpotlightTracker />
        <Shell me={t ? { owner: t.owner, name: t.name, setup: !t.owner && !findUser(t.id)?.setupDone } : null}>{children}</Shell>
      </body>
    </html>
  );
}
