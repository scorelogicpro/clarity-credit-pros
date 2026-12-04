/**
 * Wizard illustrations — pure SVG/CSS, no images, no external assets.
 *
 * One header illustration for every wizard screen the customer sees,
 * in the same visual family as the Documents step's
 * DriversLicenseIllustration / UtilityBillIllustration in
 * app/onboarding/page.tsx: same 200x120 viewBox, same stroke weight
 * (1.5), same palette (neon pink #FF3CAC, graphite #1E1E28, chrome
 * #d5d9e2, mid grey #8a90a0, light grey #c6cad6, paper #f4f6fa),
 * same light-glass treatment. Each SVG carries role="img" and a
 * plain-language aria-label so tests (and screen readers) can find
 * it per step.
 *
 * Nothing here is a photo or a real document, nothing promises an
 * outcome, and no figure or statistic appears anywhere — each
 * illustration depicts only its step's subject (shield, target,
 * steps, dashboard, calendar, flag, envelope, letter, phone, clock,
 * bell, checkmark).
 */

// Explicit React import: vitest transforms this file's JSX with the
// classic runtime (React.createElement), so the binding must exist.
import React from "react";
import type { StepId } from "./steps";

const NEON = "#FF3CAC";
const GRAPHITE = "#1E1E28";
const CHROME = "#d5d9e2";
const MID = "#8a90a0";
const LIGHT = "#c6cad6";
const PAPER = "#f4f6fa";

/** Shared SVG shell: same size and treatment as the Documents-step art. */
function Shell(props: { label: string; children: React.ReactNode }) {
  return (
    <svg role="img" aria-label={props.label} viewBox="0 0 200 120" className="h-28 w-full">
      {props.children}
    </svg>
  );
}

/** Welcome — a shield with a checkmark: your credit, protected by law. */
export function WelcomeIllustration() {
  return (
    <Shell label="Illustration of a shield with a checkmark">
      <path
        d="M100 10 L148 26 V58 C148 84 126 104 100 112 C74 104 52 84 52 58 V26 Z"
        fill={PAPER}
        stroke={GRAPHITE}
        strokeWidth="1.5"
      />
      <path d="M100 22 L136 34 V58 C136 76 120 92 100 99 C80 92 64 76 64 58 V34 Z" fill={NEON} opacity="0.12" />
      <path
        d="M82 60 L96 74 L120 46"
        fill="none"
        stroke={NEON}
        strokeWidth="5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Shell>
  );
}

/** Goals — a target with an arrow: your goal sets the order of work. */
export function GoalsIllustration() {
  return (
    <Shell label="Illustration of a target with an arrow">
      <circle cx="92" cy="62" r="44" fill={PAPER} stroke={GRAPHITE} strokeWidth="1.5" />
      <circle cx="92" cy="62" r="32" fill="#ffffff" stroke={CHROME} strokeWidth="1.5" />
      <circle cx="92" cy="62" r="20" fill={NEON} opacity="0.15" stroke={NEON} strokeWidth="1.5" />
      <circle cx="92" cy="62" r="8" fill={NEON} />
      <line x1="122" y1="32" x2="152" y2="14" stroke={GRAPHITE} strokeWidth="2.5" strokeLinecap="round" />
      <path d="M152 14 L138 12 M152 14 L150 28" fill="none" stroke={GRAPHITE} strokeWidth="2.5" strokeLinecap="round" />
      <path d="M146 20 L132 32" stroke={GRAPHITE} strokeWidth="1.5" strokeLinecap="round" opacity="0.6" />
    </Shell>
  );
}

/** Process — three steps on a rail, each checked off: audit, confirm, dispute. */
export function ProcessIllustration() {
  return (
    <Shell label="Illustration of three steps in a row">
      <line x1="28" y1="60" x2="172" y2="60" stroke={CHROME} strokeWidth="3" strokeLinecap="round" />
      {[
        { cx: 40, n: 1 },
        { cx: 100, n: 2 },
        { cx: 160, n: 3 },
      ].map((s, i) => (
        <g key={s.n}>
          <circle cx={s.cx} cy="60" r="22" fill={i === 2 ? NEON : PAPER} stroke={i === 2 ? NEON : GRAPHITE} strokeWidth="1.5" />
          <path
            d={`M${s.cx - 9} 60 L${s.cx - 3} 66 L${s.cx + 10} 53`}
            fill="none"
            stroke={i === 2 ? "#ffffff" : NEON}
            strokeWidth="3"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </g>
      ))}
      <rect x="24" y="96" width="32" height="6" rx="3" fill={MID} />
      <rect x="84" y="96" width="32" height="6" rx="3" fill={MID} />
      <rect x="144" y="96" width="32" height="6" rx="3" fill={NEON} />
    </Shell>
  );
}

