"use client";

import { useState } from "react";
import { track } from "@/lib/analytics/posthog";
import { BUREAUS, COMPARE_FIELDS, FIELD_BY_ID, SAMPLE_ACCOUNTS, type Bureau, type FieldId, type SampleAccount } from "@/lib/cinematic/data";
import { StartCta } from "./shared";

const STEPS = ["Ingest", "Extract", "Compare", "Review", "Issues", "Explain", "Results"] as const;
const STEP_COPY: Record<(typeof STEPS)[number], string> = {
  Ingest: "A sample report enters the system and is read page by page.",
  Extract: "Every reporting field is pulled out into structured data. Switch bureaus to see each one's version.",
  Compare: "The same fields, side by side across Equifax, Experian and TransUnion.",
  Review: "Fields that differ or are missing light up. Matching fields stay quiet.",
  Issues: "Each difference becomes a potential issue to review — not a conclusion.",
  Explain: "Tap any highlighted field to see what it means and why it may warrant a closer look.",
  Results: "Everything organized into one structured summary for this account.",
};

export function cellState(acct: SampleAccount, f: FieldId, b: Bureau): "match" | "diff" | "missing" {
  const v = acct.values[f][b];
  if (v === null) return "missing";
  const all = BUREAUS.map((x) => acct.values[f][x.id]);
  return new Set(all).size > 1 ? "diff" : "match";
}

export function History({ code }: { code: string }) {
  return (
    <span className="cx-hist" aria-label={code.includes("1") ? "Payment history with one 30-day late" : "Payment history"}>
      {Array.from(code.slice(0, 24)).map((c, i) => (
        <i key={i} className={c === "1" ? "l1" : c === "–" ? "nd" : ""} />
      ))}
    </span>
  );
}

export function display(acct: SampleAccount, f: FieldId, b: Bureau) {
  const v = acct.values[f][b];
  if (v === null) return "Not reported";
  if (f === "paymentHistory") return <History code={v} />;
  return v;
}

