"use client";

/**
 * CREDIT REPORT FORENSIC COMPLIANCE AUDIT — the v2.0 FINAL REPORT
 * FORMAT (sections 1–10), rendered from buildV2ReportView.
 */
import { useState } from "react";
import type { V2ReportView } from "@/lib/audit/forensic-v2/report";

function Section({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <section className="mt-6 rounded-[28px] glass-panel p-4">
      <h3 className="text-lg font-semibold">
        {n}. {title}
      </h3>
      <div className="mt-2 text-sm">{children}</div>
    </section>
  );
}

const probClass: Record<string, string> = {
  "Near Certain": "text-emerald-500",
  High: "text-emerald-400",
  Moderate: "text-amber-500",
  Low: "text-chrome",
};

export function ForensicV2Report({ view, consumer }: { view: V2ReportView; consumer?: string | null }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <div className="mt-10">
      <h2 className="text-2xl font-bold">Credit Report Forensic Compliance Audit</h2>
      <p className="mt-1 text-sm text-chrome">
        {consumer ? `Consumer: ${consumer} | ` : ""}Reports: {view.consumerReports} | Audit date: {view.auditDate} | Forensic Auditor v2.0
      </p>

      <Section n={1} title="Executive summary">
        <p className="text-3xl font-bold">
          Overall Risk Score: {view.riskScore}
          <span className="text-base font-normal text-chrome"> / 100</span>
        </p>
        <p className="mt-1 text-xs text-chrome">{view.riskArithmetic}</p>
        <p className="mt-3">
          Total findings: <strong>{view.totals.all}</strong> | Near Certain: {view.totals.nearCertain} | High: {view.totals.high} | Moderate: {view.totals.moderate} | Low: {view.totals.low}
        </p>
        <p className="mt-1">
          By law: Metro 2 {view.byLaw.metro2} | FCRA {view.byLaw.fcra} | FACTA/§605B {view.byLaw.facta605b} | ECOA {view.byLaw.ecoa} | FDCPA/Reg F {view.byLaw.fdcpaRegF}
        </p>
        <p className="mt-1">Furnisher liability exposure: {view.furnisherExposure}</p>
        <p className="mt-1">Bureau liability exposure: {view.bureauExposure}</p>
        <p className="mt-1">
          Projected removals — Cycle 1: {view.projected.cycle1} item(s) | Cycles 2–3: {view.projected.later} item(s)
        </p>
        {(view.quality.failedScopes.length > 0 || view.quality.downgraded > 0 || view.quality.dropped > 0) && (
          <p className="mt-2 text-xs text-amber-500">
            Evidence check: {view.quality.downgraded} finding(s) downgraded to CONSUMER-ASSERTED because a reported value could not be matched to the report; {view.quality.dropped} malformed finding(s) removed.
            {view.quality.failedScopes.length > 0 ? ` Not audited (retry the audit): ${view.quality.failedScopes.join("; ")}.` : ""}
          </p>
        )}
      </Section>

      <Section n={2} title="Fastest deletion opportunities (top 10, probability × severity ÷ days to result)">
        <ol className="list-decimal space-y-1 pl-5">
          {view.top10.map((f) => (
            <li key={f.findingCode + f.rank}>
              <strong>{f.account}</strong> ({f.bureaus.join(", ")}) — {f.violation}{" "}
              <span className={probClass[f.deletionProbability]}>{f.deletionProbability}</span> · severity {f.severityScore} · {f.fastestPath} · ~{f.daysToResult} days
            </li>
          ))}
        </ol>
      </Section>

      <Section n={3} title="Account-by-account matrix">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-white/20">
                <th className="py-1 pr-2">Account</th>
                <th className="pr-2">Bureau(s)</th>
                <th className="pr-2">Finding</th>
                <th className="pr-2">Evidence tier</th>
                <th className="pr-2">Law</th>
                <th className="pr-2">Severity</th>
                <th className="pr-2">Deletion probability</th>
                <th>Path</th>
              </tr>
            </thead>
            <tbody>
              {view.matrix.map((f) => (
                <tr key={f.findingCode + f.violation} className="border-b border-white/10 align-top">
                  <td className="py-1 pr-2">{f.account}</td>
                  <td className="pr-2">{f.bureaus.join(", ")}</td>
                  <td className="pr-2">{f.module}: {f.violation}</td>
                  <td className="pr-2">{f.evidenceTier}</td>
                  <td className="pr-2">{f.statutes.join("; ")}</td>
                  <td className="pr-2">{f.severityScore}</td>
                  <td className={`pr-2 ${probClass[f.deletionProbability]}`}>{f.deletionProbability}</td>
                  <td>{f.fastestPath}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <Section n={4} title="Debt chain map">
        {view.debtChains.length === 0 ? (
          <p>No multi-furnisher debt chains were identified.</p>
        ) : (
          <ul className="space-y-1">
            {view.debtChains.map((c) => (
              <li key={c.chainId}>
                <strong>{c.originalCreditor || c.chainId}</strong>:{" "}
                {c.members.map((m) => `${m.furnisher} (${m.bureau}, ${m.balance === null ? "balance not reported" : `$${m.balance.toLocaleString("en-US")}`}, ${m.status})`).join(" → ")}
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section n={5} title="Obsolescence calendar">
        {view.obsolescence.length === 0 ? (
          <p>No computed removal dates.</p>
        ) : (
          <ul className="space-y-1">
            {view.obsolescence.map((o, i) => (
              <li key={i}>
                {o.date} — {o.account} ({o.bureaus.join(", ")})
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section n={6} title="Detailed findings (ordered by severity)">
        <ul className="space-y-2">
          {view.matrix.map((f) => {
            const key = f.findingCode + f.violation;
            return (
              <li key={key} className="rounded-[20px] border border-white/15 p-3">
                <button type="button" className="w-full text-left" onClick={() => setOpen(open === key ? null : key)}>
                  <span className="font-mono text-xs text-chrome">{f.findingCode}</span>
                  <span className="block font-semibold">
                    {f.account} — {f.module} — {f.violation}
                  </span>
                </button>
                {open === key && (
                  <dl className="mt-2 grid gap-x-3 gap-y-1 text-xs sm:grid-cols-[12rem_1fr]">
                    <dt className="font-semibold">Evidence tier</dt><dd>{f.evidenceTier}</dd>
                    <dt className="font-semibold">Reported value(s)</dt><dd>{Object.entries(f.reportedValues).map(([b, v]) => `${b}: ${v}`).join(" · ")}</dd>
                    <dt className="font-semibold">Expected value</dt><dd>{f.expectedValue || "NOT PROVIDED"}</dd>
                    <dt className="font-semibold">Metro 2 field(s)</dt><dd>{f.metro2Fields.join(", ") || "—"}</dd>
                    <dt className="font-semibold">Statute(s)</dt><dd>{f.statutes.join("; ")}</dd>
                    <dt className="font-semibold">Private right of action</dt><dd>{f.privateRight ? "Yes" : "No: enforcement only"}</dd>
                    <dt className="font-semibold">Liable party</dt><dd>{f.liableParty}</dd>
                    <dt className="font-semibold">Severity</dt><dd>{f.severityScore} / 10</dd>
                    <dt className="font-semibold">Deletion probability</dt><dd>{f.deletionProbability} — {f.probabilityReason}</dd>
                    <dt className="font-semibold">Fastest path</dt><dd>{f.fastestPath}</dd>
                    <dt className="font-semibold">Dispute reason</dt><dd>{f.disputeReason}</dd>
                    <dt className="font-semibold">Documents required</dt><dd>{[...f.documentsRequired, ...f.documentsMissing.map((d) => `${d} (NOT PROVIDED)`)].join("; ") || "None"}</dd>
                    <dt className="font-semibold">Challenge strategy</dt><dd>{f.challengeStrategy}</dd>
                    <dt className="font-semibold">Damages exposure</dt><dd>{f.damagesExposure}</dd>
                    {f.obsolescenceDate && (<><dt className="font-semibold">Obsolescence date</dt><dd>{f.obsolescenceDate}</dd></>)}
                    {f.verificationNote && (<><dt className="font-semibold text-amber-500">Evidence check</dt><dd className="text-amber-500">{f.verificationNote}</dd></>)}
                  </dl>
                )}
              </li>
            );
          })}
        </ul>
      </Section>

      <Section n={7} title="No lawful dispute basis items">
        {view.noDisputeBasis.length === 0 ? (
          <p>None listed.</p>
        ) : (
          <ul className="space-y-1">
            {view.noDisputeBasis.map((n, i) => (
              <li key={i}>
                <strong>{n.account}</strong>{n.bureaus.length ? ` (${n.bureaus.join(", ")})` : ""}: {n.reason}
                {n.agingOffDate ? ` Ages off ${n.agingOffDate}.` : ""}
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section n={8} title="Documents to obtain (ranked by deletion leverage)">
        {view.documentsToObtain.length === 0 ? (
          <p>None.</p>
        ) : (
          <ol className="list-decimal space-y-1 pl-5">
            {view.documentsToObtain.map((d) => (
              <li key={d.document}>
                {d.document} — unlocks {d.unlocks} finding(s)
              </li>
            ))}
          </ol>
        )}
      </Section>

      <Section n={9} title="Dispute sequence">
        <ul className="space-y-2">
          {view.sequence.map((s) => (
            <li key={s.track}>
              <strong>{s.when} — {s.track}:</strong> {s.action}
              {s.items.length > 0 ? <span className="block text-xs text-chrome">{s.items.join("; ")}</span> : <span className="block text-xs text-chrome">No items on this track.</span>}
            </li>
          ))}
        </ul>
      </Section>

      <Section n={10} title="Estimated deletion probability">
        <p>
          Near Certain: {view.totals.nearCertain} | High: {view.totals.high} | Moderate: {view.totals.moderate} | Low: {view.totals.low}
        </p>
      </Section>
    </div>
  );
}
