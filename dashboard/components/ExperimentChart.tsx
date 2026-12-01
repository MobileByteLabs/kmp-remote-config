"use client"

import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"

export type ExperimentDay = { day: string } & Record<string, number | string>

/** Daily conversion rate (%) per variant. */
export function ExperimentChart({ data, variants }: { data: ExperimentDay[]; variants: string[] }) {
  if (data.length === 0) {
    return <p className="rounded border border-dashed p-6 text-center text-sm text-secondary">No exposures recorded yet.</p>
  }
  const colors = ["var(--color-secondary, #64748b)", "var(--color-primary, #4f46e5)", "#0f766e", "#b45309"]
  return (
    <div className="h-56 w-full" data-testid="experiment-chart">
      <ResponsiveContainer>
        <LineChart data={data}>
          <CartesianGrid strokeDasharray="3 3" vertical={false} />
          <XAxis dataKey="day" fontSize={11} tickLine={false} />
          <YAxis fontSize={11} tickLine={false} width={36} unit="%" />
          <Tooltip />
          <Legend />
          {variants.map((v, i) => <Line key={v} dataKey={v} stroke={colors[i % colors.length]} strokeWidth={2} dot={false} />)}
        </LineChart>
      </ResponsiveContainer>
    </div>
  )
}