/** Portal — a dashboard window: documents, audit, disputes in one place. */
export function PortalIllustration() {
  return (
    <Shell label="Illustration of a dashboard">
      <rect x="22" y="14" width="156" height="92" rx="10" fill={PAPER} stroke={GRAPHITE} strokeWidth="1.5" />
      <rect x="22" y="14" width="156" height="20" rx="10" fill={GRAPHITE} />
      <rect x="22" y="24" width="156" height="10" fill={GRAPHITE} />
      <circle cx="36" cy="24" r="3" fill={NEON} />
      <circle cx="48" cy="24" r="3" fill={CHROME} />
      <circle cx="60" cy="24" r="3" fill={CHROME} />
      <rect x="32" y="44" width="62" height="26" rx="5" fill="#ffffff" stroke={CHROME} strokeWidth="1.5" />
      <rect x="38" y="51" width="34" height="5" rx="2.5" fill={NEON} />
      <rect x="38" y="60" width="50" height="5" rx="2.5" fill={LIGHT} />
      <rect x="102" y="44" width="66" height="26" rx="5" fill="#ffffff" stroke={CHROME} strokeWidth="1.5" />
      <rect x="108" y="51" width="40" height="5" rx="2.5" fill={MID} />
      <rect x="108" y="60" width="28" height="5" rx="2.5" fill={LIGHT} />
      <rect x="32" y="78" width="136" height="18" rx="5" fill="#ffffff" stroke={CHROME} strokeWidth="1.5" />
      <rect x="38" y="85" width="90" height="5" rx="2.5" fill={LIGHT} />
      <circle cx="156" cy="87" r="4" fill={NEON} />
    </Shell>
  );
}

/** Timeline — a calendar page: a calendar you can hold us to. */
export function TimelineIllustration() {
  return (
    <Shell label="Illustration of a calendar">
      <rect x="48" y="14" width="104" height="94" rx="10" fill={PAPER} stroke={GRAPHITE} strokeWidth="1.5" />
      <rect x="48" y="14" width="104" height="22" rx="10" fill={NEON} />
      <rect x="48" y="26" width="104" height="10" fill={NEON} />
      <rect x="66" y="8" width="6" height="14" rx="3" fill={GRAPHITE} />
      <rect x="128" y="8" width="6" height="14" rx="3" fill={GRAPHITE} />
      {[62, 84, 106, 128].map((x) =>
        [48, 64, 80].map((y) => (
          <rect key={`${x}-${y}`} x={x} y={y} width="12" height="10" rx="2" fill="#ffffff" stroke={CHROME} strokeWidth="1" />
        )),
      )}
      <rect x="106" y="64" width="12" height="10" rx="2" fill={NEON} />
      <rect x="62" y="96" width="76" height="6" rx="3" fill={MID} />
    </Shell>
  );
}

/** Complete — a flag with a checkmark: your plan is set. */
export function CompleteIllustration() {
  return (
    <Shell label="Illustration of a flag with a checkmark">
      <line x1="56" y1="12" x2="56" y2="108" stroke={GRAPHITE} strokeWidth="3" strokeLinecap="round" />
      <circle cx="56" cy="12" r="5" fill={NEON} />
      <path d="M56 18 H146 L132 36 L146 54 H56 Z" fill={NEON} />
      <path d="M56 18 H146 L132 36 L146 54 H56 Z" fill="none" stroke={GRAPHITE} strokeWidth="1.5" strokeLinejoin="round" />
      <path d="M84 42 L96 54 L118 30" fill="none" stroke="#ffffff" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
      <rect x="44" y="104" width="24" height="6" rx="3" fill={MID} />
    </Shell>
  );
}

/** Account — an envelope: your email is where findings and updates go. */
export function AccountIllustration() {
  return (
    <Shell label="Illustration of an envelope">
      <rect x="30" y="30" width="140" height="64" rx="8" fill={PAPER} stroke={GRAPHITE} strokeWidth="1.5" />
      <path d="M32 34 L100 76 L168 34" fill="none" stroke={GRAPHITE} strokeWidth="1.5" strokeLinejoin="round" />
      <circle cx="100" cy="60" r="16" fill={NEON} />
      <text x="100" y="66" textAnchor="middle" fontSize="14" fontWeight="700" fill="#ffffff">
        @
      </text>
      <rect x="30" y="30" width="140" height="64" rx="8" fill="none" stroke={CHROME} strokeWidth="1" opacity="0.5" />
    </Shell>
  );
}

