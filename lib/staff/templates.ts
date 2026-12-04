/**
 * Notification templates — Master Prompt Part VII.5.
 *
 * "Notification templates — within the VI.7 rules." Each of the 15
 * VI.7 event kinds now carries real template text (body + preview)
 * instead of only its name. The wording mirrors the per-event
 * builders in lib/command-center/notifications.ts
 * (buildEventContent), with {{placeholders}} where the builder
 * fills in live counts, names, and dates.
 *
 * VI.7 validation: every template is validated with the Tier 6
 * validator (validateNotificationContent) rendered with sample
 * values — no SSN/account number/outcome promise, exactly three
 * sentences in the body, preview one short sentence (20 words or
 * fewer). An admin edit that fails validation is refused, never
 * stored as a template. Sample values are synthetic (Jordan Lee
 * convention counts, no real consumer data).
 */

import { validateNotificationContent } from "@/lib/command-center/notifications";
import type { NotificationEventKind } from "@/lib/command-center/types";
import { requireCapability } from "./permissions";
import { logStaffActivity } from "./store";
import type { StaffMember } from "./types";

export interface NotificationTemplate {
  eventKind: NotificationEventKind;
  body: string;
  preview: string;
  /** Result of the VI.7 validation of the rendered template. */
  valid: boolean;
  failures: string[];
}

const SAMPLE_VALUES: Record<string, string> = {
  accounts: "23",
  negatives: "1",
  toInvestigate: "6",
  breakdown: "TU 8 · EX 7 · EQ 8",
  bureausRead: "Equifax",
  uploaded: "2",
  total: "3",
  beingDisputed: "1",
  needsAnswer: "1",
  looksAccurate: "1",
  waitingCount: "2",
  recipientName: "Experian",
  itemCount: "2",
  mailDate: "2026-11-19",
  trackingNumber: "9407110200000000000001",
  deliveryDate: "2026-11-24",
  responseDate: "2026-12-24",
  bureau: "Experian",
  deadline: "2026-12-24",
  addressedCount: "1",
  unansweredCount: "1",
  nextStep: "Open your tracking log to see the next step.",
  whatChanged: "The item is now shown as corrected.",
  agencyName: "ChexSystems",
  effectiveDate: "2026-11-19",
  stepRequired: "A step is required from you.",
  detail: "It needs your attention.",
};

/** Render a template with the sample values, for validation. */
export function renderTemplate(template: Pick<NotificationTemplate, "body" | "preview">): { body: string; preview: string } {
  const render = (text: string): string =>
    text.replace(/\{\{(\w+)\}\}/g, (_m, key: string) => SAMPLE_VALUES[key] ?? `[${key}]`);
  return { body: render(template.body), preview: render(template.preview) };
}

export function validateTemplate(template: Pick<NotificationTemplate, "body" | "preview">): { valid: boolean; failures: string[] } {
  const rendered = renderTemplate(template);
  const result = validateNotificationContent({ body: rendered.body, preview: rendered.preview });
  return { valid: result.ok, failures: result.failures };
}

function makeTemplate(eventKind: NotificationEventKind, body: string, preview: string): NotificationTemplate {
  const { valid, failures } = validateTemplate({ body, preview });
  return { eventKind, body, preview, valid, failures };
}

/** The 16 VI.7 event templates, seeded from the live builders'
 *  wording (see module header). */
