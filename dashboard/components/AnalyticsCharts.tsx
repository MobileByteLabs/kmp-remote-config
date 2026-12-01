"use client"

import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"
import type { DayPoint } from "@/lib/metrics"

function Frame({ title, children }: { title: string; children: React.ReactElement }) {
  return (
    <div className="rounded-lg border border-outline_variant bg-surface p-4">
      <h3 className="text-[11px] font-semibold uppercase tracking-wide text-secondary">{title}</h3>
      <div className="mt-2 h-52 w-full"><ResponsiveContainer>{children}</ResponsiveContainer></div>
    </div>
  )
}

/** DAU, fetch outcomes and UI engagement for one product, one point per day. */
export function AnalyticsCharts({ data }: { data: DayPoint[] }) {
  const rows = data.map((d) => ({ ...d, label: d.day.slice(5), success: d.fetches - d.failures }))
  const axis = { fontSize: 11, tickLine: false } as const
  return (
    <div className="grid gap-4 lg:grid-cols-2" data-testid="analytics-charts">
      <Frame title="Daily active devices">
        <LineChart data={rows}>
          <CartesianGrid strokeDasharray="3 3" vertical={false} />
          <XAxis dataKey="label" {...axis} /><YAxis {...axis} allowDecimals={false} width={32} />
          <Tooltip />
          <Line type="monotone" dataKey="dau" name="DAU" stroke="#4f46e5" strokeWidth={2} dot={false} />
        </LineChart>
      </Frame>
      <Frame title="Fetches">
        <LineChart data={rows}>
          <CartesianGrid strokeDasharray="3 3" vertical={false} />
          <XAxis dataKey="label" {...axis} /><YAxis {...axis} allowDecimals={false} width={32} />
          <Tooltip /><Legend wrapperStyle={{ fontSize: 11 }} />
          <Line type="monotone" dataKey="success" name="Success" stroke="#16a34a" strokeWidth={2} dot={false} />
          <Line type="monotone" dataKey="failures" name="Failure" stroke="#dc2626" strokeWidth={2} dot={false} />
        </LineChart>
      </Frame>
      <div className="lg:col-span-2">
        <Frame title="In-app UI engagement">
          <BarChart data={rows}>
            <CartesianGrid strokeDasharray="3 3" vertical={false} />
            <XAxis dataKey="label" {...axis} /><YAxis {...axis} allowDecimals={false} width={32} />
            <Tooltip /><Legend wrapperStyle={{ fontSize: 11 }} />
            <Bar dataKey="impressions" name="Impressions" fill="#4f46e5" radius={[2, 2, 0, 0]} />
            <Bar dataKey="dismisses" name="Dismisses" fill="#f59e0b" radius={[2, 2, 0, 0]} />
            <Bar dataKey="actions" name="Actions" fill="#16a34a" radius={[2, 2, 0, 0]} />
          </BarChart>
        </Frame>
      </div>
    </div>
  )
}