/** Letters — a letter sheet in front of an envelope: your name on your letters. */
export function LettersIllustration() {
  return (
    <Shell label="Illustration of a letter and an envelope">
      <rect x="26" y="58" width="86" height="48" rx="6" fill={PAPER} stroke={GRAPHITE} strokeWidth="1.5" />
      <path d="M28 62 L69 92 L110 62" fill="none" stroke={GRAPHITE} strokeWidth="1.5" strokeLinejoin="round" />
      <path d="M96 12 H158 Q166 12 166 20 V96 Q166 104 158 104 H96 Q88 104 88 96 V20 Q88 12 96 12 Z" fill="#ffffff" stroke={GRAPHITE} strokeWidth="1.5" />
      <rect x="98" y="22" width="58" height="8" rx="4" fill={NEON} />
      <rect x="98" y="38" width="58" height="5" rx="2.5" fill={MID} />
      <rect x="98" y="49" width="44" height="5" rx="2.5" fill={LIGHT} />
      <rect x="98" y="60" width="52" height="5" rx="2.5" fill={LIGHT} />
      <path d="M98 78 C104 72 112 72 118 78 C124 84 134 84 138 78" fill="none" stroke={NEON} strokeWidth="2.5" strokeLinecap="round" />
    </Shell>
  );
}

/** Texts — a phone with a message bubble: text updates on your case. */
export function TextsIllustration() {
  return (
    <Shell label="Illustration of a phone with a text message">
      <rect x="34" y="10" width="66" height="100" rx="12" fill={GRAPHITE} stroke={CHROME} strokeWidth="1.5" />
      <rect x="42" y="22" width="50" height="66" rx="6" fill="#ffffff" />
      <rect x="47" y="30" width="40" height="6" rx="3" fill={NEON} />
      <rect x="47" y="41" width="30" height="5" rx="2.5" fill={LIGHT} />
      <rect x="47" y="51" width="36" height="5" rx="2.5" fill={LIGHT} />
      <circle cx="67" cy="98" r="4" fill={CHROME} />
      <rect x="104" y="34" width="66" height="40" rx="12" fill={PAPER} stroke={GRAPHITE} strokeWidth="1.5" />
      <path d="M112 74 L104 86 L120 74 Z" fill={PAPER} stroke={GRAPHITE} strokeWidth="1.5" strokeLinejoin="round" />
      <circle cx="122" cy="54" r="4" fill={NEON} />
      <circle cx="137" cy="54" r="4" fill={MID} />
      <circle cx="152" cy="54" r="4" fill={LIGHT} />
    </Shell>
  );
}

/** Trial — a shield with a clock: try free for 3 days, $0 today. */
export function TrialIllustration() {
  return (
    <Shell label="Illustration of a shield with a clock">
      <path
        d="M100 8 L146 24 V56 C146 82 125 102 100 110 C75 102 54 82 54 56 V24 Z"
        fill={PAPER}
        stroke={GRAPHITE}
        strokeWidth="1.5"
      />
      <circle cx="100" cy="58" r="26" fill="#ffffff" stroke={NEON} strokeWidth="2" />
      <line x1="100" y1="58" x2="100" y2="40" stroke={GRAPHITE} strokeWidth="2.5" strokeLinecap="round" />
      <line x1="100" y1="58" x2="114" y2="64" stroke={GRAPHITE} strokeWidth="2.5" strokeLinecap="round" />
      <circle cx="100" cy="58" r="3" fill={NEON} />
      <line x1="100" y1="34" x2="100" y2="38" stroke={MID} strokeWidth="2" strokeLinecap="round" />
      <line x1="100" y1="78" x2="100" y2="82" stroke={MID} strokeWidth="2" strokeLinecap="round" />
      <line x1="76" y1="58" x2="80" y2="58" stroke={MID} strokeWidth="2" strokeLinecap="round" />
      <line x1="120" y1="58" x2="124" y2="58" stroke={MID} strokeWidth="2" strokeLinecap="round" />
    </Shell>
  );
}

