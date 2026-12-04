"use client";

/**
 * Preview of the real Command Center with sample data. Every tab maps to
 * something the app does today (audit cards, confirmation questions,
 * identity documents, drafted letters, approval, 30-day tracking).
 */
import { useState } from "react";
import { track } from "@/lib/analytics/posthog";
import { BUREAUS, COMPARE_FIELDS, SAMPLE_ACCOUNTS } from "@/lib/cinematic/data";

const TABS = ["Overview", "Accounts", "Analysis", "Evidence", "Letters", "Approvals", "History"] as const;
type Tab = (typeof TABS)[number];

const issues = SAMPLE_ACCOUNTS.reduce((n, a) => n + Object.keys(a.flags).length, 0);

function Overview() {
  return (
    <div>
      <div className="cx-kpis">
        <div className="cx-kpi">
          <small>Accounts</small>
          <b>{SAMPLE_ACCOUNTS.length}</b>
        </div>
        <div className="cx-kpi">
          <small>Fields compared</small>
          <b>{SAMPLE_ACCOUNTS.length * COMPARE_FIELDS.length * 3}</b>
        </div>
        <div className="cx-kpi">
          <small>Potential issues</small>
          <b className="is-amber">{issues}</b>
        </div>
        <div className="cx-kpi">
          <small>Days left on clock</small>
          <b>18</b>
        </div>
      </div>
      <div className="cx-bars">
        {BUREAUS.map((b, i) => {
          const n = SAMPLE_ACCOUNTS.filter((a) => COMPARE_FIELDS.some((f) => a.values[f][b.id] !== null)).length;
          const d = [5, 3, 6][i];
          return (
            <div key={b.id}>
              <div className="cx-bar">
                <span>{b.name}</span>
                <div>
                  <i style={{ width: `${(n / 3) * 100}%`, animationDelay: `${i * 0.1}s` }} />
                </div>
                <b>{n}</b>
              </div>
              <div className="cx-bar" style={{ marginTop: 6 }}>
                <span style={{ color: "var(--muted)", fontSize: 12 }}>differs</span>
                <div>
                  <i className="is-amber" style={{ width: `${(d / 12) * 100}%`, animationDelay: `${0.2 + i * 0.1}s` }} />
                </div>
                <b>{d}</b>
              </div>
            </div>
          );
        })}
      </div>
      <div className="cx-explain" style={{ marginTop: 18 }}>
        <h4>Next best action</h4>
        <p>Answer 2 questions on SAMPLE AUTO FINANCE so its letter can be drafted.</p>
      </div>
    </div>
  );
}

function Accounts() {
  return (
    <div className="cx-scroll-x">
      <table className="cx-table">
        <thead>
          <tr>
            <th>Account</th>
            <th>Type</th>
            <th>Bureaus</th>
            <th>Consistency</th>
          </tr>
        </thead>
        <tbody>
          {SAMPLE_ACCOUNTS.map((a) => (
            <tr key={a.id}>
              <td>
                <b>{a.name}</b> {a.mask}
              </td>
              <td>{a.kind.split(" (")[0]}</td>
              <td>3 of 3</td>
              <td>
                <span className="cx-pill cx-pill--warn">{Object.keys(a.flags).length} to review</span>
              </td>
            </tr>
          ))}
          <tr>
            <td>
              <b>SAMPLE MORTGAGE CO</b> ••••3333
            </td>
            <td>Mortgage</td>
            <td>3 of 3</td>
            <td>
              <span className="cx-pill cx-pill--ok">Consistent</span>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
  );
}

function Analysis() {
  const rows: [string, number, number][] = [
    ["Status", 9, 1],
    ["Balances", 9, 2],
    ["Limits", 3, 1],
    ["Dates", 18, 4],
    ["History", 9, 1],
  ];
  return (
    <div>
      <p className="cx-body" style={{ marginBottom: 14 }}>
        Data consistency by field group, across all sample accounts.
      </p>
      <div className="cx-bars">
        {rows.map(([k, total, diff], i) => (
          <div className="cx-bar" key={k}>
            <span>{k}</span>
            <div style={{ display: "flex" }}>
              <i style={{ width: `${((total - diff) / total) * 100}%`, borderRadius: "999px 0 0 999px", animationDelay: `${i * 0.08}s` }} />
              <i className="is-amber" style={{ width: `${(diff / total) * 100}%`, borderRadius: "0 999px 999px 0", animationDelay: `${0.3 + i * 0.08}s` }} />
            </div>
            <b>{diff}</b>
          </div>
        ))}
      </div>
      <ul className="cx-legend">
        <li>
          <i /> Consistent
        </li>
        <li>
          <i className="d" /> Differs across bureaus
        </li>
      </ul>
    </div>
  );
}

