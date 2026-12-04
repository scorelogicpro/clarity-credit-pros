"use client";

/**
 * Home-page product film: the shared vertical 9:16 player
 * (app/components/FilmPlayer.tsx). Captions are set on screen in the
 * video; the VTT track repeats them for players and screen readers.
 */
import FilmPlayer from "@/app/components/FilmPlayer";

export default function Trailer() {
  return (
    <div className="cx-trailer-v">
      <FilmPlayer where="home" />
    </div>
  );
}
