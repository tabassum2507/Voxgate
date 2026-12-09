import type { Metadata } from "next";
import { LiveCall } from "@/components/demo/LiveCall";

export const metadata: Metadata = {
  title: "Live demo",
  description: "Talk to Priya, a Hinglish recruiter voice agent, and see how Voxgate grades the call.",
};

// The demo turns itself on when the server has GROQ_API_KEY (LiveCall asks GET /api/agent).
export default function CallDemoPage() {
  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">Live demo: talk to Priya</h1>
        <p className="text-sm text-muted-foreground">
          A Hinglish recruiter voice agent. Speak in Hindi, English or Hinglish, then end the call to see how Voxgate grades it.
        </p>
      </div>
      <LiveCall />
      <p className="text-center text-xs text-muted-foreground">
        Live demo uses browser speech recognition; release tests use Whisper.
      </p>
    </div>
  );
}
