/**
 * P2-3 — freeze correspondence upload UI + templates B/F–L (audit
 * B-M-7, D-F2).
 *
 * - The correspondence route: POST saves the record (and says
 *   plainly when the file bytes were not stored), GET lists a
 *   consumer's uploads, DELETE soft-removes a record — the record
 *   stays as an audit trail with its file name cleared, so the
 *   Freeze Center hides it.
 * - The per-template workflow mapping: every template A–L is
 *   accounted for; B/F/G/I/J are surfaced on the Freeze Center,
 *   C/D/E stay with the automatic follow-up engine, H/K/L stay
 *   API-only with the reason recorded.
 * - The Freeze Center page surfaces the reply flow (B/C/F/G), the
 *   lift/remove flow (I/J), and the correspondence upload, with no
 *   file input jumping straight to a camera.
 * - Reply / lift letters generate from the entered profile only:
 *   Jordan Lee's letters carry Jordan Lee's details, never the
 *   synthetic demo identity.
 *
 * Synthetic fixtures only (Jordan Lee / 123 Main St / Springfield
 * IL 62701 convention). No real API calls, no pushes, no deploys.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { readFileSync } from "fs";
import { createSession, __clearStoreForTests } from "@/lib/onboarding/store";
import { clearAudits } from "@/lib/audit/store";
import { clearDocumentsStore } from "@/lib/documents/store";
import { __clearIntakeRegistryForTests } from "@/lib/foundation/intake-fields";
import { __clearConsentLedgerForTests } from "@/lib/foundation/consent";
import { __clearVaultForTests } from "@/lib/foundation/vault";
import {
  __resetRepositoryForTests,
  __setRepositoryAdapterForTests,
  type RepositoryAdapter,
} from "@/lib/integrations/supabase-client";
import { clearFreezeStore, listFreezeCorrespondence } from "@/lib/freeze/store";
import { mergeFreezeProfile } from "@/lib/freeze/profile";
import { generateRequest, runEligibility } from "@/lib/freeze/engine";
import { TEMPLATE_NAMES, TEMPLATE_WORKFLOW_TRIGGERS } from "@/lib/freeze/requests";
import type { FreezeConsumerProfile, FreezeRequestTemplate } from "@/lib/freeze/types";
import { POST, GET, DELETE } from "@/app/api/freeze/correspondence/route";

const CONSUMER = "test-consumer-jordan-correspondence";
const OTHER_CONSUMER = "test-consumer-jordan-other";

/** Owning sessions (wave 3): the route helpers below carry the
 *  session for the body consumer, so the wrong-consumer DELETE
 *  test still proves the 404 rather than a 403. */
let SESSION_ID = "";
let OTHER_SESSION_ID = "";
const AGENCY = "innovis";
const DESTINATION = "https://www.innovis.com/freeze (consumer-verified)";

/** Minimal in-memory stand-in for Supabase (same shape as the data-layer tests). */
class FakeAdapter implements RepositoryAdapter {
  tables = new Map<string, Map<string, Record<string, unknown>>>();
  private table(name: string): Map<string, Record<string, unknown>> {
    const existing = this.tables.get(name);
    if (existing) return existing;
    const created = new Map<string, Record<string, unknown>>();
    this.tables.set(name, created);
    return created;
  }
  async upsert(table: string, row: Record<string, unknown>, onConflict = "id"): Promise<void> {
    const key =
      onConflict === "aggregate,app_id"
        ? `${String(row.aggregate)}:${String(row.app_id)}`
        : String(row[onConflict] ?? row.id);
    this.table(table).set(key, { ...row });
  }
  async deleteEq(table: string, column: string, value: string): Promise<void> {
    for (const [key, row] of this.table(table)) {
      if (String(row[column]) === value) this.table(table).delete(key);
    }
  }
  async selectAll(table: string, orderBy = "created_at"): Promise<Record<string, unknown>[]> {
    const rows = [...this.table(table).values()].map((r) => ({ ...r }));
    rows.sort((a, b) => String(a[orderBy] ?? "").localeCompare(String(b[orderBy] ?? "")));
    return rows;
  }
  async selectEq(table: string, column: string, value: string, orderBy = "created_at"): Promise<Record<string, unknown>[]> {
    return (await this.selectAll(table, orderBy)).filter((r) => String(r[column]) === value);
  }
}

