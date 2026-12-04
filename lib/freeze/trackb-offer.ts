/**
 * Track B / disclosure offer — Master Prompt I.9, Engine 2 → Engine 3
 * (Tier 5, F-S4-25).
 *
 * At confirmation time — when a confirmation card is answered "not
 * mine", an inquiry "unrecognized", or a mixed-file indicator is
 * confirmed — the consumer is OFFERED Track B and disclosure
 * retrieval (Module 5). Offer only; the consumer chooses. The choice
 * is recorded on the offer. An accepted offer does not itself request
 * a disclosure: disclosure retrieval is a separate, authorized step
 * (Module 5), and the consumer takes it from the Freeze Center.
 *
 * Triggers, from the answered card:
 * - "Is this account yours?" / "Did you open it?" answered "no" →
 *   not-mine-account.
 * - "Did you apply with this company?" answered "no" → an
 *   unrecognized inquiry.
 * - A §6.1 mixed-file finding whose card is disputable on the
 *   consumer's answers → mixed-file-indicator.
 * Nothing is labelled fraud on the tap alone, and no block request
 * is drafted here (test 16: the § 1681c-2 elements gate that).
 */

import type { Finding } from "@/lib/audit/types";
import type { ConfirmationCard } from "@/lib/documents/types";
import { cardIsDisputable } from "@/lib/documents/confirmation";
import { getTrackBOffer, listTrackBOffers, saveTrackBOffer } from "./store";
import type { TrackBOffer } from "./types";

let offerCounter = 0;

export type TrackBTrigger = TrackBOffer["trigger"];

/** Which trigger, if any, an answered card fires. */
export function trackBTriggerFor(card: ConfirmationCard, finding?: Finding | null): TrackBTrigger | null {
  if (card.answer === null || card.answer === "not_sure") return null;
  if ((card.question === "Is this account yours?" || card.question === "Did you open it?") && card.answer === "no") {
    return "not-mine-account";
  }
  if (card.question === "Did you apply with this company?" && card.answer === "no") {
    return "unrecognized-inquiry";
  }
  if (finding && finding.section === "6.1" && /mixed/i.test(finding.detail) && cardIsDisputable(card)) {
    return "mixed-file-indicator";
  }
  return null;
}

/**
 * Evaluate an answered card and, when it triggers, record the Track B
 * offer (or return the offer already recorded for this card — one
 * offer per card, never a duplicate). Returns null when the card
 * triggers nothing.
 */
export function maybeOfferTrackB(input: {
  consumerId: string;
  card: ConfirmationCard;
  finding?: Finding | null;
}): TrackBOffer | null {
  const trigger = trackBTriggerFor(input.card, input.finding);
  if (!trigger) return null;
  const existing = listTrackBOffers().find((o) => o.cardId === input.card.id);
  if (existing) return existing;
  offerCounter += 1;
  const offer: TrackBOffer = {
    id: `tbo-${offerCounter.toString(16).padStart(8, "0")}`,
    consumerId: input.consumerId,
    cardId: input.card.id,
    findingId: input.card.findingId,
    trigger,
    offeredAt: new Date().toISOString(),
    choice: "pending",
    choiceAt: null,
  };
  saveTrackBOffer(offer);
  return offer;
}

/** Record the consumer's accept/decline choice on an offer. */
export function recordTrackBChoice(
  offerId: string,
  choice: "accepted" | "declined",
): { ok: true; offer: TrackBOffer } | { ok: false; reason: string } {
  const offer = getTrackBOffer(offerId);
  if (!offer) return { ok: false, reason: `No Track B offer exists with id "${offerId}".` };
  if (offer.choice !== "pending") {
    return { ok: false, reason: `Offer ${offerId} already has a recorded choice (${offer.choice}).` };
  }
  const updated: TrackBOffer = { ...offer, choice, choiceAt: new Date().toISOString() };
  saveTrackBOffer(updated);
  return { ok: true, offer: updated };
}
