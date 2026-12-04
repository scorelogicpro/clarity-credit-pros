/**
 * Smart intake reuse — Master Prompt Part IV Module 3, I.9/I.10
 * (Tier 5, F-S4-05).
 *
 * "Where information already exists in the consumer profile, request
 * permission to reuse it. Do not unnecessarily make consumers enter
 * the same information repeatedly." The consumer never types the
 * same field twice.
 *
 * Consumes the Tier 4 shared intake-field registry
 * (`lib/foundation/intake-fields.ts`): onboarding records every
 * field it collects there (presence + source record, never the
 * value). Freeze intake consults the registry, lists the collected
 * fields for permissioned reuse, and records the permission —
 * `requestFieldReuse(consumerId, field, "freeze", permitted)` —
 * before reading any value from the onboarding session.
 *
 * Values are read from the onboarding session contact (the record
 * that holds them), never from the registry. Sensitive values are
 * shown masked in the prefill plan (the SSN last four as
 * •••-••-1234, the form the contact route already returns); the
 * server uses the real last four only when the consumer permitted
 * reuse of that field.
 */

import type { OnboardingSession } from "@/lib/onboarding/store";
import {
  FREEZE_INTAKE_FIELD_MAP,
  INTAKE_FIELD_CATALOG,
  isFieldCollected,
  recordCollectedField,
  requestFieldReuse,
  type IntakeFieldKey,
} from "@/lib/foundation/intake-fields";
import type { FreezeConsumerProfile } from "./types";

/** One Module 3 field, as the prefill plan lists it for permission. */
export interface PrefillField {
  /** Module 3 field name (e.g. `legalFirstName`). */
  module3Name: string;
  field: IntakeFieldKey;
  label: string;
  collected: boolean;
  /** The registry source record, when collected. */
  sourceRecord: string | null;
  /** Preview for the permission prompt: the value for ordinary
   *  fields, masked for sensitive ones, null when not collected or
   *  not supplied. */
  preview: string | null;
  sensitive: boolean;
}

/** The value of a reusable field on the onboarding session, if any. */
function valueForField(field: IntakeFieldKey, session: OnboardingSession): string | null {
  const c = session.contact;
  switch (field) {
    case "first_name":
      return c.mailingFirstName;
    case "middle_name":
      return c.mailingMiddleName ?? null;
    case "last_name":
      return c.mailingLastName;
    case "email":
      return c.email;
    case "phone":
      return c.phone;
    case "mailing_address": {
      const street = c.mailingStreet ?? "";
      const cityState = [c.mailingCity, c.mailingState].filter(Boolean).join(" ");
      const parts = [street, cityState, c.mailingZip].filter((p) => p && p.length > 0);
      return parts.length > 0 ? parts.join(", ") : null;
    }
    case "date_of_birth":
      return c.dateOfBirth;
    case "ssn_last_four":
      return c.ssnLastFour;
    case "state_of_residence":
      return c.mailingState;
    default:
      return null;
  }
}

/** Mask a sensitive preview: the SSN last four reads •••-••-1234;
 *  a date of birth reads as on file without the date. */
function previewForField(field: IntakeFieldKey, value: string | null): string | null {
  if (value === null) return null;
  if (field === "ssn_last_four") return `•••-••-${value}`;
  if (field === "date_of_birth") return "On file";
  return value;
}

/**
 * List every Module 3 intake field with whether onboarding already
 * collected it and what the consumer would be permitting reuse of.
 * Fields onboarding never collects (previous names/addresses,
 * identity-theft flags, selected agencies) are listed as not
 * collected — the consumer types those.
 */
/**
 * The intake-field registry is process memory: a server restart
 * (Render sleeps and redeploys) empties it while the onboarding
 * session — the actual source record — is persisted. A field whose
 * value is on the session is re-registered as collected from that
 * session before the plan or the reuse reads the registry, so the
 * consumer is never asked to type it again after a restart.
 */
function ensureCollectedFromSession(consumerId: string, field: IntakeFieldKey, session: OnboardingSession): void {
  if (isFieldCollected(consumerId, field)) return;
  if (valueForField(field, session) === null) return;
  recordCollectedField(consumerId, field, `onboarding-contact:${session.id}`, "onboarding");
}

export function buildPrefillPlan(consumerId: string, session: OnboardingSession): PrefillField[] {
  return Object.entries(FREEZE_INTAKE_FIELD_MAP).map(([module3Name, field]) => {
    ensureCollectedFromSession(consumerId, field, session);
    const collected = isFieldCollected(consumerId, field);
    const value = collected ? valueForField(field, session) : null;
    const catalog = INTAKE_FIELD_CATALOG[field];
    return {
      module3Name,
      field,
      label: catalog.label,
      collected: collected !== null,
      sourceRecord: collected?.sourceRecord ?? null,
      preview: previewForField(field, value),
      sensitive: catalog.sensitive,
    };
  });
}

/**
 * Apply the consumer's reuse permissions to a profile draft: for
 * each permitted field that onboarding collected, copy the value
 * from the onboarding session and record the reuse in the registry.
 * A field without permission is never copied — the caller must ask
 * the consumer for it. Returns the filled profile, the Module 3
 * names reused, and the fields that were not reused with reasons.
 */
export function applyPrefillToProfile(input: {
  profile: FreezeConsumerProfile;
  consumerId: string;
  session: OnboardingSession;
  /** Module 3 name → the consumer permitted reuse of that field. */
  permissions: Record<string, boolean>;
}): {
  profile: FreezeConsumerProfile;
  reused: string[];
  skipped: { module3Name: string; reason: string }[];
} {
  const profile = { ...input.profile };
  const reused: string[] = [];
  const skipped: { module3Name: string; reason: string }[] = [];
  const setField = (module3Name: string, value: string | null): void => {
    if (value === null) return;
    switch (module3Name) {
      case "legalFirstName":
        profile.legalFirstName = value;
        break;
      case "legalLastName":
        profile.legalLastName = value;
        break;
      case "currentAddress":
        profile.currentAddress = value;
        break;
      case "dateOfBirth":
        profile.dateOfBirth = value;
        break;
      case "email":
        profile.email = value;
        break;
      case "telephone":
        profile.telephone = value;
        break;
      case "stateOfResidence":
        profile.stateOfResidence = value;
        break;
      case "ssnLastFour":
        profile.ssnLastFour = value;
        break;
      default:
        break;
    }
  };
  // Every Module 3 field is in FREEZE_INTAKE_FIELD_MAP (including
  // the SSN last four, added for the Tier 5 prefill plan); a field
  // without permission is never copied — the caller must ask the
  // consumer for it.
  for (const [module3Name, field] of Object.entries(FREEZE_INTAKE_FIELD_MAP)) {
    const permitted = input.permissions[module3Name] === true;
    ensureCollectedFromSession(input.consumerId, field, input.session);
    const reuse = requestFieldReuse(input.consumerId, field, "freeze", permitted);
    if (!reuse.reused) {
      skipped.push({ module3Name, reason: reuse.reason });
      continue;
    }
    const value = valueForField(field, input.session);
    if (value === null) {
      skipped.push({ module3Name, reason: `Field ${field} was collected (${reuse.sourceRecord}), but no value is on file in the onboarding session — ask for it.` });
      continue;
    }
    setField(module3Name, value);
    reused.push(module3Name);
  }
  profile.reusedFields = [...new Set([...profile.reusedFields, ...reused])];
  return { profile, reused, skipped };
}
