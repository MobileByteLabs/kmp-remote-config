import { readdirSync, readFileSync, statSync } from "fs"
import { join } from "path"

/**
 * No server action may call `revalidatePath`. On Cloudflare Pages (next-on-pages) it throws AFTER
 * the action's database write, so the write lands but the client receives a 500 and an
 * `undefined` result: "the button does nothing", while the change is already live. It was patched
 * out of two actions one at a time (tokens, onboarding) and survived in 27 others until the live
 * publish button hit it on 2026-11-28. Callers refresh with `router.refresh()` instead — every
 * page here is dynamic (it reads the session cookie), so a refresh is always fresh.
 */
function actionFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) return actionFiles(p)
    return name === "actions.ts" ? [p] : []
  })
}

test("no server action calls revalidatePath", () => {
  // Comments are stripped first: a note explaining why there is no call must not count as one.
  const code = (f: string) => readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "")
  const offenders = actionFiles(join(__dirname, "..", "app"))
    .filter((f) => /\brevalidatePath\s*\(/.test(code(f)))
  expect(offenders).toEqual([])
})
