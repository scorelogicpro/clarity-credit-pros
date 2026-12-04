/**
 * Document store — Master Prompt I.5, I.10.
 *
 * One document store for every generated document, exhibit, receipt,
 * confirmation, and response — versioned, linked to its item IDs.
 * Sender rule (§9, system-wide): every dispute is in the consumer's
 * first person, signed by the consumer, sent from the consumer's
 * address. No company branding, template markers, or third-party
 * return address on any dispute output.
 *
 * Session 0: types + versioning + the "not mail-ready" rule (test 7).
 * Storage backend is AWS S3 (private bucket, us-east-2). File bytes
 * are stored only via lib/integrations/file-store.ts; this store
 * keeps metadata, and the S3 key is recorded on a record only after
 * S3 answers 200.
 */

export type DocumentKind =
  | "dispute_letter"
  | "exhibit"
  | "identity_enclosure"
  | "receipt"
  | "confirmation"
  | "bureau_response";

export interface StoredDocument {
  id: string;
  consumerId: string;
  kind: DocumentKind;
  version: number;
  itemIds: string[]; // permanent IDs, e.g. AC-0001
  title: string;
  hasIdentityEnclosures: boolean;
  createdAt: string;
}

/**
 * A letter without identity images is delivered marked
 * "DRAFT — NOT MAIL-READY: identity enclosures outstanding" (test 7).
 */
export function mailReadiness(doc: StoredDocument): "MAIL-READY" | "DRAFT — NOT MAIL-READY: identity enclosures outstanding" {
  return doc.hasIdentityEnclosures
    ? "MAIL-READY"
    : "DRAFT — NOT MAIL-READY: identity enclosures outstanding";
}

export function nextVersion(doc: StoredDocument): StoredDocument {
  return { ...doc, version: doc.version + 1, createdAt: new Date().toISOString() };
}
