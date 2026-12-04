"use client";

/**
 * Site-wide motion layer (styles: app/motion.css).
 *
 * - Marks scroll-reveal targets and reveals them once as they enter.
 * - Light follows the pointer across glass panels; hero images tilt.
 * - Headline numbers ("30 days", "$0", "12") count up when revealed.
 * - A hairline reading-progress bar and a fine grain overlay.
 *
 * Nothing here runs under prefers-reduced-motion, and content is
 * never hidden unless this script is running (html.ce-motion).
 */
import { useEffect } from "react";
import { usePathname } from "next/navigation";

const SECTION_TARGETS = [".ce-home > section:not(:first-of-type):not(#top)", "#page-content main > section", "#page-content main > div > section"];
const CARD_TARGETS = [
  "#page-content .glass-panel",
  "#page-content .glass-card",
  ".ce-home .ce-x-rim:not(.ce-x-shot)",
  "#page-content .ce-faq__item",
  ".ce-foot__inner > *",
];
const GLINT_SELECTOR = ".glass-panel, .glass-card, .ce-ph__feature, .ce-x-rim:not(.ce-x-shot)";
const TILT_SELECTOR = ".ce-ph__shot, .ce-home #top > div:nth-child(2)";
const COUNT_SELECTOR = ".ce-home .ce-x-neon, .ce-home .ce-x-chrome";

function reducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function countUp(el: HTMLElement) {
  if (el.dataset.ceCounted) return;
  const text = (el.textContent ?? "").trim();
  const m = /^(\$?)(\d{1,4})(\D.{0,12})?$/.exec(text);
  if (!m || el.children.length > 0) return;
  el.dataset.ceCounted = "1";
  const [, pre, num, post = ""] = m;
  const target = Number(num);
  if (target === 0) return;
  el.setAttribute("aria-label", text);
  const start = performance.now();
  const dur = 1100 + Math.min(target, 60) * 8;
  const tick = (now: number) => {
    const t = Math.min(1, (now - start) / dur);
    const eased = 1 - Math.pow(1 - t, 4);
    el.textContent = `${pre}${Math.round(target * eased)}${post}`;
    if (t < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

export default function MotionLayer() {
  const pathname = usePathname();

  // Reveals: re-scan on route change and when client data renders.
  useEffect(() => {
    if (reducedMotion() || !("IntersectionObserver" in window)) return;
    const root = document.documentElement;
    root.classList.add("ce-motion");

    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          const el = e.target as HTMLElement;
          el.classList.add("is-in");
          el.querySelectorAll<HTMLElement>(COUNT_SELECTOR).forEach(countUp);
          io.unobserve(el);
        }
      },
      { threshold: 0.12, rootMargin: "0px 0px -6% 0px" },
    );

    const mark = (el: HTMLElement, kind: "section" | "card") => {
      if (el.dataset.ceReveal) return;
      if (el.closest(".ce-ph")) return; // hero has its own entrance
      if (el.parentElement?.closest("[data-ce-reveal]")) return; // no nested reveals
      el.dataset.ceReveal = kind;
      const siblings = el.parentElement ? Array.from(el.parentElement.children).filter((c) => (c as HTMLElement).dataset.ceReveal) : [];
      el.style.setProperty("--ce-i", String(Math.min(siblings.indexOf(el), 6)));
      // Already on screen at load: reveal on the next frame so the
      // transition still plays.
      io.observe(el);
    };

    const scan = () => {
      // Sections first; cards inside a revealed section ride along
      // with it instead of animating twice.
      SECTION_TARGETS.forEach((s) => document.querySelectorAll<HTMLElement>(s).forEach((el) => mark(el, "section")));
      CARD_TARGETS.forEach((s) => document.querySelectorAll<HTMLElement>(s).forEach((el) => mark(el, "card")));
    };
    scan();

    let pending = 0;
    const mo = new MutationObserver(() => {
      if (pending) return;
      pending = window.setTimeout(() => {
        pending = 0;
        scan();
      }, 120);
    });
    const content = document.getElementById("page-content") ?? document.body;
    mo.observe(content, { childList: true, subtree: true });

    // Safety: anything still hidden after 4s (e.g. inside a scroller
    // the observer can't see) is revealed.
    const failsafe = window.setTimeout(() => {
      document.querySelectorAll<HTMLElement>("[data-ce-reveal]:not(.is-in)").forEach((el) => {
        const r = el.getBoundingClientRect();
        if (r.top < window.innerHeight && r.bottom > 0) el.classList.add("is-in");
      });
    }, 4000);

    return () => {
      io.disconnect();
      mo.disconnect();
      window.clearTimeout(failsafe);
      if (pending) window.clearTimeout(pending);
    };
  }, [pathname]);

  // Pointer light, hero tilt, reading progress.
  useEffect(() => {
    if (reducedMotion()) return;
    const fine = window.matchMedia("(hover: hover) and (pointer: fine)").matches;
    let frame = 0;
    let lit: HTMLElement | null = null;
    let tilted: HTMLElement | null = null;
    let last: PointerEvent | null = null;

    const apply = () => {
      frame = 0;
      const e = last;
      if (!e) return;
      const target = e.target instanceof Element ? e.target : null;

      const glass = target?.closest<HTMLElement>(GLINT_SELECTOR) ?? null;
      if (glass !== lit) {
        lit?.classList.remove("ce-lit");
        lit = glass;
        if (glass) {
          if (!glass.querySelector(":scope > .ce-glint")) {
            if (getComputedStyle(glass).position === "static") glass.style.position = "relative";
            const g = document.createElement("span");
            g.className = "ce-glint";
            g.setAttribute("aria-hidden", "true");
            glass.appendChild(g);
          }
          glass.classList.add("ce-lit");
        }
      }
      if (glass) {
        const r = glass.getBoundingClientRect();
        glass.style.setProperty("--mx", `${e.clientX - r.left}px`);
        glass.style.setProperty("--my", `${e.clientY - r.top}px`);
      }

      const shot = target?.closest<HTMLElement>(TILT_SELECTOR) ?? null;
      if (shot !== tilted) {
        if (tilted) {
          tilted.style.setProperty("--rx", "0deg");
          tilted.style.setProperty("--ry", "0deg");
        }
        tilted = shot;
        shot?.classList.add("ce-tilt");
      }
      if (shot) {
        const r = shot.getBoundingClientRect();
        const px = (e.clientX - r.left) / r.width - 0.5;
        const py = (e.clientY - r.top) / r.height - 0.5;
        shot.style.setProperty("--ry", `${(px * 5).toFixed(2)}deg`);
        shot.style.setProperty("--rx", `${(-py * 4).toFixed(2)}deg`);
      }
    };

    const onMove = (e: PointerEvent) => {
      last = e;
      if (!frame) frame = requestAnimationFrame(apply);
    };
    const onLeave = () => {
      lit?.classList.remove("ce-lit");
      lit = null;
      if (tilted) {
        tilted.style.setProperty("--rx", "0deg");
        tilted.style.setProperty("--ry", "0deg");
      }
      tilted = null;
    };

    const bar = document.createElement("div");
    bar.className = "ce-progress";
    bar.setAttribute("aria-hidden", "true");
    const grain = document.createElement("div");
    grain.className = "ce-grain";
    grain.setAttribute("aria-hidden", "true");
    document.body.append(bar, grain);

    let sframe = 0;
    const onScroll = () => {
      if (sframe) return;
      sframe = requestAnimationFrame(() => {
        sframe = 0;
        const max = document.documentElement.scrollHeight - window.innerHeight;
        bar.style.setProperty("--ce-progress", max > 0 ? String(Math.min(1, window.scrollY / max)) : "0");
      });
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll();

    if (fine) {
      document.addEventListener("pointermove", onMove, { passive: true });
      document.addEventListener("pointerleave", onLeave);
    }
    return () => {
      window.removeEventListener("scroll", onScroll);
      document.removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerleave", onLeave);
      if (frame) cancelAnimationFrame(frame);
      bar.remove();
      grain.remove();
    };
  }, []);

  return null;
}
