import { requireUser } from "@/lib/require-user"
import { AuthoringForm, type TemplateRow } from "@/components/AuthoringForm"
import { TEMPLATE_SAMPLES } from "@/lib/template-spec"
import { LIBRARY } from "@/lib/library"

export default async function NewConfigPage(
  props: { params: Promise<{ id: string }>; searchParams: Promise<{ template?: string; preset?: string }> }
) {
  const searchParams = await props.searchParams;
  const params = await props.params;
  const { supabase } = await requireUser()

  // Builtins plus this app's own custom templates. Never a hardcoded list — the 15 are
  // seeded by migration 004 and a 16th must appear here for free.
  const { data: templates } = await supabase
    .from("template")
    .select(
      "id, display_name, description, payload_schema, allowed_displays, renders_ui, requires_ack, min_sdk_version, is_builtin",
    )
    .or(`is_builtin.eq.true,app_id.eq.${params.id}`)
    .order("is_builtin", { ascending: false })
    .order("display_name")

  // "Use this template" (Templates page) and library presets arrive prefilled with real copy:
  // the operator edits text and display rather than starting from an empty form.
  const preset = searchParams.preset ? LIBRARY.find((p) => p.id === searchParams.preset) : undefined
  const templateId = preset?.template ?? searchParams.template
  const sample = preset ?? (templateId ? TEMPLATE_SAMPLES[templateId] : undefined)
  const prefill = templateId && (templates ?? []).some((t) => t.id === templateId)
    ? { template_id: templateId, display: sample?.display, payload: sample?.payload ?? {}, priority: preset?.priority }
    : undefined

  return <AuthoringForm appId={params.id} templates={(templates ?? []) as TemplateRow[]} prefill={prefill} />
}
