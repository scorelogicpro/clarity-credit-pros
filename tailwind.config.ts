import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./app/**/*.{js,ts,jsx,tsx,mdx}",
    "./lib/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        // Brand palette: same as Score Logic Pro / creditenforcement.app
        // Dark #0b0d12 background so the black-background logo blends.
        ink: "#0b0d12",
        panel: "#12151d",
        neon: "#ff2d78",
        chrome: "#c8ccd4",
      },
    },
  },
  plugins: [],
};

export default config;
