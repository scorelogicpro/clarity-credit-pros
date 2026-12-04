/**
 * Live report-reading progress (2026-11-22). The reader works through
 * each uploaded report in page chunks; every finished chunk adds its
 * pages here, so the wizard can show a real progress bar ("Reading
 * page 14 of 64") instead of a spinner. In-memory only: progress is a
 * moment-to-moment display, never a record. A file that is not being
 * read has no entry.
 */

export interface FileReadProgress {
  file: string;
  pagesRead: number;
  pagesTotal: number;
  done: boolean;
  updatedAt: number;
}

export interface SessionReadProgress {
  pagesRead: number;
  pagesTotal: number;
  /** 0–100, whole number. 100 only when every file is finished. */
  percent: number;
  filesReading: number;
  filesDone: number;
  files: FileReadProgress[];
}

const bySession = new Map<string, Map<string, FileReadProgress>>();
/** An entry older than this with no update is a run that died. */
const STALE_MS = 15 * 60 * 1000;

export function setReadProgress(sessionId: string, file: string, pagesRead: number, pagesTotal: number, done = false): void {
  let files = bySession.get(sessionId);
  if (!files) {
    files = new Map();
    bySession.set(sessionId, files);
  }
  const total = Math.max(1, Math.floor(pagesTotal));
  files.set(file, {
    file,
    pagesRead: Math.min(total, Math.max(0, Math.floor(pagesRead))),
    pagesTotal: total,
    done,
    updatedAt: Date.now(),
  });
}

export function finishReadProgress(sessionId: string, file: string): void {
  const entry = bySession.get(sessionId)?.get(file);
  setReadProgress(sessionId, file, entry?.pagesTotal ?? 1, entry?.pagesTotal ?? 1, true);
}

export function getReadProgress(sessionId: string): SessionReadProgress | null {
  const files = bySession.get(sessionId);
  if (!files || files.size === 0) return null;
  const now = Date.now();
  const list = [...files.values()].filter((f) => f.done || now - f.updatedAt < STALE_MS);
  if (list.length === 0) return null;
  const pagesRead = list.reduce((n, f) => n + (f.done ? f.pagesTotal : f.pagesRead), 0);
  const pagesTotal = list.reduce((n, f) => n + f.pagesTotal, 0);
  const allDone = list.every((f) => f.done);
  const raw = pagesTotal > 0 ? (pagesRead / pagesTotal) * 100 : 0;
  return {
    pagesRead,
    pagesTotal,
    percent: allDone ? 100 : Math.min(99, Math.floor(raw)),
    filesReading: list.filter((f) => !f.done).length,
    filesDone: list.filter((f) => f.done).length,
    files: list,
  };
}

export function __clearReadProgressForTests(): void {
  bySession.clear();
}
