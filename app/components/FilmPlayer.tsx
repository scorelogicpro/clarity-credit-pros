"use client";

/**
 * The 45-second product film: vertical 9:16, full-bleed product footage
 * with on-screen captions. Used on the home page and the signup page.
 * Nothing downloads until play (poster only). Phones get 720×1280,
 * larger screens 1080×1920. Custom controls: play/pause, scrubber,
 * time, captions, fullscreen; chapters jump to each beat.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { track } from "@/lib/analytics/posthog";
import "./film.css";

export type Film = {
  /** Files live at /media/{base}-720x1280.mp4, -1080x1920.mp4, -poster.webp and {base}.vtt */
  base: string;
  seconds: number;
  /** Screen-reader name of the video. */
  name: string;
  /** Play-button label, e.g. "Watch the 45-second tour". */
  cta: string;
  chapters?: { t: number; label: string }[];
};

export const FILM_CHAPTERS: { t: number; label: string }[] = [
  { t: 0, label: "Three bureaus, one report" },
  { t: 5.5, label: "Same account, different stories" },
  { t: 14.5, label: "What every line means" },
  { t: 21.5, label: "Each bureau's version" },
  { t: 27.5, label: "You approve every letter" },
  { t: 35.5, label: "Every deadline tracked" },
];

/**
 * Clarity Credit Pros has no recorded films yet: the inherited product film and
 * spokesperson videos show and speak the previous brand, so they were removed from
 * this repo. Flip to true after dropping Clarity-branded files into /public/media
 * under the same base names (film, spokesperson-home, spokesperson-signup).
 */
export const FILMS_READY = false;

export const PRODUCT_FILM: Film = {
  base: "film",
  seconds: 45,
  name: "Clarity Credit Pros product film, 45 seconds, sample data, captions on screen",
  cta: "Watch the 45-second tour",
  chapters: FILM_CHAPTERS,
};

/** Home page: the brand spokesperson, 31 seconds. */
export const SPOKESPERSON_HOME: Film = {
  base: "spokesperson-home",
  seconds: 31,
  name: "Clarity Credit Pros spokesperson video, 31 seconds, AI-generated presenter, captions on screen",
  cta: "Watch · 31 seconds",
};

/** Signup page: the spokesperson walks through how it works, 35 seconds. */
export const SPOKESPERSON_SIGNUP: Film = {
  base: "spokesperson-signup",
  seconds: 35,
  name: "How Clarity Credit Pros works, spokesperson video, 35 seconds, AI-generated presenter, captions on screen",
  cta: "Watch · 35 seconds",
};

const fmt = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

