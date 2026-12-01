import type { Metadata } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import Link from "next/link";
import { AudioWaveform } from "lucide-react";
import { TooltipProvider } from "@/components/ui/tooltip";
import { IS_STATIC } from "@/lib/api";
import "./globals.css";

const inter = Inter({ variable: "--font-inter", subsets: ["latin"] });
const jetbrainsMono = JetBrains_Mono({ variable: "--font-jetbrains-mono", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "Voxgate",
  description: "Release gate for Hinglish voice agents: SHIP, REVIEW or BLOCK.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    // suppressHydrationWarning: browser extensions (e.g. ColorZilla's cz-shortcut-listen)
    // add attributes to <html>/<body> before React loads. Applies to these two tags only.
    <html lang="en" className={`${inter.variable} ${jetbrainsMono.variable} h-full`} suppressHydrationWarning>
      <body className="flex min-h-full flex-col overflow-x-hidden" suppressHydrationWarning>
        <TooltipProvider>
          <header className="sticky top-0 z-40 border-b border-border bg-background/80 backdrop-blur">
            <div className="mx-auto flex max-w-7xl items-center gap-3 px-4 py-3 sm:gap-6 sm:px-6">
              <Link href="/" className="flex items-center gap-2.5">
                <span className="flex size-7 items-center justify-center rounded-lg bg-primary/15 text-primary">
                  <AudioWaveform className="size-4" />
                </span>
                <span className="flex flex-col leading-tight">
                  <span className="text-sm font-semibold tracking-tight">Voxgate</span>
                  <span className="hidden text-xs text-muted-foreground sm:block">
                    Release gate for Hinglish voice agents
                  </span>
                </span>
              </Link>
              <nav className="flex items-center gap-1 text-sm">
                <Link href="/" className="rounded-md px-3 py-1.5 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground">
                  Runs
                </Link>
                <Link href="/finding" className="rounded-md px-3 py-1.5 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground">
                  Finding
                </Link>
                <Link href="/call" className="rounded-md px-3 py-1.5 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground">
                  Live demo
                </Link>
              </nav>
              <span className="ml-auto hidden rounded-full border border-border px-2.5 py-0.5 font-mono text-[11px] text-muted-foreground sm:inline">
                {IS_STATIC ? "static snapshot" : "live API"}
              </span>
            </div>
          </header>
          <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-8 sm:px-6">{children}</main>
        </TooltipProvider>
      </body>
    </html>
  );
}
