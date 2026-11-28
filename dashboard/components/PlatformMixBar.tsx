const COLORS: Record<string, string> = {
  android: "#16a34a", ios: "#2563eb", desktop: "#9333ea", web: "#ea580c", unknown: "#9ca3af",
}

/** Device-days by platform as one stacked bar with a legend. */
export function PlatformMixBar({ mix }: { mix: { platform: string; value: number }[] }) {
  const total = mix.reduce((n, m) => n + m.value, 0)
  if (total === 0) return <p className="text-xs text-secondary">No platform data</p>
  return (
    <div data-testid="platform-mix">
      <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-surface_variant">
        {mix.map((m) => (
          <div key={m.platform} title={`${m.platform}: ${m.value}`}
            style={{ width: `${(m.value / total) * 100}%`, background: COLORS[m.platform] ?? "#64748b" }} />
        ))}
      </div>
      <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1">
        {mix.map((m) => (
          <span key={m.platform} className="flex items-center gap-1 text-[11px] text-on_surface_variant">
            <span className="h-2 w-2 rounded-full" style={{ background: COLORS[m.platform] ?? "#64748b" }} />
            {m.platform} {Math.round((m.value / total) * 100)}%
          </span>
        ))}
      </div>
    </div>
  )
}
