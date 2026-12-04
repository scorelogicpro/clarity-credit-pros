/**
 * 3D renders that replace the flat wizard / freeze illustrations
 * (2026-11-22). Same Blender style as the page heroes; shown in the
 * dark rim frame (.ce-step-shot in landing.css). The SVG library in
 * illustrations.tsx is kept as the fallback set.
 */
import type { StepId } from "@/lib/onboarding/steps";

export const STEP_RENDERS = {
  account: { src: "/brand/ce-account.webp", alt: "Frosted glass envelope with a letter inside and a glowing pink @ seal" },
  welcome: { src: "/brand/ce-step-welcome.webp", alt: "Glossy pink shield with a glowing checkmark on a lit pedestal" },
  goals: { src: "/brand/ce-step-goals.webp", alt: "Pink and chrome target with a chrome arrow in the bullseye" },
  process: { src: "/brand/ce-step-process.webp", alt: "Three rising glass and pink steps linked by a glowing line" },
  portal: { src: "/brand/ce-step-portal.webp", alt: "Frosted glass dashboard screen with a pink gauge and bar chart" },
  timeline: { src: "/brand/ce-step-timeline.webp", alt: "Frosted glass calendar with chrome rings and one glowing pink day" },
  complete: { src: "/brand/ce-step-complete.webp", alt: "Pink flag with a glowing checkmark on a chrome pole" },
  letters: { src: "/brand/ce-step-letters.webp", alt: "Letter with a glowing pink signature in front of a glass envelope" },
  texts: { src: "/brand/ce-step-texts.webp", alt: "Chrome phone with message bubbles and a pink chat bubble" },
  trial: { src: "/brand/ce-step-trial.webp", alt: "Pink shield with a white clock face and pink hands" },
  notifications: { src: "/brand/ce-step-notifications.webp", alt: "Glossy pink notification bell with a glowing badge" },
  done: { src: "/brand/ce-step-done.webp", alt: "Glowing pink checkmark inside a chrome ring" },
  freezeicon: { src: "/brand/ce-step-freezeicon.webp", alt: "Frosted shield with a pink padlock surrounded by ice shards" },
  license: { src: "/brand/ce-step-license.webp", alt: "Glass driver's license card with photo, pink band and chip" },
  utility: { src: "/brand/ce-step-utility.webp", alt: "Utility bill with a pink header, bar chart and glowing lightning bolt" },
} as const;

export type StepRenderName = keyof typeof STEP_RENDERS;

export function StepRender(props: { name: StepRenderName; className?: string; small?: boolean }) {
  const r = STEP_RENDERS[props.name];
  return (
    <figure className={`ce-step-shot ce-x-rim${props.small ? " ce-step-shot--sm" : ""}${props.className ? ` ${props.className}` : ""}`}>
      <img src={r.src} alt={r.alt} width={1600} height={900} decoding="async" loading="lazy" />
    </figure>
  );
}

/** Header render for a core wizard step (documents has its two upload renders). */
export function WizardStepRender(props: { step: StepId }) {
  switch (props.step) {
    case "welcome":
    case "goals":
    case "process":
    case "portal":
    case "timeline":
    case "complete":
      return <StepRender name={props.step} />;
    case "documents":
      return null;
  }
}