/** The profile a customer types into the intake: Jordan Lee, complete. */
function jordanLeeProfile(): FreezeConsumerProfile {
  const merged = mergeFreezeProfile(undefined, {
    consumerId: CONSUMER,
    legalFirstName: "Jordan",
    legalLastName: "Lee",
    currentAddress: "123 Main St, Springfield, IL 62701",
    dateOfBirth: "1990-01-01",
    ssnLastFour: "6789",
    email: "jordan@example.com",
    telephone: "555-010-9999",
    stateOfResidence: "IL",
    prepareAuthorized: true,
    submitAuthorized: true,
  });
  if (!merged.ok) throw new Error(`Jordan Lee profile failed to merge: ${merged.reason}`);
  return merged.profile;
}

function postRequest(body: Record<string, unknown>): Request {
  return new Request("http://localhost/api/freeze/correspondence", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      sessionId: body.consumerId === OTHER_CONSUMER ? OTHER_SESSION_ID : SESSION_ID,
      ...body,
    }),
  });
}

function deleteRequest(body: Record<string, unknown>): Request {
  return new Request("http://localhost/api/freeze/correspondence", {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      sessionId: body.consumerId === OTHER_CONSUMER ? OTHER_SESSION_ID : SESSION_ID,
      ...body,
    }),
  });
}

function pdfFileData(): string {
  return Buffer.from("%PDF-1.4 synthetic correspondence", "utf8").toString("base64");
}

async function uploadLetter(consumerId = CONSUMER, agencyId = AGENCY): Promise<{ id: string; status: number }> {
  const res = await POST(
    postRequest({
      consumerId,
      agencyId,
      fileName: "agency-letter.pdf",
      fileType: "application/pdf",
      fileData: pdfFileData(),
      description: "Denial letter from the agency.",
    }),
  );
  const data = await res.json();
  return { id: data.correspondence?.id as string, status: res.status };
}

beforeEach(() => {
  __clearStoreForTests();
  SESSION_ID = createSession(CONSUMER).id;
  OTHER_SESSION_ID = createSession(OTHER_CONSUMER).id;
  clearFreezeStore();
  clearAudits();
  clearDocumentsStore();
  __clearIntakeRegistryForTests();
  __clearConsentLedgerForTests();
  __clearVaultForTests();
  __setRepositoryAdapterForTests(new FakeAdapter());
});

afterEach(() => {
  __resetRepositoryForTests();
});

describe("P2-3 — the correspondence route (B-M-7)", () => {
  it("POST saves the record and says plainly when the file bytes were not stored", async () => {
    const res = await POST(
      postRequest({
        consumerId: CONSUMER,
        agencyId: AGENCY,
        fileName: "agency-letter.pdf",
        fileType: "application/pdf",
        fileData: pdfFileData(),
        description: "Denial letter from the agency.",
      }),
    );
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.correspondence.id).toMatch(/^fcorr-up-/);
    expect(data.correspondence.consumerId).toBe(CONSUMER);
    expect(data.correspondence.agencyId).toBe(AGENCY);
    expect(data.correspondence.fileName).toBe("agency-letter.pdf");
    // Storage is not configured in tests: the record is saved with
    // no storage key, and the response says so — never recorded as
    // stored without a provider 200.
    expect(data.stored).toBe("session-only");
    expect(data.correspondence.s3Key).toBeNull();
    expect(typeof data.note).toBe("string");
    expect(data.note.length).toBeGreaterThan(0);
    expect(listFreezeCorrespondence().some((c) => c.id === data.correspondence.id)).toBe(true);
  });

  it("POST refuses a non-accepted file and still says so in the note, not as a stored file", async () => {
    const res = await POST(
      postRequest({
        consumerId: CONSUMER,
        agencyId: AGENCY,
        fileName: "letter.exe",
        fileType: "application/x-msdownload",
        fileData: Buffer.from("MZ synthetic", "utf8").toString("base64"),
        description: "Not a letter.",
      }),
    );
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.stored).toBe("session-only");
    expect(data.correspondence.s3Key).toBeNull();
    // P2-7: the shared accept list is now PDF / image / text (.txt) /
    // Word (.docx); an .exe is still refused with the same note.
    expect(data.note).toMatch(/Only PDF, image, text/);
  });

  it("POST requires consumerId, agencyId, fileName, fileType, and fileData", async () => {
    for (const body of [
      { agencyId: AGENCY, fileName: "a.pdf", fileType: "application/pdf", fileData: pdfFileData() },
      { consumerId: CONSUMER, fileName: "a.pdf", fileType: "application/pdf", fileData: pdfFileData() },
      { consumerId: CONSUMER, agencyId: AGENCY, fileType: "application/pdf", fileData: pdfFileData() },
      { consumerId: CONSUMER, agencyId: AGENCY, fileName: "a.pdf", fileData: pdfFileData() },
      { consumerId: CONSUMER, agencyId: AGENCY, fileName: "a.pdf", fileType: "application/pdf" },
    ]) {
      const res = await POST(postRequest(body));
      expect(res.status).toBe(400);
    }
  });

  it("GET lists only the requesting consumer's correspondence", async () => {
    const mine = await uploadLetter(CONSUMER);
    await uploadLetter(OTHER_CONSUMER);
    expect(mine.status).toBe(200);
    const res = await GET(new Request(`http://localhost/api/freeze/correspondence?consumerId=${CONSUMER}&sessionId=${SESSION_ID}`));
    const data = await res.json();
    expect(data.correspondence.map((c: { id: string }) => c.id)).toEqual([mine.id]);
    const missing = await GET(new Request("http://localhost/api/freeze/correspondence"));
    expect(missing.status).toBe(400);
  });

  it("DELETE soft-removes the record: hidden from the list, kept as an audit trail", async () => {
    const { id } = await uploadLetter();
    const res = await DELETE(deleteRequest({ id, consumerId: CONSUMER }));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.ok).toBe(true);
    expect(data.correspondence.id).toBe(id);
    expect(data.correspondence.fileName).toBeNull();
    expect(data.correspondence.s3Key).toBeNull();
    expect(data.correspondence.description).toMatch(/^Removed by the consumer on /);
    expect(data.correspondence.description).toContain("Denial letter from the agency.");
    // The record is still in the store — the Freeze Center hides
    // records with a null file name instead of pretending the upload
    // never happened.
    const stored = listFreezeCorrespondence().find((c) => c.id === id);
    expect(stored).toBeDefined();
    expect(stored?.fileName).toBeNull();
  });

  it("DELETE is idempotent, and a wrong consumer or unknown id gets a 404", async () => {
    const { id } = await uploadLetter();
    const wrongConsumer = await DELETE(deleteRequest({ id, consumerId: OTHER_CONSUMER }));
    expect(wrongConsumer.status).toBe(404);
    const unknown = await DELETE(deleteRequest({ id: "fcorr-up-00000000", consumerId: CONSUMER }));
    expect(unknown.status).toBe(404);
    const first = await DELETE(deleteRequest({ id, consumerId: CONSUMER }));
    expect(first.status).toBe(200);
    const second = await DELETE(deleteRequest({ id, consumerId: CONSUMER }));
    expect(second.status).toBe(200);
    expect((await second.json()).ok).toBe(true);
  });
});

