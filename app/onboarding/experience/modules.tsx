"use client";

/**
 * Interactive modules for the signup experience (brief §5, §7).
 * Every sample is fictional and labelled; every tool described is one
 * the app has today.
 */
import { useMemo, useState } from "react";
import { BUREAUS, COMPARE_FIELDS, FIELD_BY_ID, SAMPLE_ACCOUNTS, type Bureau, type FieldId } from "@/lib/cinematic/data";
import { track } from "@/lib/analytics/posthog";
import CommandPreview from "@/app/_landing/CommandPreview";
import { StartScan } from "./ctas";

/* ── B. Three-bureau interactive cards ─────────────────────────── */
const ADDRESS: Record<Bureau, string> = {
  equifax: "Equifax Information Services LLC · P.O. Box 740256, Atlanta, GA 30374",
  experian: "Experian · P.O. Box 4500, Allen, TX 75013",
  transunion: "TransUnion LLC, Consumer Dispute Center · P.O. Box 2000, Chester, PA 19016",
};

export function BureauCards() {
  const [acctId, setAcctId] = useState(SAMPLE_ACCOUNTS[0].id);
  const [open, setOpen] = useState<Bureau | null>(null);
  const acct = SAMPLE_ACCOUNTS.find((a) => a.id === acctId)!;
  const diff = (f: FieldId) => new Set(BUREAUS.map((b) => acct.values[f][b.id] ?? "")).size > 1;
  const fields = COMPARE_FIELDS.filter((f) => f !== "paymentHistory");
  const diffs = fields.filter(diff);

  return (
    <div className="sx-bureaus">
      <div className="sx-chiprow" role="group" aria-label="Sample account">
        {SAMPLE_ACCOUNTS.map((a) => (
          <button
            key={a.id}
            type="button"
            className="sx-chip"
            aria-pressed={a.id === acctId}
            onClick={() => {
              setAcctId(a.id);
              track("module_engage", { module: "bureau-cards", action: "account", value: a.id });
            }}
          >
            {a.kind} {a.mask}
          </button>
        ))}
        <span className="sx-sample">Sample data</span>
      </div>
      <div className={`sx-bureaus__deck${open ? " has-open" : ""}`}>
        {BUREAUS.map((b) => {
          const isOpen = open === b.id;
          const mine = fields.filter((f) => diff(f));
          return (
            <article key={b.id} className={`sx-bureau${isOpen ? " is-open" : ""}`}>
              <button
                type="button"
                className="sx-bureau__face"
                aria-expanded={isOpen}
                onClick={() => {
                  setOpen(isOpen ? null : b.id);
                  track("module_engage", { module: "bureau-cards", action: "open", value: b.id });
                }}
              >
                <span className="sx-bureau__logo">{b.name}</span>
                <span className="sx-bureau__acct">
                  {acct.name.replace("SAMPLE ", "Sample ")} {acct.mask}
                </span>
                <span className="sx-bureau__count">
                  <b>{mine.length}</b> field{mine.length === 1 ? "" : "s"} differ from another bureau
                </span>
                <span className="sx-bureau__hint">{isOpen ? "Close" : "Open this report"}</span>
              </button>
              {isOpen && (
                <div className="sx-bureau__body">
                  <dl className="sx-bureau__fields">
                    {fields.map((f) => (
                      <div key={f} className={diff(f) ? "is-diff" : undefined}>
                        <dt>{FIELD_BY_ID[f].label}</dt>
                        <dd>{acct.values[f][b.id] ?? "Not reported"}</dd>
                      </div>
                    ))}
                  </dl>
                  <ol className="sx-bureau__flow">
                    <li>
                      <b>Read</b> — every field pulled from this {b.name} report.
                    </li>
                    <li>
                      <b>Compare</b> — matched to the same account on the other two bureaus.
                    </li>
                    <li>
                      <b>Flag</b> — {diffs.length ? `${diffs.map((f) => FIELD_BY_ID[f].label.toLowerCase()).join(", ")} differ.` : "no differences on this account."}
                    </li>
                    <li>
                      <b>Prepare</b> — a letter to {ADDRESS[b.id]}, waiting for your approval.
                    </li>
                  </ol>
                </div>
              )}
            </article>
          );
        })}
      </div>
    </div>
  );
}