/** Notifications — a bell: don't miss your updates. */
export function NotificationsIllustration() {
  return (
    <Shell label="Illustration of a notification bell">
      <path
        d="M100 22 C76 22 62 42 62 66 V80 L54 94 H146 L138 80 V66 C138 42 124 22 100 22 Z"
        fill={PAPER}
        stroke={GRAPHITE}
        strokeWidth="1.5"
      />
      <circle cx="100" cy="102" r="7" fill={NEON} />
      <circle cx="100" cy="102" r="7" fill="none" stroke={GRAPHITE} strokeWidth="1.5" />
      <path d="M158 40 Q168 56 158 72" fill="none" stroke={NEON} strokeWidth="2.5" strokeLinecap="round" />
      <path d="M42 40 Q32 56 42 72" fill="none" stroke={NEON} strokeWidth="2.5" strokeLinecap="round" />
      <circle cx="136" cy="30" r="8" fill={NEON} />
      <text x="136" y="34" textAnchor="middle" fontSize="10" fontWeight="700" fill="#ffffff">
        1
      </text>
    </Shell>
  );
}

/** Done — a checkmark in a circle: you're all set. */
export function DoneIllustration() {
  return (
    <Shell label="Illustration of a checkmark in a circle">
      <circle cx="100" cy="58" r="44" fill={PAPER} stroke={GRAPHITE} strokeWidth="1.5" />
      <circle cx="100" cy="58" r="32" fill={NEON} opacity="0.12" />
      <path d="M80 58 L95 73 L122 42" fill="none" stroke={NEON} strokeWidth="6" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M100 6 L104 12 L100 18 L96 12 Z" fill={NEON} />
      <path d="M52 26 L56 32 L52 38 L48 32 Z" fill={NEON} opacity="0.6" />
      <path d="M148 26 L152 32 L148 38 L144 32 Z" fill={NEON} opacity="0.6" />
      <path d="M100 100 L104 106 L100 112 L96 106 Z" fill={MID} />
    </Shell>
  );
}

/** Freeze — a shield with a padlock: your file, locked at each
 *  secondary bureau. A freeze-page illustration, not a wizard
 *  step: it is not in WIZARD_ILLUSTRATIONS (the wizard registry
 *  is pinned at 12), and WizardStepIllustration does not map it. */
export function FreezeIllustration() {
  return (
    <Shell label="Illustration of a shield with a padlock">
      <path
        d="M100 10 L148 26 V58 C148 84 126 104 100 112 C74 104 52 84 52 58 V26 Z"
        fill={PAPER}
        stroke={GRAPHITE}
        strokeWidth="1.5"
      />
      <path d="M100 22 L136 34 V58 C136 76 120 92 100 99 C80 92 64 76 64 58 V34 Z" fill={NEON} opacity="0.12" />
      <rect x="84" y="58" width="32" height="26" rx="5" fill={NEON} />
      <path
        d="M90 58 V48 C90 40 94 34 100 34 C106 34 110 40 110 48 V58"
        fill="none"
        stroke={GRAPHITE}
        strokeWidth="3"
        strokeLinecap="round"
      />
      <circle cx="100" cy="68" r="3.5" fill="#ffffff" />
      <line x1="100" y1="71" x2="100" y2="78" stroke="#ffffff" strokeWidth="2.5" strokeLinecap="round" />
    </Shell>
  );
}

/**
 * Header illustration for a core wizard step. The documents step
 * returns null on purpose — it already has its two identity
 * illustrations (driver's license, utility bill), left exactly as
 * they are.
 */
export function WizardStepIllustration(props: { step: StepId }) {
  switch (props.step) {
    case "welcome":
      return <WelcomeIllustration />;
    case "goals":
      return <GoalsIllustration />;
    case "process":
      return <ProcessIllustration />;
    case "portal":
      return <PortalIllustration />;
    case "timeline":
      return <TimelineIllustration />;
    case "complete":
      return <CompleteIllustration />;
    case "documents":
      return null;
  }
}

/** Every illustration in this file, keyed by its aria-label — the test list. */
export const WIZARD_ILLUSTRATIONS = [
  { name: "WelcomeIllustration", label: "Illustration of a shield with a checkmark" },
  { name: "GoalsIllustration", label: "Illustration of a target with an arrow" },
  { name: "ProcessIllustration", label: "Illustration of three steps in a row" },
  { name: "PortalIllustration", label: "Illustration of a dashboard" },
  { name: "TimelineIllustration", label: "Illustration of a calendar" },
  { name: "CompleteIllustration", label: "Illustration of a flag with a checkmark" },
  { name: "AccountIllustration", label: "Illustration of an envelope" },
  { name: "LettersIllustration", label: "Illustration of a letter and an envelope" },
  { name: "TextsIllustration", label: "Illustration of a phone with a text message" },
  { name: "TrialIllustration", label: "Illustration of a shield with a clock" },
  { name: "NotificationsIllustration", label: "Illustration of a notification bell" },
  { name: "DoneIllustration", label: "Illustration of a checkmark in a circle" },
] as const;
