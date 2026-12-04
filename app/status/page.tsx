import Link from "next/link";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { getAuthenticatedStaffSession } from "@/lib/staff/auth";
import { getIntegrationStatus, getPersistenceStatus } from "@/lib/integrations/status";
import { MIGRATIONS } from "@/lib/foundation/migrations";
import { LEGAL_AUTHORITIES, citableAuthorities } from "@/lib/legal/authorities";

/** Staff-only. Integration notes name internal routes, env vars and
 *  billing config, so a signed-out request gets a plain 404 and the
 *  page is never indexed or statically cached. */
export const dynamic = "force-dynamic";
export const metadata: Metadata = { robots: { index: false, follow: false } };

/** Server-rendered system status. No buttons — links only. */
export default function StatusPage() {
  const cookie = headers().get("cookie") ?? "";
  const staff = getAuthenticatedStaffSession(
    new Request("http://internal/status", { headers: { cookie } }),
  );
  if (!staff) notFound();
  const integrations = getIntegrationStatus();
  const persistence = getPersistenceStatus();
  return (
    <main className="mx-auto max-w-3xl px-6 py-12">
      <h1 className="sr-only">System status</h1>
      <p className="mt-4 text-chrome">
        Migrations: {MIGRATIONS.length} — all additive. Legal authorities
        seeded: {LEGAL_AUTHORITIES.length} rows, {citableAuthorities().length}{" "}
        citable (verified), {LEGAL_AUTHORITIES.length - citableAuthorities().length} unverified
        and never citable.
      </p>
      <section className="mt-6 rounded-[28px] glass-panel p-4">
        <h2 className="font-medium">Persistence health</h2>
        <p className="mt-1 text-sm">
          Mode: {persistence.mode} · Mirror errors: {persistence.mirrorErrors}
        </p>
        <p className="mt-1 text-sm text-chrome">
          {persistence.lastError ? `Last error: ${persistence.lastError}` : "No mirror errors recorded."}
        </p>
      </section>
      <ul className="mt-6 space-y-2">
        {integrations.map((i) => (
          <li key={i.name} className="rounded-[28px] glass-panel p-4">
            <span className="font-medium">{i.name}</span> — {i.state}
            <span className="block text-sm text-chrome">{i.note}</span>
          </li>
        ))}
      </ul>
      <nav className="mt-10">
        <Link className="text-neon underline" href="/">
          Back to home
        </Link>
      </nav>
    </main>
  );
}