export default function Simulator() {
  const [acctId, setAcctId] = useState(SAMPLE_ACCOUNTS[0].id);
  const [step, setStep] = useState(0);
  const [bureau, setBureau] = useState<Bureau>("equifax");
  const [field, setField] = useState<FieldId | null>(null);
  const acct = SAMPLE_ACCOUNTS.find((a) => a.id === acctId)!;
  const flagged = (Object.keys(acct.flags) as FieldId[]).filter((f) => COMPARE_FIELDS.includes(f));
  const name = STEPS[step];

  const go = (n: number) => {
    const s = Math.max(0, Math.min(STEPS.length - 1, n));
    setStep(s);
    if (STEPS[s] === "Explain" && !field) setField(flagged[0] ?? null);
    track("simulator_step", { step: STEPS[s], account: acctId });
  };
  const pickAccount = (id: string) => {
    setAcctId(id);
    setField(null);
    track("simulator_account", { account: id });
  };
  const pickField = (f: FieldId) => {
    setField(f);
    if (STEPS[step] !== "Explain") setStep(STEPS.indexOf("Explain"));
    track("simulator_field", { field: f, account: acctId });
  };

  const showStates = step >= 3;

  return (
    <div className="cx-panel cx-sim">
      <div className="cx-sim__top">
        <div className="cx-chips" role="group" aria-label="Choose a sample account">
          {SAMPLE_ACCOUNTS.map((a) => (
            <button key={a.id} type="button" className="cx-chip" aria-pressed={a.id === acctId} onClick={() => pickAccount(a.id)}>
              {a.kind.split(" (")[0]} {a.mask}
            </button>
          ))}
        </div>
        <span className="cx-sample">Sample data — not your report</span>
      </div>

      <ol className="cx-steps" aria-label="Demonstration steps">
        {STEPS.map((s, i) => (
          <li key={s}>
            <button type="button" className={i < step ? "is-done" : undefined} aria-current={i === step ? "step" : undefined} onClick={() => go(i)}>
              <span>{i + 1}</span>
              {s}
            </button>
          </li>
        ))}
      </ol>

      <div className="cx-sim__stage" aria-live="polite">
        {name === "Ingest" && (
          <div className="cx-doc" key={`ingest-${acctId}`}>
            <div className="cx-paper" aria-hidden="true">
              <div className="cx-paper__scan" />
              <b style={{ color: "var(--silver)", fontFamily: "var(--display)" }}>Sample credit report</b>
              {Array.from({ length: 11 }).map((_, i) => (
                <div key={i} className="cx-paper__line" style={{ width: `${55 + ((i * 37) % 45)}%` }} />
              ))}
            </div>
            <dl className="cx-kv">
              {[
                ["File", "sample-equifax-report.pdf"],
                ["Pages", "14"],
                ["Accounts found", "3 (sample)"],
                ["This account", `${acct.name} ${acct.mask}`],
                ["Type", acct.kind],
              ].map(([k, v], i) => (
                <div key={k} style={{ ["--i" as string]: i }}>
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
          </div>
        )}

        {name === "Extract" && (
          <div key={`extract-${acctId}-${bureau}`}>
            <div className="cx-chips" role="tablist" aria-label="Bureau" style={{ marginBottom: 14 }}>
              {BUREAUS.map((b) => (
                <button key={b.id} type="button" role="tab" className="cx-chip" aria-selected={b.id === bureau} onClick={() => setBureau(b.id)}>
                  {b.name}
                </button>
              ))}
            </div>
            <dl className="cx-kv" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", display: "grid" }}>
              {COMPARE_FIELDS.map((f, i) => (
                <div key={f} style={{ ["--i" as string]: i }}>
                  <dt>{FIELD_BY_ID[f].label}</dt>
                  <dd>{display(acct, f, bureau)}</dd>
                </div>
              ))}
            </dl>
          </div>
        )}

        {(name === "Compare" || name === "Review" || name === "Explain") && (
          <div key={`grid-${acctId}-${name}`}>
            <div className="cx-scroll-x">
              <table className="cx-grid">
                <caption className="sr-only">
                  {acct.name} — sample fields compared across three bureaus
                </caption>
                <thead>
                  <tr>
                    <th scope="col">Field</th>
                    {BUREAUS.map((b) => (
                      <th key={b.id} scope="col">
                        {b.name}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {COMPARE_FIELDS.map((f) => (
                    <tr key={f}>
                      <td>{FIELD_BY_ID[f].label}</td>
                      {BUREAUS.map((b) => {
                        const st = cellState(acct, f, b.id);
                        return (
                          <td key={b.id}>
                            <button
                              type="button"
                              className={`cx-cell${showStates ? ` is-${st}` : ""}`}
                              aria-pressed={field === f && name === "Explain"}
                              aria-label={`${FIELD_BY_ID[f].label}, ${b.name}: ${acct.values[f][b.id] ?? "not reported"}${showStates && st !== "match" ? " — differs" : ""}`}
                              onClick={() => pickField(f)}
                            >
                              {display(acct, f, b.id)}
                            </button>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {showStates && (
              <ul className="cx-legend">
                <li>
                  <i /> Matches
                </li>
                <li>
                  <i className="d" /> Differs
                </li>
                <li>
                  <i className="m" /> Not reported
                </li>
              </ul>
            )}
            {name === "Explain" && field && (
              <div className="cx-explain" key={field}>
                <h4>{FIELD_BY_ID[field].label}</h4>
                <p>{FIELD_BY_ID[field].means}</p>
                <p>
                  <b style={{ color: "var(--silver)" }}>Why it may warrant review: </b>
                  {FIELD_BY_ID[field].matters}
                </p>
                {acct.flags[field] && <p className="is-note">In this sample: {acct.flags[field]}</p>}
              </div>
            )}
          </div>
        )}

        {name === "Issues" && (
          <ul className="cx-findings" key={`issues-${acctId}`}>
            {flagged.map((f, i) => (
              <li key={f} style={{ ["--i" as string]: i }}>
                <em>{i + 1}</em>
                <div>
                  <b>{FIELD_BY_ID[f].label}</b>
                  <span>{acct.flags[f]}</span>
                </div>
              </li>
            ))}
          </ul>
        )}

        {name === "Results" && (
          <div className="cx-doc" key={`results-${acctId}`}>
            <dl className="cx-kv">
              {[
                ["Account", `${acct.name} ${acct.mask}`],
                ["Bureaus compared", "Equifax · Experian · TransUnion"],
                ["Fields compared", `${COMPARE_FIELDS.length * 3}`],
                ["Potential issues", `${flagged.length}`],
                ["Next", "Confirm the facts, then review a draft letter"],
              ].map(([k, v], i) => (
                <div key={k} style={{ ["--i" as string]: i }}>
                  <dt>{k}</dt>
                  <dd>{v}</dd>
                </div>
              ))}
            </dl>
            <ul className="cx-findings">
              {flagged.map((f, i) => (
                <li key={f} style={{ ["--i" as string]: i }}>
                  <em>{i + 1}</em>
                  <div>
                    <b>{FIELD_BY_ID[f].label}</b>
                    <span>Compare against: {FIELD_BY_ID[f].documents}</span>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      <div className="cx-sim__foot">
        <p>{STEP_COPY[name]}</p>
        <div className="cx-chips">
          <button type="button" className="cx-chip" onClick={() => go(step - 1)} disabled={step === 0}>
            Back
          </button>
          {step < STEPS.length - 1 ? (
            <button type="button" className="cx-chip cx-chip--on" onClick={() => go(step + 1)}>
              Next: {STEPS[step + 1]}
            </button>
          ) : (
            <StartCta location="simulator" small label="Run it on my reports" />
          )}
        </div>
      </div>
    </div>
  );
}
