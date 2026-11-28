"use client"

import { Line, LineChart, ResponsiveContainer, YAxis } from "recharts"

/** A bare trend line. Flat at zero when there is no data — callers show the empty state instead. */
export function Sparkline({ data, color = "var(--rc-chart, #4f46e5)", height = 32 }: { data: number[]; color?: string; height?: number }) {
  const points = data.map((v, i) => ({ i, v }))
  return (
    <div style={{ height }} className="w-full" data-testid="sparkline">
      <ResponsiveContainer>
        <LineChart data={points} margin={{ top: 2, right: 2, bottom: 2, left: 2 }}>
          <YAxis hide domain={[0, "dataMax"]} />
          <Line type="monotone" dataKey="v" stroke={color} strokeWidth={1.75} dot={false} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  )
}
