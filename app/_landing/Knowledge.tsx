"use client";

import { useState } from "react";
import { track } from "@/lib/analytics/posthog";
import { FIELDS, FIELD_BY_ID, SAMPLE_ACCOUNTS, type FieldId } from "@/lib/cinematic/data";
import { History } from "./Simulator";

const ACCT = SAMPLE_ACCOUNTS[0];
const ORDER: FieldId[] = ["status", "accountType", "balance", "originalAmount", "creditLimit", "pastDue", "opened", "closed", "lastActivity", "dofd", "lastReported", "paymentHistory"];

export default function Knowledge() {
  const [f, setF] = useState<FieldId>("status");
  const info = FIELD_BY_ID[f];
  const pick = (id: FieldId) => {
    setF(id);
    track("knowledge_field", { field: id });
  };
  return (
    <div className="cx-know">
      <div className="cx-panel cx-report">
        <div className="cx-report__head">
          <b>
            {ACCT.name} {ACCT.mask}
          </b>
          <span className="cx-sample">Sample account · Equifax</span>
        </div>
        <div className="cx-report__rows" role="group" aria-label="Fields on a credit report account">
          {ORDER.map((id) => {
            const v = ACCT.values[id].equifax;
            return (
              <button key={id} type="button" className={`cx-rfield${id === "paymentHistory" ? " cx-rfield--wide" : ""}`} aria-pressed={f === id} onClick={() => pick(id)}>
                <small>{FIELD_BY_ID[id].label}</small>
                {id === "paymentHistory" && v ? <History code={v} /> : <b>{v ?? "Not reported"}</b>}
              </button>
            );
          })}
        </div>
      </div>
      <div className="cx-panel cx-facets" aria-live="polite">
        <h3 key={f} style={{ animation: "cx-in .45s var(--ease) both" }}>
          {info.label}
        </h3>
        <dl key={`${f}-dl`}>
          {(
            [
              ["What it means", info.means],
              ["Where it appears", info.where],
              ["Why accuracy matters", info.matters],
              ["What can be compared", info.compare],
              ["Documents that can help", info.documents],
            ] as const
          ).map(([k, v], i) => (
            <div key={k} style={{ animation: `cx-in .5s ${i * 0.05}s var(--ease) both` }}>
              <dt>
                <i>{i + 1}</i>
                {k}
              </dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
        <p className="cx-fine">{FIELDS.length} fields explained. Differences are reasons to look closer — not conclusions.</p>
      </div>
    </div>
  );
}
