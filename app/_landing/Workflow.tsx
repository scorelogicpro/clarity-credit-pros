"use client";

import { useEffect, useRef, useState } from "react";
import { track } from "@/lib/analytics/posthog";
import { WORKFLOW } from "@/lib/cinematic/data";
import { useReducedMotion } from "./shared";

/** Steps through the stages on its own while on screen, until the
 *  visitor picks one; then it's theirs to drive. */
export default function Workflow() {
  const [i, setI] = useState(0);
  const [manual, setManual] = useState(false);
  const [fill, setFill] = useState(0);
  const list = useRef<HTMLOListElement>(null);
  const reduced = useReducedMotion();

  useEffect(() => {
    const el = list.current;
    if (!el || manual || reduced) return;
    let timer = 0;
    const io = new IntersectionObserver(([e]) => {
      window.clearInterval(timer);
      if (e.isIntersecting) timer = window.setInterval(() => setI((n) => (n + 1) % WORKFLOW.length), 3200);
    }, { threshold: 0.4 });
    io.observe(el);
    return () => {
      io.disconnect();
      window.clearInterval(timer);
    };
  }, [manual, reduced]);

  useEffect(() => {
    const el = list.current;
    if (!el) return;
    const btn = el.querySelectorAll<HTMLElement>("li button")[i];
    if (btn) setFill(btn.offsetTop + btn.offsetHeight / 2 - 18);
  }, [i]);

  const s = WORKFLOW[i];
  return (
    <div className="cx-flow">
      <div style={{ position: "relative" }}>
      <span className="cx-flow__fill" style={{ height: fill }} aria-hidden="true" />
      <ol className="cx-flow__list" ref={list} aria-label="The Clarity Credit Pros workflow">
        {WORKFLOW.map((w, n) => (
          <li key={w.n}>
            <button
              type="button"
              className={n < i ? "is-past" : undefined}
              aria-pressed={n === i}
              onClick={() => {
                setI(n);
                setManual(true);
                track("workflow_stage", { stage: w.n });
              }}
            >
              <i>{String(w.n).padStart(2, "0")}</i>
              {w.title}
              {w.you && <em>You</em>}
            </button>
          </li>
        ))}
      </ol>
      </div>
      <div className="cx-panel cx-flow__detail" aria-live="polite">
        <div key={s.n} style={{ animation: "cx-in .5s var(--ease) both" }}>
          <div className="cx-big" aria-hidden="true">
            {String(s.n).padStart(2, "0")}
          </div>
          <h3 className="cx-h3">{s.title}</h3>
          <p>{s.body}</p>
          <p className="cx-fine">{s.you ? "This step is yours — the platform waits for you." : "This step runs on its own; you see the results."}</p>
        </div>
      </div>
    </div>
  );
}