describe("P2-3 — the template → workflow-trigger mapping (D-F2)", () => {
  const ALL: FreezeRequestTemplate[] = ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K", "L"];

  it("accounts for every template A–L, with a name and a trigger each", () => {
    for (const template of ALL) {
      expect(TEMPLATE_NAMES[template]).toBeTruthy();
      const mapping = TEMPLATE_WORKFLOW_TRIGGERS[template];
      expect(mapping).toBeDefined();
      expect(mapping.trigger.length).toBeGreaterThan(0);
      expect(mapping.note.length).toBeGreaterThan(0);
    }
  });

  it("surfaces B/F/G/I/J on the Freeze Center and keeps C/D/E with the follow-up engine", () => {
    for (const template of ["B", "F", "G", "I", "J"] as FreezeRequestTemplate[]) {
      expect(TEMPLATE_WORKFLOW_TRIGGERS[template].surfaced).toBe("freeze-center");
    }
    for (const template of ["C", "D", "E"] as FreezeRequestTemplate[]) {
      expect(TEMPLATE_WORKFLOW_TRIGGERS[template].surfaced).toBe("followup-engine");
    }
    expect(TEMPLATE_WORKFLOW_TRIGGERS.A.surfaced).toBe("freeze-center");
  });

  it("leaves H/K/L API-only, each with its reason recorded", () => {
    expect(TEMPLATE_WORKFLOW_TRIGGERS.H.surfaced).toBe("api-only");
    expect(TEMPLATE_WORKFLOW_TRIGGERS.H.note).toMatch(/relationship\/coverage report/);
    expect(TEMPLATE_WORKFLOW_TRIGGERS.K.surfaced).toBe("api-only");
    expect(TEMPLATE_WORKFLOW_TRIGGERS.K.note).toMatch(/Day 30 escalates/);
    expect(TEMPLATE_WORKFLOW_TRIGGERS.L.surfaced).toBe("api-only");
    expect(TEMPLATE_WORKFLOW_TRIGGERS.L.note).toMatch(/human decision/);
    // Denial goes to F and lift/removal to I/J — the triggers the
    // audit named.
    expect(TEMPLATE_WORKFLOW_TRIGGERS.F.trigger).toMatch(/denied/);
    expect(TEMPLATE_WORKFLOW_TRIGGERS.I.trigger).toMatch(/temporarily lift/);
    expect(TEMPLATE_WORKFLOW_TRIGGERS.J.trigger).toMatch(/permanently remove/);
  });
});

