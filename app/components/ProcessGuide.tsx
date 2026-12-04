"use client";

/**
 * After-upload process guide + live reading progress bar
 * (2026-11-22, owner instruction): after the driver's license, utility
 * bill and credit reports are uploaded, the customer sees exactly what
 * is happening, what comes next and what (if anything) they need to do.
 */
import { AFTER_UPLOAD_STAGES, type GuideStage } from "@/lib/education/process-guide";

export interface ReadProgressView {
  pagesRead: number;
  pagesTotal: number;
  percent: number;
  filesReading: number;
  filesDone: number;
}

export type StageState = "done" | "active" | "upcoming";

export function ReadingProgressBar({
  progress,
  reading,
}: {
  progress: ReadProgressView | null;
  reading: boolean;
}) {
  const percent = progress ? progress.percent : reading ? 2 : 0;
  const finished = progress ? progress.percent >= 100 : false;
  const label = finished
    ? `All ${progress!.pagesTotal} pages read`
    : progress && progress.pagesTotal > 1
      ? `Reading page ${Math.min(progress.pagesTotal, progress.pagesRead + 1)} of ${progress.pagesTotal}` +
        (progress.filesReading > 1 ? ` across ${progress.filesReading} reports` : "")
      : "Starting to read your reports…";
  return (
    <div className="mt-3" aria-live="polite">
      <div className="flex items-baseline justify-between text-sm">
        <span className="font-medium">{label}</span>
        <span className="tabular-nums text-chrome">{percent}%</span>
      </div>
      <div
        role="progressbar"
        aria-label="Credit report reading progress"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        className="mt-2 h-3 w-full overflow-hidden rounded-full border border-white/20 bg-white/5"
      >
        <div
          className={`h-full rounded-full bg-gradient-to-r from-neon to-fuchsia-400 transition-[width] duration-700 ease-out ${
            finished ? "" : "animate-pulse"
          }`}
          style={{ width: `${Math.max(percent, reading || finished ? 2 : 0)}%` }}
        />
      </div>
      {!finished && (
        <p className="mt-2 text-xs text-chrome">
          A full report takes about one to three minutes. Dense pages, such as long inquiry lists, take longer
          because they are read twice.
        </p>
      )}
    </div>
  );
}

function StageIcon({ state, index }: { state: StageState; index: number }) {
  if (state === "done") {
    return (
      <span className="flex h-7 w-7 flex-none items-center justify-center rounded-full bg-neon text-xs font-bold text-white" aria-hidden="true">
        ✓
      </span>
    );
  }
  return (
    <span
      aria-hidden="true"
      className={`flex h-7 w-7 flex-none items-center justify-center rounded-full border text-xs font-bold ${
        state === "active" ? "border-neon text-neon shadow-glowSm" : "border-white/30 text-chrome"
      }`}
    >
      {index + 1}
    </span>
  );
}

export function AfterUploadGuide({
  states,
  readProgress,
  reading,
  links,
}: {
  states: Record<GuideStage["id"], StageState>;
  readProgress: ReadProgressView | null;
  reading: boolean;
  links?: Partial<Record<GuideStage["id"], { href: string; label: string }>>;
}) {
  return (
    <section aria-label="What happens now" className="mt-6 rounded-[28px] glass-panel p-4">
      <h2 className="text-lg font-semibold">What happens now — step by step</h2>
      <p className="mt-1 text-sm text-chrome">
        Here is exactly what is happening with your documents and reports, and what comes next.
      </p>
      <ol className="mt-4 space-y-4">
        {AFTER_UPLOAD_STAGES.map((stage, i) => {
          const state = states[stage.id];
          const link = links?.[stage.id];
          return (
            <li key={stage.id} className="flex gap-3" aria-current={state === "active" ? "step" : undefined}>
              <StageIcon state={state} index={i} />
              <div className="min-w-0 flex-1">
                <p className={`font-semibold ${state === "upcoming" ? "text-chrome" : ""}`}>
                  {stage.title}
                  <span className="ml-2 text-xs font-normal text-chrome">
                    {state === "done" ? "Done" : state === "active" ? "In progress" : "Next"}
                  </span>
                </p>
                <p className="mt-1 text-sm">{stage.body}</p>
                {stage.yourPart && (
                  <p className="mt-1 text-sm text-chrome">
                    <strong className="font-semibold text-inherit">Your part:</strong> {stage.yourPart}
                  </p>
                )}
                {stage.id === "reading" && (state === "active" || state === "done") && (
                  <ReadingProgressBar progress={readProgress} reading={reading} />
                )}
                {link && state !== "upcoming" && (
                  <a href={link.href} className="mt-2 inline-block text-sm font-semibold text-neon underline">
                    {link.label}
                  </a>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
