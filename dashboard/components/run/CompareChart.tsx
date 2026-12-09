"use client";

import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ALL_CATEGORIES, CATEGORY_LABEL } from "@/lib/derive";
import { runTitle } from "@/lib/labels";
import type { RunDetail } from "@/lib/types";

/** Per-category scores of this run next to the baseline. Missing values are left out, not drawn as 0. */
export function CompareChart({ run }: { run: RunDetail }) {
  const data = ALL_CATEGORIES.map((cat) => ({
    category: CATEGORY_LABEL[cat],
    "This run": run.category_scores?.[cat] ?? undefined,
    Baseline: run.baseline_scores?.[cat] ?? undefined,
  }));
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-sm">This run vs baseline</CardTitle>
        {run.baseline_run_id && (
          <p className="text-xs text-muted-foreground" title={`Run ID: ${run.baseline_run_id}`}>
            Baseline: {runTitle(run.baseline_run_id)}
          </p>
        )}
      </CardHeader>
      <CardContent className="h-72 pt-2">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={data} barGap={4} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
            <CartesianGrid vertical={false} stroke="#23232D" />
            <XAxis dataKey="category" tickLine={false} axisLine={false} tick={{ fill: "#8A8A99", fontSize: 12 }} />
            <YAxis domain={[0, 100]} tickLine={false} axisLine={false} tick={{ fill: "#8A8A99", fontSize: 12 }} />
            <Tooltip
              cursor={{ fill: "rgba(255,255,255,0.03)" }}
              contentStyle={{ background: "#18181F", border: "1px solid #23232D", borderRadius: 8, fontSize: 12 }}
              labelStyle={{ color: "#EDEDF2" }}
            />
            <Legend wrapperStyle={{ fontSize: 12, color: "#8A8A99" }} />
            <Bar dataKey="Baseline" fill="#3A3A4A" radius={[4, 4, 0, 0]} maxBarSize={36} />
            <Bar dataKey="This run" fill="#8B7CFF" radius={[4, 4, 0, 0]} maxBarSize={36} />
          </BarChart>
        </ResponsiveContainer>
      </CardContent>
    </Card>
  );
}