/* ── C. Process simulator, nine steps ──────────────────────────── */
const STEPS: { title: string; who: "You" | "Software"; body: string; visual: string[] }[] = [
  { title: "Create your account", who: "You", body: "Email and a password — that's it. No card, no SSN, no credit pull.", visual: ["Email address", "Password · 10+ characters", "Open my free file"] },
  { title: "Upload your credit reports", who: "You", body: "PDFs, photos, Word or text files from annualcreditreport.com — the free official source. One file per bureau or one combined file, up to 25 MB each.", visual: ["equifax.pdf · read", "experian.pdf · read", "transunion.pdf · read"] },
  { title: "Add ID and proof of address", who: "You", body: "A photo ID and a recent utility bill or bank statement, added once. Letters carry them as enclosures, and they're stored encrypted (AES-256-GCM).", visual: ["Photo ID · on file", "Proof of address · on file"] },
  { title: "Analyze your reports", who: "Software", body: "Every account, inquiry and personal detail compared field by field across all three bureaus.", visual: ["Accounts compared", "Dates checked", "Payment grids aligned"] },
  { title: "Review potential inaccuracies", who: "You", body: "Each flagged item comes with a plain-English explanation and one short question. Your answers decide what gets disputed.", visual: ["Balance differs · confirm", "First delinquency date · confirm"] },
  { title: "Prepare dispute documentation", who: "Software", body: "Letters name the account and the exact field, carry your own statement, and cite 15 U.S.C. § 1681i(a). Evidence attaches to the finding it supports.", visual: ["Letter · Equifax", "Enclosures · ID, proof, statement"] },
  { title: "Approve and send", who: "You", body: "Nothing goes out until you approve it. Sign, then print and mail certified yourself, or use mail delivery with the postage shown before you send.", visual: ["Approved by you", "Sent · date recorded"] },
  { title: "Log the responses", who: "You", body: "When a bureau answers, record it. The response is checked against your original dispute — on time, written results, evidence considered, item still reported.", visual: ["Response received", "Checked against your dispute"] },
  { title: "Track follow-up actions", who: "Software", body: "Every bureau's 30-day clock (45 if you send more information) is tracked to the day, and the next step is laid out for each finding.", visual: ["Day 12 of 30", "Next step ready"] },
];

