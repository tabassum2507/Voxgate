import { ImageResponse } from "next/og";
import { SITE } from "@/lib/site";

// 1200x630 social preview: the SHIP / REVIEW / BLOCK idea, v1 vs v2 of the agent.
export const alt = SITE.title;
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

const COLOURS = { SHIP: "#22C55E", REVIEW: "#F59E0B", BLOCK: "#F43F5E" } as const;

function Pill({ decision, big }: { decision: keyof typeof COLOURS; big?: boolean }) {
  const c = COLOURS[decision];
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: big ? 16 : 12,
        padding: big ? "16px 34px" : "10px 22px",
        borderRadius: 999,
        background: `${c}26`,
        color: c,
        fontSize: big ? 44 : 28,
        fontWeight: 700,
        letterSpacing: 2,
      }}
    >
      <div style={{ width: big ? 18 : 12, height: big ? 18 : 12, borderRadius: 999, background: c }} />
      {decision}
    </div>
  );
}

function Side({ version, decision, note }: { version: string; decision: keyof typeof COLOURS; note: string }) {
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 22,
        padding: 36,
        width: 430,
        borderRadius: 24,
        border: "2px solid #23232D",
        background: "#13131A",
      }}
    >
      <div style={{ fontSize: 34, fontWeight: 700, color: "#EDEDF2" }}>{version}</div>
      <Pill decision={decision} big />
      <div style={{ fontSize: 24, color: "#8A8A99" }}>{note}</div>
    </div>
  );
}

export default function OpengraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "60px 72px",
          background: "#0B0B10",
          color: "#EDEDF2",
          fontFamily: "sans-serif",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 22 }}>
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 6,
              width: 72,
              height: 72,
              borderRadius: 18,
              background: "#8B7CFF26",
            }}
          >
            {[14, 30, 42, 24, 14].map((h, i) => (
              <div key={i} style={{ width: 7, height: h, borderRadius: 4, background: "#8B7CFF" }} />
            ))}
          </div>
          <div style={{ display: "flex", flexDirection: "column" }}>
            <div style={{ fontSize: 52, fontWeight: 800, letterSpacing: -1 }}>Voxgate</div>
            <div style={{ fontSize: 26, color: "#8A8A99" }}>{SITE.tagline}</div>
          </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          {/* Illustrative: the image is fixed at build time, so it shows how the gate reads, not live results. */}
          <Side version="v1 · Baseline agent" decision="SHIP" note="example: every check passes" />
          <div style={{ fontSize: 64, color: "#8A8A99" }}>→</div>
          <Side version="v2 · Cost-cut prompt" decision="BLOCK" note="example: a safety check failed" />
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 14, fontSize: 24, color: "#8A8A99" }}>
          <Pill decision="SHIP" />
          <Pill decision="REVIEW" />
          <Pill decision="BLOCK" />
          <div style={{ marginLeft: 14 }}>Checks the audio as well as the words.</div>
        </div>
      </div>
    ),
    size,
  );
}
