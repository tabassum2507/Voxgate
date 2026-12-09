// Site-wide settings: names, links and the demo video. Edit here only.

export const SITE = {
  name: "Voxgate",
  title: "Voxgate - release gate for Hinglish voice agents",
  description:
    "Voxgate runs test calls against a Hinglish voice agent, checks the audio as well as the words, and returns SHIP, REVIEW or BLOCK.",
  tagline: "Release gate for Hinglish voice agents",
  author: "Tabassum Khanum",
  // Absolute site URL for social previews. On Vercel, the production URL is used automatically.
  url:
    process.env.NEXT_PUBLIC_SITE_URL ??
    (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "http://localhost:3000"),
};

// Placeholder until the video is published. Used by the footer and the live demo's "busy" message.
export const DEMO_VIDEO_URL = "https://www.youtube.com/watch?v=VOXGATE_DEMO_PLACEHOLDER";

export const REPO_URL = "https://github.com/tabassum2507/Voxgate";

export const AUTHOR_LINKS = [
  { label: "tabassumkhanum.in", href: "https://tabassumkhanum.in" },
  { label: "GitHub", href: "https://github.com/tabassum2507" },
  { label: "LinkedIn", href: "https://linkedin.com/in/tabassum-khanum" },
];
