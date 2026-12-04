/**
 * Customer journey stages — computed from real records only.
 *
 *   Upload → Analyze → Review → Approve → Generate → Execute → Track
 *
 * Each stage is "done" only when the underlying record exists; nothing
 * is advanced for show. The first stage that is not done is "current",
 * and its link is the next action everywhere the progress bar or the
 * resume panel appears.
 */
import type { OrchestratorInput } from "@/lib/command-center/orchestrator";

export type JourneyStageId = "upload" | "analyze" | "review" | "approve" | "generate" | "execute" | "track";

export interface JourneyStage {
  id: JourneyStageId;
  label: string;
  /** One line for the moment it's needed. */
  description: string;
  status: "done" | "current" | "upcoming";
  href: string;
}

export interface Journey {
  stages: JourneyStage[];
  completed: number;
  total: number;
  next: { id: JourneyStageId; label: string; href: string; description: string } | null;
}

const DEF: { id: JourneyStageId; label: string; description: string; path: string }[] = [
  { id: "upload", label: "Upload reports", description: "Add your Experian, Equifax and TransUnion reports.", path: "/onboarding" },
  { id: "analyze", label: "Analyze", description: "Run the audit on your reports.", path: "/documents" },
  { id: "review", label: "Review findings", description: "Answer a short question about each flagged item.", path: "/documents" },
  { id: "approve", label: "Approve disputes", description: "Finish answering so the disputes you want are approved.", path: "/documents" },
  { id: "generate", label: "Generate letters", description: "Draft the letters for the items you approved.", path: "/documents" },
  { id: "execute", label: "Send letters", description: "Send each approved letter by mail through LetterStream — the cost is shown before anything goes out.", path: "/documents" },
  { id: "track", label: "Track responses", description: "Log each bureau response when it arrives.", path: "/tracking" },
];

export function buildJourney(input: OrchestratorInput, sessionId: string | null): Journey {
  const session = input.session;
  const uploads = (session?.uploadRecords?.length ?? 0) > 0;
  const analyzed = input.audits.length > 0;
  const sets = input.confirmationSets;
  const cards = sets.length ? sets[sets.length - 1].cards : [];
  const anyAnswered = cards.some((c) => c.answeredAt);
  const allAnswered = cards.length > 0 && cards.every((c) => c.answeredAt);
  const realDocs = input.documents.filter((d) => !d.isDemo);
  const rows = input.trackingLogs.flatMap((l) => l.rows);
  const sent = rows.some((r) => r.dateSent);
  const responded = input.responseAudits.length > 0 || rows.some((r) => r.dateReceived);

  const done: Record<JourneyStageId, boolean> = {
    upload: uploads,
    analyze: analyzed,
    review: anyAnswered,
    approve: allAnswered,
    generate: realDocs.length > 0,
    execute: sent,
    track: responded,
  };

  const q = sessionId ? `?session=${encodeURIComponent(sessionId)}` : "";
  let currentFound = false;
  const stages: JourneyStage[] = DEF.map((d) => {
    let status: JourneyStage["status"];
    if (done[d.id]) status = "done";
    else if (!currentFound) {
      status = "current";
      currentFound = true;
    } else status = "upcoming";
    return { id: d.id, label: d.label, description: d.description, status, href: `${d.path}${q}` };
  });
  const cur = stages.find((s) => s.status === "current") ?? null;
  return {
    stages,
    completed: stages.filter((s) => s.status === "done").length,
    total: stages.length,
    next: cur ? { id: cur.id, label: cur.label, href: cur.href, description: cur.description } : null,
  };
}
