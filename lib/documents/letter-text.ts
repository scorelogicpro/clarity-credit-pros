/**
 * Letters no longer carry a "CERTIFIED MAIL TRACKING" block of blanks
 * (2026-11-22): LetterStream does not return a tracking number at send
 * time, and first-class mail has none. New letters are drafted without
 * it; this strips it from letters drafted before the change whenever
 * one is shown, printed, downloaded or mailed. The stored body (and its
 * signed version) is never rewritten.
 */
const BLOCK_LINE = /^(Tracking #:|Date mailed:|Delivery confirmed:|Return receipt received:)/;

export function withoutTrackingBlock(body: string): string {
  const lines = body.split("\n");
  const start = lines.findIndex((l) => l.trim() === "CERTIFIED MAIL TRACKING");
  if (start < 0) return body;
  let end = start + 1;
  while (end < lines.length && BLOCK_LINE.test(lines[end].trim())) end++;
  // Drop the blank line before the heading too.
  const from = start > 0 && lines[start - 1].trim() === "" ? start - 1 : start;
  return [...lines.slice(0, from), ...lines.slice(end)].join("\n");
}
