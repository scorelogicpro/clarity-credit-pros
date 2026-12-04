/**
 * Contact export rows for the staff console (app/api/staff/contacts).
 * One row per email across onboarding sessions and site leads.
 */
import { listSessions } from "@/lib/onboarding/store";
import { listLeads } from "@/lib/leads/store";
import { analyticsIdSync } from "@/lib/analytics/id-server";
import { getOrDefaultPreferences } from "@/lib/command-center/preferences";

export interface ContactRow {
  email: string;
  source: "onboarding" | "site_lead";
  name: string;
  phone: string;
  emailConsent: boolean;
  unsubscribed: boolean;
  onboardingCompleted: boolean;
  trialStarted: boolean;
  analyticsId: string;
  firstSeen: string;
  lastUpdated: string;
}

export function buildContactRows(): ContactRow[] {
  const byEmail = new Map<string, ContactRow>();
  for (const s of listSessions()) {
    const email = s.contact.email;
    if (!email || s.consumerId.startsWith("seed:") || s.consumerId.startsWith("page-run-")) continue;
    const name = [s.contact.mailingFirstName, s.contact.mailingLastName].filter(Boolean).join(" ");
    const prev = byEmail.get(email);
    if (prev && prev.lastUpdated >= s.updatedAt) continue;
    byEmail.set(email, {
      email,
      source: "onboarding",
      name,
      phone: s.contact.phone ?? "",
      emailConsent: true,
      unsubscribed: Boolean(getOrDefaultPreferences(s.consumerId).emailUnsubscribedAt),
      onboardingCompleted: Boolean(s.completed),
      trialStarted: Boolean(s.contact.trial.startedAt),
      analyticsId: analyticsIdSync(s.consumerId),
      firstSeen: prev && prev.firstSeen < s.createdAt ? prev.firstSeen : s.createdAt,
      lastUpdated: s.updatedAt,
    });
  }
  for (const l of listLeads()) {
    const existing = byEmail.get(l.email);
    if (existing) {
      if (l.createdAt < existing.firstSeen) existing.firstSeen = l.createdAt;
      if (l.unsubscribed) existing.unsubscribed = true;
      continue;
    }
    byEmail.set(l.email, {
      email: l.email,
      source: "site_lead",
      name: "",
      phone: "",
      emailConsent: l.consentEmail,
      unsubscribed: l.unsubscribed,
      onboardingCompleted: false,
      trialStarted: false,
      analyticsId: l.analyticsId,
      firstSeen: l.createdAt,
      lastUpdated: l.updatedAt,
    });
  }
  return [...byEmail.values()].sort((a, b) => (a.firstSeen < b.firstSeen ? 1 : -1));
}

const COLUMNS: (keyof ContactRow)[] = [
  "email",
  "source",
  "name",
  "phone",
  "emailConsent",
  "unsubscribed",
  "onboardingCompleted",
  "trialStarted",
  "analyticsId",
  "firstSeen",
  "lastUpdated",
];

function csvCell(v: unknown): string {
  let s = String(v ?? "");
  // Spreadsheet formula injection guard.
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(rows: ContactRow[]): string {
  return [COLUMNS.join(","), ...rows.map((r) => COLUMNS.map((c) => csvCell(r[c])).join(","))].join("\r\n") + "\r\n";
}
