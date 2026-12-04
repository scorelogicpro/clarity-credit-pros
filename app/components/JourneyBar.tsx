"use client";

/**
 * Persistent progress bar for consumer pages: Upload → Analyze →
 * Review → Approve → Generate → Send → Track. State comes from
 * /api/journey (real records only), so leaving and coming back never
 * loses progress and nothing is shown as done that isn't.
 */
import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { readStoredOnboardingSessionId } from "@/lib/command-center/session";
import type { Journey, JourneyStageId } from "@/lib/journey/stages";
import { track } from "@/lib/analytics/posthog";

/** Funnel event per stage, fired once per browser when the record
 *  that completes the stage first exists — never from a click. */
const STAGE_EVENT: Record<JourneyStageId, string> = {
  upload: "report_uploaded",
  analyze: "analysis_completed",
  review: "findings_reviewed",
  approve: "approval_completed",
  generate: "letters_generated",
  execute: "letters_sent",
  track: "response_tracked",
};
const SEEN_KEY = "ce_journey_seen";

function reportStageEvents(journey: Journey): void {
  let seen: string[] = [];
  try {
    seen = JSON.parse(window.localStorage.getItem(SEEN_KEY) ?? "[]");
  } catch {
    seen = [];
  }
  const fresh = journey.stages.filter((s) => s.status === "done" && !seen.includes(s.id));
  if (!fresh.length) return;
  for (const s of fresh) track(STAGE_EVENT[s.id], { stage: s.id, completed: journey.completed });
  try {
    window.localStorage.setItem(SEEN_KEY, JSON.stringify([...seen, ...fresh.map((s) => s.id)]));
  } catch {
    /* storage unavailable: events may repeat on a later visit */
  }
}

/** Pages that only report funnel events (they have their own stepper). */
const TRACK_ONLY = ["/onboarding"];
const SHOW_ON = ["/command-center", "/documents", "/tracking", "/audit", "/game-plan", "/messages", "/freeze", "/identity-protection", "/regulatory", "/consents-settings"];

export default function JourneyBar() {
  const pathname = usePathname() ?? "/";
  const [journey, setJourney] = useState<Journey | null>(null);
  const visible = SHOW_ON.some((p) => pathname === p || pathname.startsWith(`${p}/`));
  const trackOnly = TRACK_ONLY.some((p) => pathname === p || pathname.startsWith(`${p}/`));

  useEffect(() => {
    if (!visible && !trackOnly) return;
    const id = readStoredOnboardingSessionId();
    if (!id) {
      setJourney(null);
      return;
    }
    let live = true;
    fetch(`/api/journey?sessionId=${encodeURIComponent(id)}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (live && d?.stages) {
          setJourney(d as Journey);
          reportStageEvents(d as Journey);
        }
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [pathname, visible, trackOnly]);

  if (!visible || !journey) return null;
  const cur = journey.stages.find((s) => s.status === "current");
  const pct = Math.round((journey.completed / journey.total) * 100);

  return (
    <section className="ce-journey" aria-label="Your progress">
      <div className="ce-journey__inner">
        <div className="ce-journey__top">
          <p className="ce-journey__status">
            {cur ? (
              <>
                <span className="ce-journey__step">
                  Step {journey.stages.indexOf(cur) + 1} of {journey.total}
                </span>
                <strong>{cur.label}</strong>
                <span className="ce-journey__desc">{cur.description}</span>
              </>
            ) : (
              <strong>All steps done — keep logging responses as they arrive.</strong>
            )}
          </p>
          {/* Command Center leads with its own next best action — one
              primary action per page. */}
          {cur && !pathname.startsWith(cur.href.split("?")[0]) && pathname !== "/command-center" && (
            <Link href={cur.href} className="ce-journey__cta">
              Continue
            </Link>
          )}
        </div>
        <ol className="ce-journey__track" aria-label={`${journey.completed} of ${journey.total} steps complete`}>
          {journey.stages.map((s) => (
            <li key={s.id} className={`is-${s.status}`} aria-current={s.status === "current" ? "step" : undefined}>
              <span className="ce-journey__dot" aria-hidden="true">
                {s.status === "done" ? "✓" : ""}
              </span>
              <span className="ce-journey__label">{s.label}</span>
              <span className="sr-only">{s.status === "done" ? " (done)" : s.status === "current" ? " (current step)" : " (not started)"}</span>
            </li>
          ))}
        </ol>
        <div className="ce-journey__bar" aria-hidden="true">
          <span style={{ width: `${pct}%` }} />
        </div>
      </div>
    </section>
  );
}
