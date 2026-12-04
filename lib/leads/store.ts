/**
 * Site leads — visitors who give their email on a public page
 * without starting onboarding (footer "free checklist" form).
 *
 * Storage: whole-aggregate snapshots in `record_snapshots`
 * (aggregate "site_leads", app_id = lead id). No migration needed;
 * hydration rebuilds the in-memory map on boot.
 *
 * - The lead id is deterministic per email ("lead_" + 24 hex of
 *   SHA-256), so a repeat signup updates the same record.
 * - Consent is recorded with the exact text shown, its version,
 *   the page, IP, user agent, and time — the email is only stored
 *   when the visitor ticks the consent box.
 * - PostHog only ever receives the pseudonymous analytics id
 *   (lib/analytics/id), never the email.
 */
import { createHash } from "crypto";
import { analyticsIdSync } from "@/lib/analytics/id-server";
import { mirrorSnapshot } from "@/lib/integrations/supabase-client";

export const LEAD_AGGREGATE = "site_leads";

export const LEAD_CONSENT_VERSION = "lead-2026-11-28";
export const LEAD_CONSENT_TEXT =
  "Email me the free credit report audit checklist and occasional credit-reporting guides from Clarity Credit Pros. Unsubscribe anytime.";

export interface SiteLead {
  id: string;
  email: string;
  source: string;
  pagePath: string;
  consentEmail: boolean;
  consentText: string;
  consentVersion: string;
  consentIp: string;
  consentUserAgent: string;
  analyticsId: string;
  unsubscribed: boolean;
  createdAt: string;
  updatedAt: string;
}

const leads = new Map<string, SiteLead>();

export function leadIdForEmail(email: string): string {
  return `lead_${createHash("sha256").update(`ce-lead:${email}`).digest("hex").slice(0, 24)}`;
}

export interface CaptureLeadInput {
  email: string;
  source: string;
  pagePath: string;
  ip: string;
  userAgent: string;
}

export function captureLead(input: CaptureLeadInput): SiteLead {
  const now = new Date().toISOString();
  const id = leadIdForEmail(input.email);
  const existing = leads.get(id);
  const lead: SiteLead = {
    id,
    email: input.email,
    source: existing?.source ?? input.source,
    pagePath: existing?.pagePath ?? input.pagePath,
    consentEmail: true,
    consentText: LEAD_CONSENT_TEXT,
    consentVersion: LEAD_CONSENT_VERSION,
    consentIp: input.ip,
    consentUserAgent: input.userAgent.slice(0, 400),
    analyticsId: analyticsIdSync(id),
    unsubscribed: false,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
  leads.set(id, lead);
  mirrorSnapshot(LEAD_AGGREGATE, id, null, lead);
  return lead;
}

export function listLeads(): SiteLead[] {
  return [...leads.values()].sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}

export function getLeadByEmail(email: string): SiteLead | undefined {
  return leads.get(leadIdForEmail(email));
}

/** Unsubscribe or erasure: keep the record (suppression), drop nothing silently. */
export function unsubscribeLead(email: string): boolean {
  const lead = getLeadByEmail(email);
  if (!lead) return false;
  lead.unsubscribed = true;
  lead.updatedAt = new Date().toISOString();
  mirrorSnapshot(LEAD_AGGREGATE, lead.id, null, lead);
  return true;
}

export function unsubscribeLeadById(id: string): boolean {
  const lead = leads.get(id);
  return lead ? unsubscribeLead(lead.email) : false;
}

/** Hydration: rebuild from `record_snapshots` rows (aggregate "site_leads"). */
export function __hydrateLeadsFromRows(rows: Record<string, unknown>[]): void {
  for (const row of rows) {
    if (row.aggregate !== LEAD_AGGREGATE || typeof row.app_id !== "string") continue;
    const s = row.snapshot as Partial<SiteLead> | null;
    if (!s || typeof s.email !== "string") continue;
    leads.set(row.app_id, { ...(s as SiteLead), id: row.app_id });
  }
}

export function __resetLeadsForTests(): void {
  leads.clear();
}
