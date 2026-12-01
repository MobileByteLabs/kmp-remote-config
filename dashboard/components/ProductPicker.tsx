"use client"

import Link from "next/link"
import { useState } from "react"
import { Sparkline } from "@/components/Sparkline"

export type PickerProduct = {
  id: string
  name: string
  slug: string
  platforms: string[]
  dau: number[]
  unpublished: number
}

/** The landing picker: one card per product, a search box once the grid gets long. */
export function ProductPicker({ products }: { products: PickerProduct[] }) {
  const [q, setQ] = useState("")
  const shown = products.filter((p) => `${p.name} ${p.slug}`.toLowerCase().includes(q.trim().toLowerCase()))
  return (
    <>
      {products.length > 8 && (
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search products" aria-label="Search products"
          className="mb-4 w-full max-w-sm rounded-md border border-outline_variant bg-surface px-3 py-2 text-sm" />
      )}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {shown.map((p) => (
          <Link key={p.id} href={`/apps/${p.id}`} data-testid="picker-card"
            className="rounded-lg border border-outline_variant bg-surface p-4 transition-colors hover:border-primary">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate font-semibold">{p.name}</p>
                <p className="truncate font-mono text-[11px] text-secondary">{p.slug}</p>
              </div>
              {p.unpublished > 0 && (
                <span className="flex-shrink-0 rounded-full border border-warning/30 bg-warning_container px-2 py-0.5 text-[11px] font-semibold text-on_warning_container">
                  {p.unpublished} unpublished
                </span>
              )}
            </div>
            <div className="mt-2 flex flex-wrap gap-1">
              {p.platforms.map((pl) => (
                <span key={pl} className="rounded bg-surface_variant px-1.5 py-0.5 font-mono text-[10px] text-on_surface_variant">{pl}</span>
              ))}
            </div>
            <p className="mt-3 text-[11px] uppercase tracking-wide text-secondary">DAU · 7 days</p>
            {p.dau.some((v) => v > 0)
              ? <Sparkline data={p.dau} />
              : <p className="h-8 text-xs leading-8 text-secondary">No events yet</p>}
          </Link>
        ))}
        <Link href="/onboarding" data-testid="picker-add"
          className="flex min-h-[9rem] flex-col items-center justify-center gap-1 rounded-lg border border-dashed border-outline_variant text-sm font-medium text-secondary hover:border-primary hover:text-primary">
          <span className="material-symbols-outlined text-[22px]" aria-hidden>add</span>
          Add product
        </Link>
      </div>
    </>
  )
}
