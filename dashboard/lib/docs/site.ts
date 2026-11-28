/**
 * The public docs are plain Markdown in `docs/site/` (served by docsify at /docs/). This reads them in sidebar
 * order — the one source for /llms.txt (index) and /llms-full.txt (everything, for agents).
 */
import { readFileSync } from "node:fs"
import { join } from "node:path"

export type SitePage = { file: string; section: string; title: string; summary: string; md: string }

/** Pages in `_sidebar.md` order; `- **Section**` lines open a section, `- [Title](file.md)` lines are pages. */
export function loadSite(dir: string): SitePage[] {
  const pages: SitePage[] = []
  let section = ""
  for (const line of readFileSync(join(dir, "_sidebar.md"), "utf8").split("\n")) {
    const heading = line.match(/^- \*\*(.+)\*\*/)
    if (heading) { section = heading[1]; continue }
    const link = line.match(/^\s+- \[(.+)\]\((.+\.md)\)/)
    if (!link) continue
    const md = readFileSync(join(dir, link[2]), "utf8")
    pages.push({ file: link[2], section, title: link[1], summary: md.match(/^> (.+)$/m)?.[1] ?? "", md })
  }
  return pages
}

/** Raw Markdown URL — what an agent should fetch; the docsify page is a client-rendered view of it. */
export const rawUrl = (origin: string, p: SitePage) => `${origin}/docs/${p.file}`

export function llmsIndex(pages: SitePage[], origin: string): string {
  const lines = [
    "# rconfig",
    "",
    "> Remote config, A/B experiments and server-driven UI for Kotlin Multiplatform, Android, iOS, desktop and web.",
    "",
    `Full text in one file: ${origin}/llms-full.txt · OpenAPI: ${origin}/openapi.yaml`,
  ]
  let section = ""
  for (const p of pages) {
    if (p.section !== section) { section = p.section; lines.push("", `## ${section}`, "") }
    lines.push(`- [${p.title}](${rawUrl(origin, p)}): ${p.summary}`)
  }
  return lines.join("\n") + "\n"
}

export function llmsFull(pages: SitePage[], origin: string): string {
  return pages.map((p) => `<!-- ${rawUrl(origin, p)} -->\n${p.md.trim()}\n`).join("\n---\n\n")
}
