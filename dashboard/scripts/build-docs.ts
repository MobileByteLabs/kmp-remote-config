/**
 * prebuild: publishes ../docs/site as the static docsify site at /docs/, and writes /llms.txt and
 * /llms-full.txt from the same Markdown. All three outputs are gitignored — docs/site is the source.
 */
import { cpSync, rmSync, writeFileSync } from "node:fs"
import { llmsFull, llmsIndex, loadSite } from "../lib/docs/site.ts"

const ORIGIN = process.env.RCONFIG_DOCS_ORIGIN ?? "https://rconfig.mobilebytesensei.com"
const src = new URL("../../docs/site/", import.meta.url).pathname
const pub = new URL("../public/", import.meta.url).pathname

rmSync(pub + "docs", { recursive: true, force: true })
cpSync(src, pub + "docs", { recursive: true })
const pages = loadSite(src)
writeFileSync(pub + "llms.txt", llmsIndex(pages, ORIGIN))
writeFileSync(pub + "llms-full.txt", llmsFull(pages, ORIGIN))
console.log(`docs: ${pages.length} pages → public/docs, llms.txt, llms-full.txt`)
