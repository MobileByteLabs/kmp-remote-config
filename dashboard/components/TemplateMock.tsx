import React from "react"
import { templateSpec, type TemplateSpec } from "@/lib/template-spec"
import { NATIVE_AD_SIZES, nativeAdSize } from "@/lib/native-ad"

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
          {display === "inline" ? <FakeApp sm={sm} ad={<NativeAdMock payload={payload} dismissible={dismissible} sm={sm} />} /> : <FakeApp sm={sm} />}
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
          {!["banner", "dialog", "bottom_sheet", "fullscreen", "inline"].includes(display) && (
            <div className="absolute inset-0 flex items-center justify-center p-4 text-center text-xs text-neutral-500">
              Value only — read through getters, nothing is drawn.
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

/** The app's feed; a native ad, when given, sits in its slot after the second row. */
function FakeApp({ sm, ad }: { sm: boolean; ad?: React.ReactNode }) {
  return (
    <div className={`${sm ? "space-y-1.5 p-3 pt-6" : "space-y-2.5 p-5 pt-10"}`}>
      <div className={`${sm ? "h-3 w-20" : "h-5 w-32"} rounded bg-neutral-300`} aria-hidden />
      {Array.from({ length: sm ? 7 : 9 }, (_, i) => (
        <React.Fragment key={i}>
        {i === 2 && ad}
        <div aria-hidden className={`flex items-center gap-2 rounded-xl bg-white ${sm ? "p-1.5" : "p-3"}`}>
          <div className={`${sm ? "h-4 w-4" : "h-8 w-8"} rounded-full bg-neutral-200`} />
          <div className="flex-1 space-y-1"><div className="h-1.5 w-3/4 rounded bg-neutral-200" /><div className="h-1.5 w-1/2 rounded bg-neutral-100" /></div>
        </div>
        </React.Fragment>
      ))}
    </div>
  )
}

const str = (p: Record<string, unknown>, k: string) => (typeof p[k] === "string" && (p[k] as string).trim() ? (p[k] as string) : undefined)

/**
 * A native ad as RConfigNativeAd draws it (cmp-remote-config-compose …/ui/RConfigNativeAd.kt): each format at
 * each of its sizes — same fields, same "Sponsored · advertiser" label, same accent colour, same proportions.
 */
export function NativeAdMock({ payload, dismissible = true, sm = false }: {
  payload: Record<string, unknown>; dismissible?: boolean; sm?: boolean
}) {
  const format = NATIVE_AD_SIZES[str(payload, "format") ?? ""] ? str(payload, "format")! : "card"
  const size = nativeAdSize(format, payload.size)
  const headline = str(payload, "headline") ?? ""
  const body = str(payload, "body")
  const cta = str(payload, "cta_label")
  const image = str(payload, "image_url")
  const icon = str(payload, "icon_url") ?? image
  const accent = /^#([0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(str(payload, "accent_color") ?? "") ? str(payload, "accent_color")! : "#6750A4"
  const label = [str(payload, "sponsored_label") ?? "Sponsored", str(payload, "advertiser")].filter(Boolean).join(" · ")
  const t = sm ? "text-[7px]" : "text-[11px]"
  const close = dismissible && <span aria-label="Hide ad" className={`absolute right-1.5 top-1.5 flex items-center justify-center rounded-full bg-white/80 ${sm ? "h-3 w-3 text-[6px]" : "h-5 w-5 text-[10px]"}`}>✕</span>
  const Img = ({ src, cls }: { src?: string; cls: string }) =>
    src ? <img src={src} alt="" className={`${cls} object-cover`} /> : <div className={`${cls} bg-neutral-200`} />
  const Button = ({ full = false }: { full?: boolean }) => cta
    ? <span className={`${full ? "block text-center" : "inline-block"} rounded-full font-medium text-white ${sm ? "px-1.5 py-0.5" : "px-3 py-1.5"}`} style={{ background: accent }}>{cta}</span>
    : null
  const shape = size === "full_width" ? "" : format === "banner" ? "rounded-lg" : "rounded-xl"
  // Fixed units keep their size, centred — the 300×250 rectangle shrinks proportionally in a small preview.
  const unit = format === "card" && size === "medium" ? `mx-auto w-full aspect-[6/5] ${sm ? "max-w-[150px]" : "max-w-[260px]"}` : ""

  return (
    <div data-testid="native-ad-mock" data-format={format} data-size={size}
      className={`relative overflow-hidden bg-[#f7f2fa] shadow-sm ring-1 ring-black/5 ${shape} ${unit} ${t} ${size === "full_width" ? (sm ? "-mx-3" : "-mx-5") : ""}`}>
      {format === "banner" && (
        <div className={`flex items-center ${sm ? "gap-1.5 p-1.5" : size === "standard" || size === "full_width" ? "gap-2.5 px-3 py-2" : "gap-3 px-3 py-3"}`}>
          <Img src={icon} cls={`${sm ? "h-4 w-4" : size === "large" || size === "leaderboard" ? "h-12 w-12" : "h-8 w-8"} shrink-0 rounded-lg`} />
          <div className="min-w-0 flex-1">
            <div className="text-neutral-500">{label}</div>
            <div className={`${size === "large" || size === "leaderboard" ? "line-clamp-2" : "truncate"} font-semibold text-neutral-900`}>{headline}</div>
            {(size === "large" || size === "leaderboard") && body && <div className={`${size === "large" ? "line-clamp-2" : "truncate"} text-neutral-600`}>{body}</div>}
            {size === "large" && <div className="mt-1.5"><Button /></div>}
          </div>
          {size === "leaderboard"
            ? <Button />
            : size === "large" ? null
            : cta && <span className={`shrink-0 rounded-full bg-[#e8def8] font-medium text-[#1d192b] ${sm ? "px-1.5 py-0.5" : "px-3 py-1.5"}`}>{cta}</span>}
          {dismissible && <span aria-label="Hide ad" className="text-neutral-500">✕</span>}
        </div>
      )}
      {format === "compact" && (
        <div className={`flex ${size === "large" ? "items-start" : "items-center"} ${sm ? "gap-1.5 p-1.5" : "gap-3 p-3"}`}>
          <Img src={icon} cls={`${sm ? "h-5 w-5" : size === "small" ? "h-9 w-9" : size === "large" ? "h-16 w-16" : "h-12 w-12"} shrink-0 rounded-lg`} />
          <div className="min-w-0 flex-1 pr-4">
            <div className="text-neutral-500">{label}</div>
            <div className={`${size === "large" ? "line-clamp-2" : "truncate"} font-semibold text-neutral-900`}>{headline}</div>
            {size !== "small" && body && <div className={`${size === "large" ? "line-clamp-3" : "line-clamp-2"} text-neutral-600`}>{body}</div>}
            {cta && (size === "large" ? <div className="mt-1"><Button /></div> : <div className="mt-0.5 font-semibold" style={{ color: accent }}>{cta}</div>)}
          </div>
          {close}
        </div>
      )}
      {format === "card" && size === "small" && (
        <div className="flex">
          <Img src={image} cls={`${sm ? "w-12" : "w-24"} shrink-0 self-stretch`} />
          <div className={`min-w-0 flex-1 ${sm ? "space-y-0.5 p-1.5" : "space-y-1 p-3"} pr-5`}>
            <div className="text-neutral-500">{label}</div>
            <div className="line-clamp-2 font-semibold text-neutral-900">{headline}</div>
            {body && <div className="line-clamp-2 text-neutral-600">{body}</div>}
            {cta && <div className="font-semibold" style={{ color: accent }}>{cta}</div>}
          </div>
          {close}
        </div>
      )}
      {format === "card" && size === "medium" && (
        <div className="flex h-full flex-col">
          <Img src={image} cls="w-full flex-1 min-h-0" />
          <div className={sm ? "space-y-0.5 p-1.5" : "space-y-1 p-2.5"}>
            <div className="text-neutral-500">{label}</div>
            <div className="truncate font-semibold text-neutral-900">{headline}</div>
            <Button full />
          </div>
          {close}
        </div>
      )}
      {format === "card" && size === "large" && (
        <div>
          {image && <Img src={image} cls="aspect-video w-full" />}
          <div className={sm ? "space-y-0.5 p-1.5" : "space-y-1 p-3"}>
            <div className="text-neutral-500">{label}</div>
            <div className={`font-semibold text-neutral-900 ${sm ? "" : "text-[14px]"}`}>{headline}</div>
            {body && <div className="text-neutral-600">{body}</div>}
            <div className="mt-1"><Button full /></div>
          </div>
          {close}
        </div>
      )}
      {format === "media" && (
        <div className={`relative w-full ${{ square: "aspect-square", wide: "aspect-video", portrait: "aspect-[4/5]" }[size] ?? "aspect-[4/3]"}`}>
          <Img src={image} cls="absolute inset-0 h-full w-full" />
          <div className="absolute inset-0 bg-gradient-to-b from-transparent to-black/75" />
          <div className={`absolute inset-x-0 bottom-0 text-white ${sm ? "space-y-0.5 p-1.5" : "space-y-1 p-3"}`}>
            <div className="opacity-85">{label}</div>
            <div className={`font-semibold ${size === "wide" ? "truncate" : "line-clamp-2"} ${sm ? "" : size === "square" || size === "portrait" ? "text-[17px]" : "text-[15px]"}`}>{headline}</div>
            {size !== "wide" && body && <div className="line-clamp-2 opacity-90">{body}</div>}
            <Button full={size === "square" || size === "portrait"} />
          </div>
          {close}
        </div>
      )}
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
