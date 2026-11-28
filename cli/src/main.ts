import { chmodSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { createApiClient } from "../../mcp/src/operations.ts"
import { run } from "./cli.ts"

const URL_ = process.env.RCONFIG_URL ?? "https://gohifhjcvsawcdhcpbkw.supabase.co/functions/v1"
const CREDENTIALS = join(homedir(), ".config", "rconfig", "credentials")

function storedToken(): string | undefined {
  try { return readFileSync(CREDENTIALS, "utf8").trim() || undefined } catch { return undefined }
}

/** Read a line without echoing it — the token never lands in the terminal or shell history. */
async function hidden(prompt: string): Promise<string> {
  process.stderr.write(prompt)
  const stdin = process.stdin
  if (!stdin.isTTY) {
    let s = ""
    for await (const chunk of stdin) s += chunk
    return s.trim()
  }
  stdin.setRawMode(true)
  stdin.resume()
  let s = ""
  return new Promise((resolve) => {
    stdin.on("data", (b: Buffer) => {
      for (const ch of b.toString("utf8")) {
        if (ch === "\r" || ch === "\n") {
          stdin.setRawMode(false); stdin.pause(); process.stderr.write("\n"); resolve(s.trim()); return
        }
        if (ch === "\u0003") process.exit(130)
        if (ch === "\u007f") s = s.slice(0, -1)
        else s += ch
      }
    })
  })
}

async function login(): Promise<number> {
  const token = await hidden("rcp_ access token (Account → Access Tokens): ")
  if (!/^rcp_[A-Za-z0-9]{40}$/.test(token)) {
    process.stderr.write(/^rck_/.test(token)
      ? "that is a publishable key (rck_…), which is PUBLIC and belongs in your app's source. Use an rcp_ access token.\n"
      : "that is not an rcp_ access token.\n")
    return 2
  }
  mkdirSync(join(homedir(), ".config", "rconfig"), { recursive: true, mode: 0o700 })
  writeFileSync(CREDENTIALS, token + "\n", { mode: 0o600 })
  chmodSync(CREDENTIALS, 0o600)
  process.stderr.write(`saved to ${CREDENTIALS} (0600)\n`)
  return 0
}

const argv = process.argv.slice(2)
const code = argv[0] === "login"
  ? await login()
  : await run(argv, {
    client: (token) => createApiClient(URL_, token),
    token: () => process.env.RCONFIG_TOKEN || storedToken(),
    out: (s) => process.stdout.write(s + "\n"),
    err: (s) => process.stderr.write(s + "\n"),
    readFile: (p) => readFileSync(p, "utf8"),
    writeFile: (p, s) => writeFileSync(p, s),
    cwd: () => process.cwd(),
  })
process.exit(code)
