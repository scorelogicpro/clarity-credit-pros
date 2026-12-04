"use client";

import { useState } from "react";
import { track } from "@/lib/analytics/posthog";
import { TOPICS } from "@/lib/cinematic/data";
import { StartCta } from "./shared";

/** No personal details asked; the choice only changes what's shown. */
export default function Examine() {
  const [id, setId] = useState<string | null>(null);
  const t = TOPICS.find((x) => x.id === id) ?? null;
  return (
    <div className="cx-examine">
      <div className="cx-topics" role="group" aria-label="Topics">
        {TOPICS.map((x) => (
          <button
            key={x.id}
            type="button"
            className="cx-chip"
            aria-pressed={x.id === id}
            onClick={() => {
              setId(x.id);
              track("examine_topic", { topic: x.id });
            }}
          >
            {x.label}
          </button>
        ))}
      </div>
      <div className="cx-panel cx-topic-answer" aria-live="polite">
        {t ? (
          <div key={t.id} style={{ animation: "cx-in .5s var(--ease) both" }}>
            <h3>{t.question}</h3>
            <dl>
              <div>
                <dt>What to look at</dt>
                <dd>{t.look}</dd>
              </div>
              <div>
                <dt>How Clarity Credit Pros helps</dt>
                <dd>{t.helps}</dd>
              </div>
            </dl>
            <div className="cx-actions" style={{ marginTop: 22 }}>
              <StartCta location={`examine:${t.id}`} small />
              <a className="cx-btn cx-btn--ghost cx-btn--sm" href={t.anchor}>
                {t.anchorLabel}
              </a>
            </div>
          </div>
        ) : (
          <>
            <h3>Pick a topic to start.</h3>
            <p className="cx-body" style={{ marginTop: 12 }}>
              Each one shows what to look at on your reports and how the platform helps — no personal details needed.
            </p>
          </>
        )}
      </div>
    </div>
  );
}
