"use client";

import { useLayoutEffect, useRef, useState } from "react";
import { track } from "@/lib/analytics/posthog";
import { BUREAUS, COMPARE_FIELDS, FIELD_BY_ID, SAMPLE_ACCOUNTS, type FieldId } from "@/lib/cinematic/data";
import { cellState, display } from "./Simulator";

export default function Chamber() {
  const [acctId, setAcctId] = useState(SAMPLE_ACCOUNTS[2].id);
  const [field, setField] = useState<FieldId | null>(null);
  const acct = SAMPLE_ACCOUNTS.find((a) => a.id === acctId)!;
  const cols = useRef<HTMLDivElement>(null);
  const [wires, setWires] = useState<{ d: string; diff: boolean }[]>([]);

  useLayoutEffect(() => {
    const el = cols.current;
    if (!el) return;
    const measure = () => {
      const panes = Array.from(el.querySelectorAll<HTMLElement>(".cx-bureau"));
      const out: { d: string; diff: boolean }[] = [];
      for (let p = 0; p < panes.length - 1; p++) {
        const a = panes[p].querySelectorAll<HTMLElement>(".cx-cell");
        const b = panes[p + 1].querySelectorAll<HTMLElement>(".cx-cell");
        a.forEach((ca, i) => {
          const cb = b[i];
          if (!cb) return;
          const x1 = panes[p].offsetLeft + ca.offsetLeft + ca.offsetWidth;
          const y1 = panes[p].offsetTop + ca.offsetTop + ca.offsetHeight / 2;
          const x2 = panes[p + 1].offsetLeft + cb.offsetLeft;
          const y2 = panes[p + 1].offsetTop + cb.offsetTop + cb.offsetHeight / 2;
          const mx = (x1 + x2) / 2;
          out.push({ d: `M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`, diff: ca.dataset.state !== "match" || cb.dataset.state !== "match" });
        });
      }
      setWires(out);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [acctId]);

  const pick = (f: FieldId) => {
    setField(f);
    track("chamber_field", { field: f, account: acctId });
  };

  return (
    <div className="cx-panel cx-chamber">
      <div className="cx-sim__top">
        <div className="cx-chips" role="group" aria-label="Choose a sample account">
          {SAMPLE_ACCOUNTS.map((a) => (
            <button
              key={a.id}
              type="button"
              className="cx-chip"
              aria-pressed={a.id === acctId}
              onClick={() => {
                setAcctId(a.id);
                setField(null);
                track("chamber_account", { account: a.id });
              }}
            >
              {a.name.replace("SAMPLE ", "")} {a.mask}
            </button>
          ))}
        </div>
        <span className="cx-sample">Sample data</span>
      </div>

      <div className="cx-chamber__cols" ref={cols} key={acctId}>
        <svg className="cx-wires" aria-hidden="true">
          {wires.map((w, i) => (
            <path key={i} d={w.d} className={w.diff ? "is-diff" : undefined} />
          ))}
        </svg>
        {BUREAUS.map((b) => (
          <div className="cx-bureau" key={b.id}>
            <p className="cx-bureau__name">{b.name}</p>
            {COMPARE_FIELDS.map((f) => {
              const st = cellState(acct, f, b.id);
              return (
                <button
                  key={f}
                  type="button"
                  data-state={st}
                  className={`cx-cell is-${st}`}
                  aria-pressed={field === f}
                  aria-label={`${FIELD_BY_ID[f].label}, ${b.name}: ${acct.values[f][b.id] ?? "not reported"}${st !== "match" ? " — differs from another bureau" : ""}`}
                  onClick={() => pick(f)}
                >
                  <small>{FIELD_BY_ID[f].label}</small>
                  {display(acct, f, b.id)}
                </button>
              );
            })}
          </div>
        ))}
      </div>

      <ul className="cx-legend">
        <li>
          <i /> Matches across bureaus
        </li>
        <li>
          <i className="d" /> Different balance, status, date or history
        </li>
        <li>
          <i className="m" /> Missing on a bureau
        </li>
      </ul>

      <div aria-live="polite">
        {field ? (
          <div className="cx-explain" key={field}>
            <h4>{FIELD_BY_ID[field].label}</h4>
            <p>{FIELD_BY_ID[field].means}</p>
            <p>
              <b style={{ color: "var(--silver)" }}>Why it matters: </b>
              {FIELD_BY_ID[field].matters}
            </p>
            {acct.flags[field] ? (
              <p className="is-note">In this sample: {acct.flags[field]} A difference is a reason to look closer, not proof of an error.</p>
            ) : (
              <p>In this sample, all three bureaus agree on this field.</p>
            )}
          </div>
        ) : (
          <p className="cx-body" style={{ marginTop: 14 }}>
            Select any field to see what it means and why it matters.
          </p>
        )}
      </div>
    </div>
  );
}
