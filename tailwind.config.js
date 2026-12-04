/** @type {import('tailwindcss').Config} */
const config = {
  content: [
    "./app/**/*.{js,ts,jsx,tsx,mdx}",
    "./lib/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        // Glassmorphic palette (2026-11-19 spec): Fluorescent Neon
        // Pink #FF3CAC, Frosted Ice Blue #DDF8FF, Chrome Silver
        // #C0C7D1, Pearl Gray #E5E7EB, Deep Graphite #1E1E28.
        //
        // LIGHT RE-BASE: Deep Graphite is the TEXT color (headlines,
        // dark accents), not the page background — the page is the
        // pale ice-blue / soft pink / pearl gradient in globals.css.
        // `chrome` is darkened to a readable silver-gray (#6B7280):
        // the spec's #C0C7D1 is too light for secondary text on
        // white glass. `neonSoft` is deepened to #DB2777 for the
        // same reason where it is used as text; the spec's #FF66D9
        // remains --hot-pink-glow in globals.css for fills/glows.
        ink: "#1E1E28",
        graphite: "#1E1E28",
        panel: "#FFFFFF",
        panelBright: "#FFFFFF",
        neon: "#FF3CAC",
        neonSoft: "#DB2777",
        chrome: "#6B7280",
        ice: "#DDF8FF",
        pearl: "#E5E7EB",
      },
      borderRadius: {
        glassSm: "24px",
        glass: "28px",
        glassLg: "32px",
      },
      backdropBlur: {
        glass: "30px",
      },
      boxShadow: {
        // Spec pink glow: layered neon halos for hero cards and
        // primary buttons.
        glow: "0 0 20px rgba(255, 60, 172, 0.4), 0 0 40px rgba(255, 60, 172, 0.25), 0 0 80px rgba(255, 60, 172, 0.15)",
        glowSm: "0 0 20px rgba(255, 60, 172, 0.25), 0 0 40px rgba(255, 60, 172, 0.15)",
        glass: "0 20px 60px rgba(30, 30, 40, 0.12), inset 0 1px 0 rgba(255, 255, 255, 0.9)",
      },
      animation: {
        "glass-float": "glass-float 6s ease-in-out infinite",
        "glass-sweep": "glass-sweep-move 7s ease-in-out infinite",
      },
      keyframes: {
        "glass-float": {
          "0%, 100%": { transform: "translateY(0)" },
          "50%": { transform: "translateY(-6px)" },
        },
        "glass-sweep-move": {
          "0%": { transform: "translateX(-120%)" },
          "55%, 100%": { transform: "translateX(120%)" },
        },
      },
    },
  },
  plugins: [],
};

export default config;
