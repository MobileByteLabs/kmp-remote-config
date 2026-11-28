import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { llmsFull, llmsIndex, loadSite } from "@/lib/docs/site"

const SITE = join(__dirname, "../../docs/site")

describe("public docs (docs/site → docsify)", () => {
  const pages = loadSite(SITE)

  it("covers every quickstart, concept and reference page, and no page is orphaned", () => {
    const files = pages.map((p) => p.file)
    for (const f of ["README.md", "dependency-injection.md", "agents.md", "quickstart-kmp.md", "quickstart-android.md",
      "quickstart-ios.md", "quickstart-desktop.md", "quickstart-web.md", "parameters.md", "conditions.md", "publish.md",
      "rollout.md", "experiments.md", "realtime.md", "environments.md", "templates.md", "analytics.md", "rest-api.md",
      "sdk-reference.md", "mcp.md", "cli.md", "webhooks.md", "security.md", "limits.md"]) {
      expect(files).toContain(f)
    }
    const onDisk = readdirSync(SITE).filter((f) => f.endsWith(".md") && !f.startsWith("_"))
    expect(onDisk.sort()).toEqual([...new Set(files)].sort())
  })

  it("has no broken relative links, and every page opens with a summary", () => {
    for (const p of pages) {
      expect([p.file, p.summary.length > 0]).toEqual([p.file, true])
      for (const m of p.md.matchAll(/\]\(([a-z0-9-]+\.md)(#[^)]*)?\)/g)) {
        expect([p.file, m[1], existsSync(join(SITE, m[1]))]).toEqual([p.file, m[1], true])
      }
      expect([p.file, /\]\(\/docs\//.test(p.md)]).toEqual([p.file, false])   // old Next.js route links
    }
  })

  it("tabs are balanced so docsify-tabs never swallows the rest of a page", () => {
    for (const p of pages) {
      const open = p.md.match(/<!-- tabs:start -->/g)?.length ?? 0
      const close = p.md.match(/<!-- tabs:end -->/g)?.length ?? 0
      expect([p.file, open]).toEqual([p.file, close])
    }
  })

  it("llms.txt links every page's raw Markdown, and llms-full.txt carries every page", () => {
    const index = llmsIndex(pages, "https://rc.example")
    const full = llmsFull(pages, "https://rc.example")
    for (const p of pages) {
      expect(index).toContain(`https://rc.example/docs/${p.file}`)
      expect(full).toContain(p.md.split("\n")[0])
    }
  })

  it("the docsify shell pins every script it loads", () => {
    const html = readFileSync(join(SITE, "index.html"), "utf8")
    for (const m of html.matchAll(/src="(https:[^"]+)"/g)) expect(m[1]).toMatch(/@\d+\.\d+\.\d+\//)
  })
})