function Evidence() {
  return (
    <ul className="cx-approve">
      <li>
        Photo ID <span className="cx-pill cx-pill--ok">On file</span>
      </li>
      <li>
        Proof of address <span className="cx-pill cx-pill--ok">On file</span>
      </li>
      <li>
        Statement, 08/2026 — attached to Balance (SAMPLE AUTO FINANCE) <span className="cx-pill cx-pill--ok">Attached</span>
      </li>
      <li>
        Original creditor statement — for First delinquency date (SAMPLE COLLECTION AGENCY) <span className="cx-pill cx-pill--wait">Optional</span>
      </li>
    </ul>
  );
}

function Letters() {
  return (
    <div className="cx-letter">
      <p style={{ fontFamily: "Inter, sans-serif", fontSize: 12, color: "#5b6576" }}>Draft · TransUnion · SAMPLE COLLECTION AGENCY ••••2222</p>
      <p>
        I am submitting this dispute on my own behalf. It is based on my personal review of my consumer report and the account-specific facts and documents described in this letter. The specific item I dispute is{" "}
        <mark>SAMPLE COLLECTION AGENCY ••••2222, Date of First Delinquency</mark>. The report states <mark>11/2021</mark>; I believe that is inaccurate because{" "}
        <mark>Equifax and Experian report 03/2021 for the same account</mark>…
      </p>
      <p>Please conduct a reasonable reinvestigation under 15 U.S.C. § 1681i(a)…</p>
    </div>
  );
}

function Approvals() {
  return (
    <ul className="cx-approve">
      <li>
        Equifax — SAMPLE AUTO FINANCE <span className="cx-pill cx-pill--ok">Approved by you</span>
      </li>
      <li>
        TransUnion — SAMPLE COLLECTION AGENCY <span className="cx-pill cx-pill--wait">Waiting for your review</span>
      </li>
      <li>
        TransUnion — SAMPLE BANK CARD <span className="cx-pill cx-pill--wait">Waiting for your review</span>
      </li>
      <li style={{ border: 0, background: "none", padding: "6px 2px", color: "var(--muted)" }}>Nothing is sent until you approve it.</li>
    </ul>
  );
}

function History() {
  return (
    <ul className="cx-timeline">
      <li className="is-done">
        <b>Reports uploaded</b>Equifax, Experian, TransUnion
      </li>
      <li className="is-done">
        <b>Audit complete</b>
        {issues} potential issues across {SAMPLE_ACCOUNTS.length} accounts
      </li>
      <li className="is-done">
        <b>Letter approved and sent — Equifax</b>You recorded the date sent
      </li>
      <li>
        <b>30-day reinvestigation window</b>15 U.S.C. § 1681i(a)(1) — 18 days left
      </li>
      <li>
        <b>Log the bureau's response</b>When it arrives
      </li>
    </ul>
  );
}

const PANES: Record<Tab, () => JSX.Element> = { Overview, Accounts, Analysis, Evidence, Letters, Approvals, History };

export default function CommandPreview() {
  const [tab, setTab] = useState<Tab>("Overview");
  const Pane = PANES[tab];
  return (
    <div className="cx-panel cx-cmd">
      <div className="cx-cmd__bar">
        <i />
        <i />
        <i />
        <span>Command Center</span>
        <span className="cx-sample">Preview · sample data</span>
      </div>
      <div className="cx-cmd__body">
        <div className="cx-cmd__nav" role="tablist" aria-label="Command Center sections">
          {TABS.map((t) => (
            <button
              key={t}
              type="button"
              role="tab"
              aria-selected={t === tab}
              aria-controls="cx-cmd-pane"
              onClick={() => {
                setTab(t);
                track("command_preview_tab", { tab: t });
              }}
            >
              <i />
              {t}
            </button>
          ))}
        </div>
        <div className="cx-cmd__pane" id="cx-cmd-pane" role="tabpanel" aria-label={tab}>
          <div key={tab}>
            <Pane />
          </div>
        </div>
      </div>
    </div>
  );
}
