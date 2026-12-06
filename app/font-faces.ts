import localFont from "next/font/local";

/**
 * Self-hosted v4.0 typefaces (SIL OFL 1.1). Files live in app/fonts and are
 * emitted by next/font under /_next/static, so there are no runtime requests
 * to third-party origins and the existing CSP (font-src 'self') holds.
 * Latin subsets only, about 120 KB in total.
 */
export const plexSans = localFont({
  variable: "--font-plex",
  display: "swap",
  src: [
    {
      path: "./fonts/ibm-plex-sans-latin-400-normal.woff2",
      weight: "400",
      style: "normal"
    },
    {
      path: "./fonts/ibm-plex-sans-latin-500-normal.woff2",
      weight: "500",
      style: "normal"
    },
    {
      path: "./fonts/ibm-plex-sans-latin-600-normal.woff2",
      weight: "600",
      style: "normal"
    }
  ],
  fallback: ["ui-sans-serif", "system-ui", "sans-serif"]
});

export const newsreader = localFont({
  variable: "--font-newsreader",
  display: "swap",
  src: [
    {
      path: "./fonts/newsreader-latin-400-normal.woff2",
      weight: "400",
      style: "normal"
    },
    {
      path: "./fonts/newsreader-latin-500-normal.woff2",
      weight: "500",
      style: "normal"
    }
  ],
  fallback: ["Georgia", "serif"]
});