const templates = new Map<NotificationEventKind, NotificationTemplate>([
  ["first_look_ready", makeTemplate("first_look_ready",
    "Your first look is ready. We counted {{accounts}} accounts ({{breakdown}}), with {{toInvestigate}} things to investigate. Open your Command Center to see what we found.",
    "Your first look is ready.")],
  ["report_read_empty", makeTemplate("report_read_empty",
    "Your {{bureausRead}} report was read, but no accounts were found in it. The file may not have included your report pages, or the pages may not have been readable. Open the guided upload to try again with the full report file.",
    "No accounts were found — try the upload again.")],
  ["reports_still_missing", makeTemplate("reports_still_missing",
    "You have uploaded {{uploaded}} of {{total}} reports. The other reports let us compare all three bureaus. Open the guided upload to get the rest in about 10 minutes.",
    "One more report to go — see how to get it.")],
  ["audit_complete", makeTemplate("audit_complete",
    "Your audit is complete. {{beingDisputed}} accounts are being disputed, {{needsAnswer}} need your answer, and {{looksAccurate}} look accurate. Open your Command Center to review each account.",
    "Your audit is complete.")],
  ["confirmation_cards_waiting", makeTemplate("confirmation_cards_waiting",
    "{{waitingCount}} quick questions are waiting before we prepare your letters. Each one takes a few seconds to answer. Open your confirmation cards to finish them.",
    "A few quick questions are waiting for you.")],
  ["package_ready_to_sign", makeTemplate("package_ready_to_sign",
    "Your dispute to {{recipientName}} is ready to sign. It covers {{itemCount}} items. Open the package to review it, sign, and send it by certified mail.",
    "Your dispute package is ready to sign.")],
  ["mailed", makeTemplate("mailed",
    "Your dispute to {{recipientName}} was mailed on {{mailDate}}. The tracking number is {{trackingNumber}}. We will tell you the day it is delivered, and the response clock starts then.",
    "Your dispute was mailed — tracking is in your Command Center.")],
  ["delivered", makeTemplate("delivered",
    "Your dispute to {{recipientName}} was delivered on {{deliveryDate}}. The response date we computed from delivery is {{responseDate}}. Watch your mail and upload anything you receive.",
    "Your dispute was delivered.")],
  ["response_window_closing", makeTemplate("response_window_closing",
    "{{bureau}}'s response window ends around {{deadline}}. Watch your mail and upload anything you receive. If nothing arrives by then, your next step needs your approval first.",
    "A response window is closing soon.")],
  ["response_received", makeTemplate("response_received",
    "{{bureau}} responded to your dispute. {{addressedCount}} issues were addressed and {{unansweredCount}} still open. {{nextStep}}",
    "A response to your dispute arrived.")],
  ["item_corrected_or_deleted", makeTemplate("item_corrected_or_deleted",
    "{{bureau}} changed the item you disputed. {{whatChanged}} Open your tracking log to see the result and your next step.",
    "One of your disputed items changed.")],
  ["response_window_passed", makeTemplate("response_window_passed",
    "The response window for your dispute to {{bureau}} ended on {{deadline}} with no response recorded. The next step is a follow-up dispute. That step needs your approval before we send anything.",
    "A response window ended with no response recorded.")],
  ["freeze_submitted", makeTemplate("freeze_submitted",
    "Your freeze request to {{agencyName}} was submitted. It is submitted, not yet confirmed. We will tell you when the agency confirms it.",
    "Your freeze request was submitted.")],
  ["freeze_confirmed", makeTemplate("freeze_confirmed",
    "Your freeze at {{agencyName}} is confirmed, effective {{effectiveDate}}. You can lift it temporarily or remove it from the Freeze Center. Keep your confirmation details somewhere safe.",
    "A freeze was confirmed.")],
  ["freeze_needs_you", makeTemplate("freeze_needs_you",
    "Your freeze at {{agencyName}} needs you. {{stepRequired}} Open the Freeze Center to complete it.",
    "A freeze step needs your attention.")],
  ["case_team_message", makeTemplate("case_team_message",
    "You have a message from your case team. {{detail}} Open your Command Center to read it.",
    "You have a message from your case team.")],
]);

export function listNotificationTemplates(): NotificationTemplate[] {
  return [...templates.values()].map((t) => ({ ...t }));
}

export function getNotificationTemplate(eventKind: NotificationEventKind): NotificationTemplate | undefined {
  const t = templates.get(eventKind);
  return t ? { ...t } : undefined;
}

/** Edit one template (administrator only). The new text is
 *  validated against VI.7 first; a failing edit is refused and
 *  the stored template is unchanged. */
export function updateNotificationTemplate(input: {
  eventKind: NotificationEventKind;
  body: string;
  preview: string;
  staff: StaffMember;
}): NotificationTemplate {
  requireCapability(input.staff.role, "administer");
  if (!templates.has(input.eventKind)) throw new Error(`Unknown notification event "${input.eventKind}".`);
  const { valid, failures } = validateTemplate({ body: input.body, preview: input.preview });
  if (!valid) {
    throw new Error(`Template for "${input.eventKind}" fails the VI.7 rules and was not saved: ${failures.join(" ")}`);
  }
  const template: NotificationTemplate = { eventKind: input.eventKind, body: input.body, preview: input.preview, valid, failures };
  templates.set(input.eventKind, template);
  logStaffActivity({
    consumerId: null,
    actor: input.staff.id,
    action: "notification_template_updated",
    sourceRecord: input.eventKind,
    targetRecord: input.eventKind,
    detail: `Notification template "${input.eventKind}" updated by ${input.staff.name} (${input.staff.id}). VI.7 validation passed.`,
  });
  return { ...template };
}