export default function FilmPlayer({
  where,
  chapters = false,
  film = PRODUCT_FILM,
}: {
  where: string;
  chapters?: boolean;
  film?: Film;
}) {
  const chaps = chapters && film.chapters ? film.chapters : [];
  const ref = useRef<HTMLVideoElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"idle" | "loading" | "playing" | "paused" | "ended" | "error">("idle");
  const [t, setT] = useState(0);
  const [dur, setDur] = useState(film.seconds);
  const [cc, setCc] = useState(false);
  const marks = useRef(new Set<number>());

  const ensureSrc = useCallback(() => {
    const v = ref.current;
    if (!v || v.src) return v;
    const small =
      window.innerWidth < 760 || (navigator as { connection?: { saveData?: boolean } }).connection?.saveData === true;
    v.src = `/media/${film.base}-${small ? "720x1280" : "1080x1920"}.mp4`;
    setState("loading");
    track("video_start", { where, film: film.base, size: small ? "720" : "1080" });
    return v;
  }, [where, film.base]);

  const start = useCallback(() => {
    const v = ensureSrc();
    if (!v) return;
    if (window.innerWidth <= 640) wrap.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    void v.play().catch(() => setState("error"));
  }, [ensureSrc]);

  const toggle = useCallback(() => {
    const v = ref.current;
    if (!v) return;
    if (state === "idle" || v.paused) start();
    else v.pause();
  }, [state, start]);

  const jump = (sec: number, label: string) => {
    const v = ensureSrc();
    if (!v) return;
    const go = () => {
      v.currentTime = sec;
      void v.play().catch(() => setState("error"));
    };
    if (v.readyState >= 1) go();
    else v.addEventListener("loadedmetadata", go, { once: true });
    track("video_chapter", { where, film: film.base, chapter: label });
  };

  useEffect(() => {
    const tr = ref.current?.textTracks[0];
    if (tr) tr.mode = cc ? "showing" : "hidden";
  }, [cc, state]);

  const onTime = () => {
    const v = ref.current;
    if (!v) return;
    setT(v.currentTime);
    const pct = (v.currentTime / (v.duration || film.seconds)) * 100;
    for (const m of [25, 50, 75]) {
      if (pct >= m && !marks.current.has(m)) {
        marks.current.add(m);
        track("video_progress", { where, film: film.base, percent: m });
      }
    }
  };

  const full = () => {
    const el = wrap.current as (HTMLDivElement & { webkitRequestFullscreen?: () => void }) | null;
    const v = ref.current as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null;
    if (document.fullscreenElement) void document.exitFullscreen();
    else if (el?.requestFullscreen) void el.requestFullscreen();
    else v?.webkitEnterFullscreen?.();
  };

  const chapterAt = chaps.reduce((acc, c, i) => (t >= c.t ? i : acc), 0);

  return (
    <div className={`fp-wrap${chaps.length ? " has-chapters" : ""}`}>
      <div ref={wrap} className={`fp is-${state}`}>
        <video
          ref={ref}
          playsInline
          preload="none"
          poster={`/media/${film.base}-poster.webp`}
          onClick={toggle}
          onWaiting={() => setState("loading")}
          onPlaying={() => setState("playing")}
          onPause={() => setState((s) => (s === "ended" ? s : "paused"))}
          onEnded={() => {
            setState("ended");
            track("video_complete", { where, film: film.base });
          }}
          onError={() => setState("error")}
          onTimeUpdate={onTime}
          onLoadedMetadata={(e) => setDur(e.currentTarget.duration || film.seconds)}
          aria-label={film.name}
        >
          <track kind="captions" src={`/media/${film.base}.vtt`} srcLang="en" label="English" />
        </video>

        {(state === "idle" || state === "ended") && (
          <button type="button" className="fp__play" onClick={start} aria-label={state === "ended" ? `Replay: ${film.name}` : `Play: ${film.name}`}>
            <span className="fp__ring" aria-hidden="true">
              <svg viewBox="0 0 24 24">
                <path d="M8 5v14l11-7z" fill="currentColor" />
              </svg>
            </span>
            <span className="fp__label">{state === "ended" ? "Watch again" : film.cta}</span>
          </button>
        )}
        {state === "loading" && <span className="fp__spin" role="status" aria-label="Loading video" />}
        {state === "error" && (
          <p className="fp__err" role="alert">
            The video didn&rsquo;t load. Check your connection and press play again.
          </p>
        )}

        {state !== "idle" && (
          <div className="fp__bar">
            <button type="button" onClick={toggle} aria-label={state === "playing" ? "Pause" : "Play"}>
              {state === "playing" ? (
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M7 5h4v14H7zM13 5h4v14h-4z" fill="currentColor" />
                </svg>
              ) : (
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M8 5v14l11-7z" fill="currentColor" />
                </svg>
              )}
            </button>
            <input
              type="range"
              min={0}
              max={dur}
              step={0.1}
              value={t}
              onChange={(e) => {
                const v = ref.current;
                if (!v) return;
                v.currentTime = Number(e.target.value);
                setT(v.currentTime);
              }}
              aria-label="Seek"
              style={{ ["--p" as string]: `${(t / dur) * 100}%` }}
            />
            <span className="fp__time">
              {fmt(t)} / {fmt(dur)}
            </span>
            <button type="button" onClick={() => setCc((c) => !c)} aria-pressed={cc} aria-label="Captions">
              CC
            </button>
            <button type="button" onClick={full} aria-label="Full screen">
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" stroke="currentColor" strokeWidth="2" fill="none" />
              </svg>
            </button>
          </div>
        )}
      </div>

      {chaps.length > 0 && (
        <ol className="fp-chapters" aria-label="Chapters">
          {chaps.map((c, i) => (
            <li key={c.label}>
              <button type="button" aria-current={state !== "idle" && i === chapterAt ? "true" : undefined} onClick={() => jump(c.t, c.label)}>
                <span className="fp-chapters__t">{fmt(c.t)}</span>
                {c.label}
              </button>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
