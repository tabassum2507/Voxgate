import { Info } from "lucide-react";
import { LiveCall } from "@/components/demo/LiveCall";
import { Card, CardContent } from "@/components/ui/card";
import { IS_STATIC } from "@/lib/api";

export default function CallDemoPage() {
  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold tracking-tight">Live demo: talk to Priya</h1>
        <p className="text-sm text-muted-foreground">
          A Hinglish recruiter voice agent. Speak in Hindi, English or Hinglish, then end the call to see how Voxgate grades it.
        </p>
      </div>
      {IS_STATIC ? (
        <Card>
          <CardContent className="flex items-start gap-3 text-sm text-muted-foreground">
            <Info className="mt-0.5 size-4 shrink-0" />
            The live demo needs the server version of this dashboard (it calls the agent from an API route).
            This static snapshot only shows recorded runs.
          </CardContent>
        </Card>
      ) : (
        <LiveCall />
      )}
      <p className="text-center text-xs text-muted-foreground">
        Live demo uses browser speech recognition; release tests use Whisper.
      </p>
    </div>
  );
}