describe("P2-3 — reply and lift/remove letters generate from the entered profile only", () => {
  it("templates B, F, G, I, and J generate for Jordan Lee with her details and no demo identity", () => {
    const assessment = runEligibility({ consumerId: CONSUMER, agencyId: AGENCY });
    const profile = jordanLeeProfile();
    const subjects: Record<"B" | "F" | "G" | "I" | "J", string> = {
      B: "Identity verification information in support of my security freeze request",
      F: "Response to denial of my security freeze request",
      G: "Request for written confirmation that my security freeze is in place",
      I: "Request for instructions to temporarily lift my security freeze",
      J: "Request for permanent removal of my security freeze",
    };
    for (const template of ["B", "F", "G", "I", "J"] as const) {
      const result = generateRequest({
        consumerId: CONSUMER,
        agencyId: AGENCY,
        template,
        profile,
        assessmentId: assessment.id,
        consumerProvidedDestination: DESTINATION,
      });
      expect(result.ok).toBe(true);
      if (!result.ok) throw new Error(`template ${template} failed: ${result.reason}`);
      expect(result.request.template).toBe(template);
      expect(result.request.destinationSource).toBe("consumer-provided");
      expect(result.request.letterText).toContain(subjects[template]);
      expect(result.request.letterText).toContain("Jordan Lee");
      expect(result.request.letterText).toContain("123 Main St, Springfield, IL 62701");
      expect(result.request.letterText).not.toContain("Alex Morgan");
      expect(result.request.letterText).not.toContain("Alex");
    }
  });
});

describe("P2-3 — the Freeze Center surfaces the reply, lift/remove, and upload flows", () => {
  const page = readFileSync("app/freeze/page.tsx", "utf8");
  const body = page.slice(page.indexOf("export default function"));

  it("has the three new sections, in order after the first two", () => {
    for (const heading of ["3. Reply to the agency", "4. Lift or remove a freeze", "5. Letters the agency sent you"]) {
      expect(page).toContain(heading);
    }
    expect(page.indexOf("3. Reply to the agency")).toBeGreaterThan(page.indexOf("2. Make your freeze letters"));
    expect(page.indexOf("4. Lift or remove a freeze")).toBeGreaterThan(page.indexOf("3. Reply to the agency"));
    expect(page.indexOf("5. Letters the agency sent you")).toBeGreaterThan(page.indexOf("4. Lift or remove a freeze"));
  });

  it("offers the reply letters the workflow calls for: B, C, F, G", () => {
    for (const label of [
      "Asked for identity verification",
      "Asked for more documents",
      "Denied my freeze",
      "Gave me a confirmation number",
    ]) {
      expect(page).toContain(label);
    }
    for (const template of ["B", "C", "F", "G"] as const) {
      expect(page).toContain(`template: "${template}"`);
    }
  });

  it("offers the lift/remove letters I and J behind a consequences acknowledgment", () => {
    for (const label of ["Ask how to temporarily lift it", "Ask for it to be permanently removed"]) {
      expect(page).toContain(label);
    }
    expect(page).toContain("I understand a temporary lift is a separate action from the freeze");
    expect(page).toContain("I understand removing the freeze means my file will no longer be restricted");
    for (const template of ["I", "J"] as const) {
      expect(page).toContain(`template: "${template}"`);
    }
  });

  it("shows the template names from the same source as the generator", () => {
    for (const template of ["A", "B", "C", "F", "G", "I", "J"] as FreezeRequestTemplate[]) {
      expect(page).toContain(TEMPLATE_NAMES[template]);
    }
  });

  it("wires the correspondence upload to the existing route, with remove/replace and honest storage copy", () => {
    expect(page).toContain("/api/freeze/correspondence");
    expect(page).toContain("Upload the letter");
    expect(page).toContain("Remove");
    expect(page).toContain("Replace");
    expect(page).toContain("Stored securely");
    expect(page).toContain("Record only — the file itself was not stored");
    expect(page).toContain("Saved as a record, but the file itself was not stored");
    expect(page).toContain("Removing a letter removes it from your list here");
  });

  it("never opens the camera directly: no capture attribute on any file input", () => {
    expect(page).not.toContain("capture=");
    expect(page).toContain('type="file"');
    expect(page).toContain('accept=".pdf,.png,.jpg,.jpeg,.webp"');
  });

  it("still starts empty: no mock consumer, no prefilled profile", () => {
    expect(body).not.toContain("Alex Morgan");
    expect(body).not.toContain("synthetic-consumer-1");
  });
});
