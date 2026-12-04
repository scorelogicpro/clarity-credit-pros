"use client";

/** Phones: the primary action stays one tap away once the hero is
 *  scrolled past, and steps aside at the final call to action. */
import { useEffect, useState } from "react";
import { StartCta } from "./shared";

export default function StickyCta() {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const hero = document.querySelector(".cx-hero");
    const fin = document.querySelector(".cx-final");
    if (!hero || !fin) return;
    let pastHero = false;
    let atFinal = false;
    const update = () => setOn(pastHero && !atFinal);
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (e.target === hero) pastHero = !e.isIntersecting;
        if (e.target === fin) atFinal = e.isIntersecting;
      }
      update();
    });
    io.observe(hero);
    io.observe(fin);
    return () => io.disconnect();
  }, []);
  return (
    <div className={`cx-sticky${on ? " is-on" : ""}`} {...(on ? {} : ({ inert: "", "aria-hidden": true } as Record<string, unknown>))}>
      <p>
        <b>Free scan</b>No card needed
      </p>
      <StartCta location="sticky" label="Start free scan" />
    </div>
  );
}
