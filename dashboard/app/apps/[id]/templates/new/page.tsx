import { SchemaBuilder } from "@/components/SchemaBuilder"

export default async function NewTemplatePage(props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  return <SchemaBuilder appId={params.id} />
}