export function ProcessSimulator() {
  const [i, setI] = useState(0);
  const s = STEPS[i];
  const go = (n: number) => {
    setI(n);
    track("module_engage", { module: "process", action: "step", value: n + 1 });
  };
  return (
    <div className="sx-proc">
      <ol className="sx-proc__rail" aria-label="Nine steps">
        {STEPS.map((x, n) => (
          <li key={x.title}>
            <button type="button" aria-current={n === i ? "step" : undefined} className={n < i ? "is-past" : undefined} onClick={() => go(n)}>
              <span className="sx-proc__n">{n + 1}</span>
              <span className="sx-proc__t">{x.title}</span>
            </button>
          </li>
        ))}
      </ol>
      <div className="sx-proc__pane" key={i}>
        <div className="sx-proc__copy">
          <span className={`sx-who sx-who--${s.who.toLowerCase()}`}>{s.who === "You" ? "You do this" : "The software does this"}</span>
          <h3 className="sx-h3">
            {i + 1}. {s.title}
          </h3>
          <p>{s.body}</p>
          <div className="sx-proc__nav">
            <button type="button" className="sx-textbtn" disabled={i === 0} onClick={() => go(i - 1)}>
              Back
            </button>
            {i < STEPS.length - 1 ? (
              <button type="button" className="sx-textbtn is-strong" onClick={() => go(i + 1)}>
                Next: {STEPS[i + 1].title}
              </button>
            ) : (
              <StartScan from="process-end" small label="Start step 1 now" />
            )}
          </div>
        </div>
        <div className="sx-proc__visual" aria-hidden="true">
          {s.visual.map((v, n) => (
            <span key={v} className="sx-proc__chip" style={{ ["--n" as string]: n }}>
              <i />
              {v}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

/* ── D. The tools inside ───────────────────────────────────────── */
const TOOLS: { id: string; title: string; line: string; detail: string; where: string }[] = [
  { id: "analysis", title: "Credit report analysis", line: "Reads every account from your reports.", detail: "Your PDFs or photos are read into structured data: each account, inquiry, address and name variation, with every reporting field captured.", where: "Reports & Audit" },
  { id: "three", title: "Three-bureau organization", line: "One account, three versions, side by side.", detail: "The same account from Equifax, Experian and TransUnion lined up field by field, so a difference can't hide in a 40-page report.", where: "Reports & Audit" },
  { id: "discrepancy", title: "Potential discrepancy identification", line: "Flags what doesn't line up.", detail: "Differences in status, balances, dates and payment history are flagged and explained in plain English — a reason to look closer, never a verdict.", where: "Reports & Audit" },
  { id: "disputes", title: "Dispute preparation", line: "Letters built from the facts you confirm.", detail: "One letter per bureau per item, naming the account and the exact field, carrying your own statement and citing 15 U.S.C. § 1681i(a).", where: "Documents" },
  { id: "evidence", title: "Evidence management", line: "Your documents, attached where they matter.", detail: "Statements, payment confirmations and letters attach to the finding they support; ID and proof of address are added once and reused.", where: "Documents" },
  { id: "freeze", title: "Freeze-document preparation", line: "Freeze the secondary bureaus.", detail: "Freeze letters for the specialty consumer reporting companies that hold your data, with each agency's published address filled in.", where: "Freeze Center" },
  { id: "tracking", title: "Response tracking", line: "Every deadline, to the day.", detail: "Record the date sent and each bureau's 30-day reinvestigation clock is computed — 45 days when you add information during it.", where: "Tracking" },
  { id: "followup", title: "Follow-up workflows", line: "The next move, ready when you are.", detail: "A response is checked against your dispute and the next step is proposed per finding, including CFPB and regulator complaint drafts when they apply.", where: "Regulatory Center" },
  { id: "education", title: "Credit education", line: "Know what every field means.", detail: "A plain-language glossary and field-by-field explanations: what it means, where it appears, why accuracy matters, what documents help.", where: "Reports & Audit" },
  { id: "maintenance", title: "Maintenance & reminders", line: "Keep your file in order.", detail: "Upload new reports when they arrive and run the audit again; email reminders and digests keep deadlines and next steps in front of you.", where: "Command Center" },
];

export function ToolCards() {
  const [open, setOpen] = useState<string | null>(null);
  const t = TOOLS.find((x) => x.id === open) ?? null;
  return (
    <div className="sx-tools">
      <div className="sx-tools__grid">
        {TOOLS.map((x, n) => (
          <button
            key={x.id}
            type="button"
            className={`sx-tool${open === x.id ? " is-on" : ""}`}
            style={{ ["--n" as string]: n }}
            aria-expanded={open === x.id}
            aria-controls="sx-tool-detail"
            onClick={() => {
              setOpen(open === x.id ? null : x.id);
              track("module_engage", { module: "tools", action: "open", value: x.id });
            }}
          >
            <span className="sx-tool__n">{String(n + 1).padStart(2, "0")}</span>
            <span className="sx-tool__t">{x.title}</span>
            <span className="sx-tool__l">{x.line}</span>
          </button>
        ))}
      </div>
      <div id="sx-tool-detail" className={`sx-tools__detail${t ? " is-on" : ""}`} aria-live="polite">
        {t ? (
          <div key={t.id}>
            <h3 className="sx-h3">{t.title}</h3>
            <p>{t.detail}</p>
            <p className="sx-tools__where">
              In the app: <b>{t.where}</b>
            </p>
          </div>
        ) : (
          <p className="sx-muted">Select a tool to see what it does and where it lives in the app.</p>
        )}
      </div>
    </div>
  );
}

/* ── E. Searchable FAQ ─────────────────────────────────────────── */
const FAQS: { q: string; a: string; tag: "Basics" | "Security" | "Control" | "Results" }[] = [
  { tag: "Basics", q: "Is Clarity Credit Pros a credit repair company?", a: "No. It's self-service software. It doesn't negotiate with bureaus or creditors for you or act in your name. You review the findings, approve every letter and decide when anything is sent." },
  { tag: "Basics", q: "How does the platform work?", a: "Create an account, upload your three reports, and the audit compares every account field by field. You confirm the facts behind each flagged item, review the drafted letters, approve what you want sent, and track every bureau's response deadline." },
  { tag: "Basics", q: "Can I upload all three credit reports?", a: "Yes — Equifax, Experian and TransUnion, as separate files or one combined file. PDFs, photos (JPG, PNG, WEBP), Word and text files up to 25 MB each. Free copies come from annualcreditreport.com." },
  { tag: "Security", q: "Is my personal information secure?", a: "Every page is served over HTTPS. Social Security numbers, ID documents and PINs are sealed with AES-256-GCM encryption. Passwords are stored only as salted scrypt hashes, sign-in locks after 5 wrong tries, and full account numbers are never stored. Your data is never sold." },
  { tag: "Control", q: "Do I control the letters before they are sent?", a: "Completely. Every letter waits for your approval, and you can edit the facts it's built from. Nothing is mailed or submitted on its own." },
  { tag: "Control", q: "Can I upload supporting documents?", a: "Yes. Add your ID and proof of address once, and attach statements, payment confirmations or letters to the specific finding they support." },
  { tag: "Control", q: "Can I track bureau responses?", a: "Yes. Record when each letter was sent and the reinvestigation deadline is computed — 30 days from receipt, 45 if you add information during it (15 U.S.C. § 1681i(a)(1)). Log each response and it's checked against your original dispute." },
  { tag: "Results", q: "Will my credit score go up?", a: "No guarantee — nobody can honestly promise that. Bureaus decide the outcome of each reinvestigation. Clarity Credit Pros helps you find what may be inaccurate, document it, and dispute it clearly." },
  { tag: "Results", q: "Will the free scan affect my score?", a: "No. You upload reports you already have, so nothing new is pulled from your file and no inquiry is created." },
  { tag: "Basics", q: "What does it cost?", a: "The scan is free with no card. Letters come with a MyFreeScoreNow plan from $49.99 a month, billed and cancelled through MyFreeScoreNow — and your three-bureau reports then import automatically. Clarity Credit Pros is paid a commission by MyFreeScoreNow when you enroll." },
];

export function SearchFaq() {
  const [q, setQ] = useState("");
  const [tag, setTag] = useState<"All" | (typeof FAQS)[number]["tag"]>("All");
  const list = useMemo(() => {
    const k = q.trim().toLowerCase();
    return FAQS.filter((f) => (tag === "All" || f.tag === tag) && (!k || f.q.toLowerCase().includes(k) || f.a.toLowerCase().includes(k)));
  }, [q, tag]);
  return (
    <div className="sx-faq">
      <div className="sx-faq__tools">
        <label className="sx-faq__search">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="11" cy="11" r="7" stroke="currentColor" strokeWidth="2" fill="none" />
            <path d="M20 20l-3.5-3.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          </svg>
          <span className="sr-only">Search questions</span>
          <input type="search" value={q} placeholder="Search questions — try “secure” or “letters”" onChange={(e) => setQ(e.target.value)} onBlur={() => q && track("module_engage", { module: "faq", action: "search" })} />
        </label>
        <div className="sx-chiprow" role="group" aria-label="Filter questions">
          {(["All", "Basics", "Security", "Control", "Results"] as const).map((t) => (
            <button key={t} type="button" className="sx-chip" aria-pressed={tag === t} onClick={() => setTag(t)}>
              {t}
            </button>
          ))}
        </div>
      </div>
      <p className="sr-only" aria-live="polite">
        {list.length} question{list.length === 1 ? "" : "s"} shown
      </p>
      <div className="sx-faq__list">
        {list.map((f) => (
          <details key={f.q} onToggle={(e) => (e.currentTarget as HTMLDetailsElement).open && track("module_engage", { module: "faq", action: "open", value: f.q.slice(0, 60) })}>
            <summary>
              <span className="sx-faq__tag">{f.tag}</span>
              {f.q}
            </summary>
            <p>{f.a}</p>
          </details>
        ))}
        {list.length === 0 && <p className="sx-muted">No question matches that. Try another word, or email info@claritycreditpros.com.</p>}
      </div>
    </div>
  );
}

/* ── §7 Product preview in a device frame ──────────────────────── */
export function ProductPreview() {
  return (
    <div className="sx-device">
      <div className="sx-device__laptop">
        <div className="sx-device__screen">
          <div className="cx">
            <CommandPreview />
          </div>
        </div>
        <div className="sx-device__base" aria-hidden="true" />
      </div>
      <div className="sx-device__phone" aria-hidden="true">
        <div className="sx-device__notch" />
        <p className="sx-device__k">Tracking · sample</p>
        <p className="sx-device__big">Day 12</p>
        <p className="sx-device__sub">of 30 · Equifax reinvestigation</p>
        <div className="sx-device__bar">
          <i style={{ width: "40%" }} />
        </div>
        <ul>
          <li className="is-done">Sent · certified</li>
          <li className="is-done">Received by bureau</li>
          <li>Results due</li>
        </ul>
      </div>
    </div>
  );
}
