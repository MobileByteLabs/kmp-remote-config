import { templateSpec, type TemplateSpec } from "@/lib/template-spec"

/**
 * A template drawn the way the SDK's Material 3 bodies draw it, inside a phone frame and in the
 * config's display (dialog · bottom sheet · banner · full screen). Theming in the real app follows
 * the app's own colours; shape, hierarchy and copy are what this is for.
 */
export function TemplateMock({ template, display, payload, dismissible = true, size = "md" }: {
  template: string
  display: string
  payload: Record<string, unknown>
  dismissible?: boolean
  size?: "sm" | "md"
}) {
  const spec = templateSpec(template, payload, dismissible)
  const sm = size === "sm"
  return (
    <div data-testid="template-mock" className={`mx-auto ${sm ? "w-[180px]" : "w-[300px]"}`}>
      <div className={`rounded-[2rem] bg-neutral-900 ${sm ? "p-1.5" : "p-2.5"} shadow-lg`}>
        <div className={`relative overflow-hidden rounded-[1.6rem] bg-[#f6f2fa] ${sm ? "h-[340px]" : "h-[600px]"}`}>
          <FakeApp sm={sm} />
          {display === "banner" && (
            <div className={`absolute inset-x-0 top-0 ${sm ? "p-2 pt-5" : "p-3 pt-8"}`}><Card spec={spec} sm={sm} banner /></div>
          )}
          {display === "dialog" && (
            <div className={`absolute inset-0 flex items-center justify-center bg-black/40 ${sm ? "p-2" : "p-4"}`}><Card spec={spec} sm={sm} /></div>
          )}
          {display === "bottom_sheet" && (
            <div className="absolute inset-0 flex items-end bg-black/40">
              <div className={`w-full rounded-t-[1.4rem] bg-[#f3edf7] ${sm ? "p-3" : "p-5"}`}>
                <div className="mx-auto mb-3 h-1 w-8 rounded bg-neutral-400" />
                <Body spec={spec} sm={sm} />
              </div>
            </div>
          )}
          {display === "fullscreen" && (
            <div className={`absolute inset-0 flex flex-col justify-center bg-[#fef7ff] ${sm ? "p-4" : "p-7"}`}><Body spec={spec} sm={sm} /></div>
          )}
          {!["banner", "dialog", "bottom_sheet", "fullscreen"].includes(display) && (
            <div className="absolute inset-0 flex items-center justify-center p-4 text-center text-xs text-neutral-500">
              Value only — read through getters, nothing is drawn.
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

function FakeApp({ sm }: { sm: boolean }) {
  return (
    <div className={`${sm ? "space-y-1.5 p-3 pt-6" : "space-y-2.5 p-5 pt-10"}`} aria-hidden>
      <div className={`${sm ? "h-3 w-20" : "h-5 w-32"} rounded bg-neutral-300`} />
      {Array.from({ length: sm ? 7 : 9 }, (_, i) => (
        <div key={i} className={`flex items-center gap-2 rounded-xl bg-white ${sm ? "p-1.5" : "p-3"}`}>
          <div className={`${sm ? "h-4 w-4" : "h-8 w-8"} rounded-full bg-neutral-200`} />
          <div className="flex-1 space-y-1"><div className="h-1.5 w-3/4 rounded bg-neutral-200" /><div className="h-1.5 w-1/2 rounded bg-neutral-100" /></div>
        </div>
      ))}
    </div>
  )
}

function Card({ spec, sm, banner = false }: { spec: TemplateSpec; sm: boolean; banner?: boolean }) {
  const tone = spec.tone === "critical" ? "border-l-4 border-l-red-600" : spec.tone === "warning" ? "border-l-4 border-l-amber-500" : ""
  return (
    <div className={`w-full ${banner ? "rounded-xl" : "rounded-[1.4rem]"} bg-[#f3edf7] shadow-xl ${sm ? "p-3" : "p-5"} ${tone}`}>
      <Body spec={spec} sm={sm} compact={banner} />
    </div>
  )
}

function Body({ spec, sm, compact = false }: { spec: TemplateSpec; sm: boolean; compact?: boolean }) {
  const t = sm ? { eyebrow: "text-[7px]", title: "text-[11px]", body: "text-[8px]", btn: "text-[8px] py-1.5" } : { eyebrow: "text-[10px]", title: "text-lg", body: "text-[13px]", btn: "text-sm py-2.5" }
  return (
    <div className={spec.center ? "text-center" : ""}>
      {spec.image && <div className={`mb-2 ${sm ? "h-10" : "h-24"} rounded-lg bg-gradient-to-br from-violet-200 to-indigo-300`} />}
      {spec.eyebrow && (
        <span className={`inline-block rounded-full bg-[#e8def8] px-2 py-0.5 font-semibold uppercase tracking-wider text-[#6750a4] ${t.eyebrow}`}>{spec.eyebrow}</span>
      )}
      <p className={`mt-1.5 font-bold leading-tight text-[#1d1b20] ${t.title}`}>{spec.title}</p>
      {spec.body && <p className={`mt-1 text-[#49454f] ${t.body}`}>{spec.body}</p>}
      {spec.items && spec.items.length > 0 && (
        <ul className={`mt-1.5 space-y-0.5 text-[#49454f] ${t.body}`}>{spec.items.map((i) => <li key={i}>✓ {i}</li>)}</ul>
      )}
      {spec.code && <p className={`mt-2 inline-block rounded border border-dashed border-[#6750a4] px-2 font-mono font-bold tracking-widest text-[#6750a4] ${t.body}`}>{spec.code}</p>}
      {spec.meta && <p className={`mt-1 text-[#79747e] ${t.body}`}>{spec.meta}</p>}
      {spec.scale && (
        <div className="mt-2 flex flex-wrap justify-center gap-0.5">
          {Array.from({ length: spec.scale[1] - spec.scale[0] + 1 }, (_, i) => (
            <span key={i} className={`rounded bg-[#e8def8] text-center text-[#4f378b] ${sm ? "w-3 text-[6px]" : "w-6 text-[10px]"} py-0.5`}>{spec.scale![0] + i}</span>
          ))}
        </div>
      )}
      {!compact || spec.primary ? (
        <div className={`${compact ? "mt-2 flex gap-2" : "mt-3 space-y-1"}`}>
          {spec.primary && <div className={`rounded-full bg-[#6750a4] text-center font-semibold text-white ${t.btn} ${compact ? "px-3" : ""}`}>{spec.primary}</div>}
          {spec.secondary && <div className={`text-center font-medium text-[#6750a4] ${t.btn}`}>{spec.secondary}</div>}
        </div>
      ) : null}
    </div>
  )
}
