/**
 * Wires the rconfig SDK into an existing codebase — the engine behind `rconfig init` (CLI) and the
 * `detect_project` / `integrate_project` MCP tools, so a person and an agent get the same result.
 *
 * Pure over a file map: it never touches disk. Every patch is idempotent — a dependency is added
 * only when absent, a setup file only when missing — so running it twice changes nothing.
 *
 * The generated code follows the app, not the other way round: one `RConfigCore` per app, provided
 * through the DI the project already uses (Koin, Hilt, Dagger, or none), read as Flow / suspend in
 * Kotlin and as Compose state or a lifecycle-scoped collect depending on the UI toolkit.
 */
export type ProjectType = "kmp" | "android" | "ios" | "desktop" | "web"
export type DependencyInjection = "koin" | "hilt" | "dagger" | "none"
export type UiToolkit = "compose" | "views" | "swing" | "swiftui" | "dom" | "none"

/** Relative path → contents, for the files that decide the project type (build files, manifests). */
export type FileMap = Record<string, string>

export type Detection = {
  type: ProjectType
  /** The module that receives the dependency (a dir, "" for the root). */
  module: string
  packageName: string | null
  language: "kotlin" | "java" | "swift" | "typescript"
  di: DependencyInjection
  ui: UiToolkit
  evidence: string
}

export type Patch = { path: string; action: "create" | "modify"; after: string; before?: string }

export type Plan = { detection: Detection; patches: Patch[]; nextSteps: string[] }

export const SDK_VERSION = "5.0.0"
const MAVEN = "io.github.mobilebytelabs"
const KTOR = "3.2.1"
const SAMPLE_KEY = "welcome_message"
const SAMPLE_DEFAULT = "Hello from rconfig"

const dirOf = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "")
const join = (...p: string[]) => p.filter(Boolean).join("/")
const isGradle = (p: string) => /(^|\/)build\.gradle(\.kts)?$/.test(p)
const KMP = /kotlin\("multiplatform"\)|kotlinMultiplatform|org\.jetbrains\.kotlin\.multiplatform/
const ANDROID_APP = /com\.android\.application|android\.application|androidApplication/

function packageFrom(text: string): string | null {
  return text.match(/applicationId\s*=?\s*"([^"]+)"/)?.[1] ?? text.match(/namespace\s*=?\s*"([^"]+)"/)?.[1] ?? null
}

/** Hilt before Dagger: Hilt's own coordinates contain "dagger". */
function diFrom(text: string): DependencyInjection {
  if (/hilt/i.test(text)) return "hilt"
  if (/koin/i.test(text)) return "koin"
  if (/dagger/i.test(text)) return "dagger"
  return "none"
}

const usesCompose = (text: string) => /compose/i.test(text)

/** Decides what kind of project this is, from the files that say so. */
export function detectProject(files: FileMap): Detection | null {
  const paths = Object.keys(files).sort((a, b) => a.split("/").length - b.split("/").length)
  const gradle = paths.filter(isGradle)
  const androidPkg = gradle.map((p) => packageFrom(files[p])).find(Boolean) ?? null
  // A plugin applied in the root build (`alias(libs.plugins.hilt) apply false`) still names it.
  const root = gradle.filter((p) => !p.includes("/")).map((p) => files[p]).join("\n")

  const kmp = gradle.find((p) => KMP.test(files[p]) && /commonMain/.test(files[p]))
  if (kmp) {
    const text = files[kmp]
    return {
      type: "kmp", module: dirOf(kmp), packageName: androidPkg, language: "kotlin",
      di: diFrom(text) === "koin" ? "koin" : "none", ui: usesCompose(text) ? "compose" : "none",
      evidence: `${kmp} applies the Kotlin Multiplatform plugin`,
    }
  }
  const android = gradle.find((p) => ANDROID_APP.test(files[p]))
  if (android) {
    const text = files[android]
    return {
      type: "android", module: dirOf(android), packageName: packageFrom(text) ?? androidPkg,
      language: /kotlin/.test(text) ? "kotlin" : "java", di: diFrom(text + "\n" + root),
      ui: usesCompose(text) ? "compose" : "views", evidence: `${android} applies com.android.application`,
    }
  }
  const desktop = gradle.find((p) => /mainClass|application\b|org\.jetbrains\.compose/.test(files[p]))
  if (desktop) {
    const text = files[desktop]
    return {
      type: "desktop", module: dirOf(desktop), packageName: text.match(/group\s*=\s*"([^"]+)"/)?.[1] ?? null,
      language: /kotlin/.test(text) ? "kotlin" : "java", di: diFrom(text) === "koin" ? "koin" : "none",
      ui: usesCompose(text) ? "compose" : "swing", evidence: `${desktop} builds a JVM application`,
    }
  }
  const pbx = paths.find((p) => p.endsWith(".pbxproj"))
  const spm = paths.find((p) => /(^|\/)Package\.swift$/.test(p))
  if (pbx || spm) {
    const bundle = pbx ? files[pbx].match(/PRODUCT_BUNDLE_IDENTIFIER = "?([A-Za-z0-9.\-]+)"?;/)?.[1] ?? null : null
    const swiftDir = dirOf(paths.find((p) => /App\.swift$/.test(p)) ?? paths.find((p) => p.endsWith(".swift")) ?? "")
    return { type: "ios", module: swiftDir, packageName: bundle, language: "swift", di: "none", ui: "swiftui", evidence: `${pbx ?? spm} is an Apple project` }
  }
  const pkg = paths.find((p) => /(^|\/)package\.json$/.test(p))
  if (pkg) {
    let name: string | null = null
    try { name = JSON.parse(files[pkg]).name ?? null } catch { /* keep null */ }
    return { type: "web", module: dirOf(pkg), packageName: name, language: "typescript", di: "none", ui: "dom", evidence: `${pkg} is a JavaScript project` }
  }
  return null
}

/** Inserts `line` as the first statement inside the first block opened by `opener`, unless present. */
function addToBlock(text: string, opener: RegExp, line: string): string | null {
  const m = opener.exec(text)
  if (!m) return null
  const at = m.index + m[0].length
  const indent = (text.slice(text.lastIndexOf("\n", m.index) + 1, m.index).match(/^\s*/)?.[0] ?? "") + "    "
  return `${text.slice(0, at)}\n${indent}${line}${text.slice(at)}`
}

export type IntegrateInput = { key: string; packageName: string; appVersion?: string }

/** How to read once the instance exists — identical whichever way it was wired. */
const READ_STEPS = (ui: UiToolkit, inject: string) => [
  `Get it: ${inject} — every path returns the same instance.`,
  "In a ViewModel: `val welcome = remoteConfig.stringFlow(RConfigKeys.WELCOME_MESSAGE).stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), \"\")`; one-off reads are `remoteConfig.getString(…)`, and `suspend fun fetchAndActivate()` refreshes on demand.",
  ui === "compose"
    ? "In Compose: `val welcome by viewModel.welcome.collectAsStateWithLifecycle()`, or straight from the instance `val welcome by remoteConfig.collectStringAsState(RConfigKeys.WELCOME_MESSAGE)`; put `RConfigTemplateHost()` once at the root for server-driven dialogs and banners."
    : ui === "swing"
      ? "In Swing: `scope.launch { remoteConfig.stringFlow(RConfigKeys.WELCOME_MESSAGE).collect { label.text = it } }` (MainScope runs on the Swing thread); add `RConfigSwing.templatePanel()` to your frame."
      : ui === "views"
        ? "In an Activity/Fragment: `lifecycleScope.launch { repeatOnLifecycle(Lifecycle.State.STARTED) { viewModel.welcome.collect { binding.title.text = it } } }`; add `RConfigViews.templateHost(this)` over your root layout for server-driven dialogs and banners."
        : "Without UI: `remoteConfig.stringFlow(RConfigKeys.WELCOME_MESSAGE).collect { … }` in any coroutine.",
]

const INJECT: Record<DependencyInjection, string> = {
  hilt: "`@Inject constructor(private val remoteConfig: RemoteConfig)` in a @HiltViewModel or any injected class",
  dagger: "`@Inject constructor(private val remoteConfig: RemoteConfig)` in any class your component builds",
  koin: "`koinInject<RemoteConfig>()` in Compose, `class HomeViewModel(private val remoteConfig: RemoteConfig)` + `viewModelOf(::HomeViewModel)`, or `get()` in a definition",
  none: "`RemoteConfig.instance` anywhere, or pass it into your ViewModel's constructor",
}

/** The patches that wire rconfig in, given what `detectProject` found. Idempotent. */
export function planIntegration(files: FileMap, d: Detection, input: IntegrateInput): Plan {
  const patches: Patch[] = []
  const steps: string[] = []
  const version = input.appVersion ?? "1.0.0"
  const addDeps = (deps: string[], opener: RegExp, where: string) => {
    const build = [join(d.module, "build.gradle.kts"), join(d.module, "build.gradle")].find((p) => p in files)
    if (!build) { steps.push(`Add to ${where}: ${deps.join(", ")}`); return }
    let text = files[build]
    for (const dep of [...deps].reverse()) {
      const coordinate = dep.match(/"([^"]+)"/)![1]
      if (text.includes(coordinate.split(":").slice(0, 2).join(":"))) continue
      const next = addToBlock(text, opener, dep)
      if (next === null) { steps.push(`Add ${dep} to ${where} in ${build}`); continue }
      text = next
    }
    if (text !== files[build]) patches.push({ path: build, action: "modify", before: files[build], after: text })
  }
  const create = (path: string, body: string) => { if (!(path in files)) patches.push({ path, action: "create", after: body }) }

  switch (d.type) {
    case "kmp": {
      // The Koin install and the Compose surface both live in the -compose artifact.
      const artifact = d.ui === "compose" || d.di === "koin" ? "cmp-remote-config-compose" : "cmp-remote-config"
      addDeps([`implementation("${MAVEN}:${artifact}:${SDK_VERSION}")`], /commonMain\.dependencies\s*\{/, "commonMain.dependencies")
      create(join(d.module, "src/commonMain/kotlin/rconfig/RConfigSetup.kt"), kmpSetup(input, version, d))
      steps.push(d.di === "koin"
        ? "Add rconfigModule to startKoin { modules(…) } — the one initialisation; it uses the HttpClient in your graph if there is one."
        : "Call `initRemoteConfig(httpClient)` once at startup (an HttpClient on each target's engine) — the one initialisation.",
        d.ui === "compose"
          ? "Call `RConfigRoot()` once at the root of your UI: fetch, live updates while composed, server-driven templates."
          : "Call `remoteConfig.start(appScope)` once: fetch, then live updates.",
        ...READ_STEPS(d.ui, INJECT[d.di]))
      break
    }
    case "android":
    case "desktop": {
      const android = d.type === "android"
      const deps = [
        `implementation("${MAVEN}:cmp-remote-config:${SDK_VERSION}")`,
        `implementation("${MAVEN}:cmp-remote-config-compose:${SDK_VERSION}")`,
        `implementation("io.ktor:${android ? "ktor-client-okhttp" : "ktor-client-cio"}:${KTOR}")`,
      ]
      if (android && d.language === "kotlin") deps.push(`implementation("androidx.lifecycle:lifecycle-process:2.8.7")`)
      if (!android && d.ui === "swing") deps.push(`implementation("org.jetbrains.kotlinx:kotlinx-coroutines-swing:1.11.0")`)
      addDeps(deps, /^dependencies\s*\{/m, "dependencies")
      if (d.language === "kotlin") {
        create(join(d.module, "src/main/kotlin/rconfig/RConfigSetup.kt"), android ? androidSetup(input, d) : desktopSetup(input, version, d))
        steps.push(...(android ? androidSteps(d) : desktopSteps(d)))
      } else {
        create(join(d.module, "src/main/java/rconfig/RConfigSetup.java"), javaSetup(input, version, d))
        if (d.di === "hilt" || d.di === "dagger") create(join(d.module, "src/main/java/rconfig/RConfigModule.java"), javaModule(d))
        steps.push(
          d.di === "hilt" ? "Inject RConfig where needed (@Inject RConfig rc); RConfigModule installs it in SingletonComponent."
            : d.di === "dagger" ? "Add RConfigModule to your @Component(modules = …) and inject RConfig where needed."
              : android ? "Call RConfigSetup.start() in Application.onCreate." : "Call RConfigSetup.start() in main().",
          `Read with rc.getString(…) after fetchAndActivate's callback (on the ${android ? "main" : "AWT event"} thread); listen with rc.addOnConfigUpdateListener(…) and call rc.activate() in it.`,
          android ? "Add RConfigViews.templateHost(context, rc) over your root layout for server-driven dialogs and banners."
            : "Add RConfigSwing.templatePanel(rc) to your frame for server-driven dialogs and banners.",
        )
      }
      steps.push("The SDK is Java 21 bytecode — compile with a Java 21 toolchain.")
      break
    }
    case "ios": {
      create(join(d.module, "RConfigSetup.swift"), iosSetup(input))
      steps.push("Add the Swift package (File → Add Package Dependencies → this repository, product RConfig) or `pod 'RConfig'`.",
        "Call RConfigSetup.start() in your App's init, `.task { for await _ in RConfig.shared.updates { … } }` for live updates, and add RConfigTemplateView() over your root view.")
      break
    }
    case "web": {
      const pkgPath = join(d.module, "package.json")
      const pkg = JSON.parse(files[pkgPath])
      if (!pkg.dependencies?.["@mobilebytelabs/rconfig"]) {
        pkg.dependencies = { ...(pkg.dependencies ?? {}), "@mobilebytelabs/rconfig": `^${SDK_VERSION}` }
        patches.push({ path: pkgPath, action: "modify", before: files[pkgPath], after: JSON.stringify(pkg, null, 2) + "\n" })
      }
      const src = Object.keys(files).some((p) => p.startsWith(join(d.module, "src/"))) ? join(d.module, "src") : d.module
      create(join(src, "rconfig.ts"), webSetup(input, version))
      steps.push("Run your package manager's install, then import { rc, startRConfig } from './rconfig' and await startRConfig() at boot.")
      break
    }
  }
  steps.push(`Register ${input.packageName} under Platforms in the dashboard (Android: add your signing fingerprints).`)
  return { detection: d, patches, nextSteps: steps }
}

function androidSteps(d: Detection): string[] {
  const init = {
    hilt: "Initialisation is RConfigModule (installed in SingletonComponent). In your @HiltAndroidApp Application: `@Inject lateinit var remoteConfig: RemoteConfig`, then `remoteConfig.syncWhileForeground()` in onCreate().",
    dagger: "Add RConfigModule to your @Component(modules = […]); inject RemoteConfig into your Application and call `remoteConfig.syncWhileForeground()` in onCreate().",
    koin: "Add rconfigModule to startKoin { modules(…) } — startKoin is the one initialisation; then `get<RemoteConfig>().syncWhileForeground()` in Application.onCreate().",
    none: "In Application.onCreate(): `initRemoteConfig().syncWhileForeground()` — the one initialisation.",
  }[d.di]
  return [init, ...READ_STEPS(d.ui, INJECT[d.di])]
}

function desktopSteps(d: Detection): string[] {
  const init = d.di === "koin"
    ? "Add rconfigModule to startKoin { modules(…) } — the one initialisation."
    : "Call `initRemoteConfig()` once in main() — the one initialisation."
  const start = d.ui === "compose"
    ? "In your root composable: `RConfigRoot()` (fetch, live updates while composed, server-driven templates)."
    : "In main(): `val scope = MainScope(); remoteConfig.start(scope)` — fetch, then live updates."
  return [init, start, ...READ_STEPS(d.ui, INJECT[d.di])]
}

/** Applies a plan to a file map (tests, dry runs) — the CLI writes the same `after` texts to disk. */
export function applyPlan(files: FileMap, plan: Plan): FileMap {
  const out = { ...files }
  for (const p of plan.patches) out[p.path] = p.after
  return out
}

/** A readable patch for --dry-run and the MCP tool result. */
export function describePlan(plan: Plan): string {
  const d = plan.detection
  const lines = [`Project: ${d.type} · ${d.language} · DI ${d.di} · UI ${d.ui} (${d.evidence})`]
  if (plan.patches.length === 0) lines.push("Already integrated — nothing to change.")
  for (const p of plan.patches) {
    lines.push("", `${p.action === "create" ? "+++ create" : "*** modify"} ${p.path}`)
    if (p.action === "create") lines.push(...p.after.split("\n").map((l) => `+ ${l}`))
    else {
      const before = new Set(p.before!.split("\n"))
      lines.push(...p.after.split("\n").filter((l) => !before.has(l)).map((l) => `+ ${l}`))
    }
  }
  lines.push("", "Next:", ...plan.nextSteps.map((s) => `- ${s}`))
  return lines.join("\n")
}

const header = (c: string) => `${c} Added by \`rconfig init\`. \`${SAMPLE_KEY}\` exists in your product; edit it in the dashboard and publish.`

const imports = (list: string[]) => [...new Set(list)].sort().map((i) => `import ${i}`).join("\n")

const KEYS = `/** Parameter keys, in one place. */
object RConfigKeys {
    const val WELCOME_MESSAGE = "${SAMPLE_KEY}"
}`

const DEFAULTS = `defaults = mapOf(RConfigKeys.WELCOME_MESSAGE to "${SAMPLE_DEFAULT}")`

const KOIN = `
/** Add to startKoin { modules(…) }. Binds RemoteConfig (and RConfigCore) as singletons. */
val rconfigModule = module {
    remoteConfig(rconfigOptions)
}
`

/** One file per project: keys, options, and the wiring for the DI the project uses. */
function kotlinSetup(o: {
  i: IntegrateInput; d: Detection; version?: string; platform?: string
  engine?: { import: string; expr: string }; extra?: string[]; extraBody?: string
}): string {
  const { i, d } = o
  const list = [
    "com.mobilebytelabs.remoteconfig.RConfigOptions", "com.mobilebytelabs.remoteconfig.RemoteConfig", ...(o.extra ?? []),
  ]
  // Koin resolves the client itself (the graph's, else the engine on the classpath).
  if (d.di !== "koin") list.push("io.ktor.client.HttpClient", ...(o.engine ? [o.engine.import] : []))
  const client = o.engine ? o.engine.expr : "httpClient"
  const initParams = o.engine ? "" : "httpClient: HttpClient"
  let wiring: string
  switch (d.di) {
    case "koin":
      list.push("com.mobilebytelabs.remoteconfig.remoteConfig", "org.koin.dsl.module")
      wiring = KOIN
      break
    case "hilt":
    case "dagger":
      list.push("dagger.Module", "dagger.Provides", "javax.inject.Singleton")
      if (d.di === "hilt") list.push("dagger.hilt.InstallIn", "dagger.hilt.components.SingletonComponent")
      wiring = `
/** The one initialisation: inject RemoteConfig anywhere your graph reaches. */
@Module${d.di === "hilt" ? "\n@InstallIn(SingletonComponent::class)" : ""}
object RConfigModule {
    @Provides
    @Singleton
    fun remoteConfig(): RemoteConfig = initRemoteConfig()
}
`
      break
    default:
      wiring = ""
  }
  // Koin builds the instance itself; every other path goes through initRemoteConfig().
  const init = d.di === "koin" ? "" : `
/** Creates the app's one instance (later calls return it). Afterwards \`RemoteConfig.instance\` works anywhere too. */
fun initRemoteConfig(${initParams}): RemoteConfig = RemoteConfig.initialize(rconfigOptions, ${client})
`
  const version = o.version ? `

/** Keep in step with your release version — the server targets by it. */
const val APP_VERSION = "${o.version}"` : ""
  const args = o.version ? `PUBLISHABLE_KEY, "${i.packageName}", APP_VERSION` : `PUBLISHABLE_KEY, "${i.packageName}"`
  return `${header("//")}
package rconfig

${imports(list)}

${KEYS}

// A publishable key is not a secret: the server binds it to your registered package${d.type === "android" ? " and signing certificate" : ""}.
private const val PUBLISHABLE_KEY = "${i.key}"${version}

/** Everything the SDK needs to start.${o.version ? "" : " The version is read from the app (versionName)."} */
val rconfigOptions = RConfigOptions(${args}).apply {
${o.platform ? `    platform = "${o.platform}"\n` : ""}    ${DEFAULTS}
}
${init}${wiring}${o.extraBody ?? ""}`
}

function kmpSetup(i: IntegrateInput, version: string, d: Detection): string {
  const compose = d.ui === "compose"
  return kotlinSetup({
    i, d, version,
    extra: compose ? ["androidx.compose.runtime.Composable", "androidx.compose.runtime.LaunchedEffect",
      "com.mobilebytelabs.remoteconfig.start", "com.mobilebytelabs.remoteconfig.ui.RConfigTemplateHost"] : [],
    extraBody: compose ? ROOT : "",
  })
}

const ROOT = `
/** Once at the root of your UI: fetches, applies live updates while composed, shows server-driven templates. */
@Composable
fun RConfigRoot(remoteConfig: RemoteConfig = RemoteConfig.instance) {
    LaunchedEffect(remoteConfig) { remoteConfig.start(this) }
    RConfigTemplateHost()
}
`

function androidSetup(i: IntegrateInput, d: Detection): string {
  return kotlinSetup({
    i, d,
    engine: { import: "io.ktor.client.engine.okhttp.OkHttp", expr: "HttpClient(OkHttp)" },
    extra: ["androidx.lifecycle.Lifecycle", "androidx.lifecycle.ProcessLifecycleOwner", "androidx.lifecycle.lifecycleScope",
      "androidx.lifecycle.repeatOnLifecycle", "com.mobilebytelabs.remoteconfig.applyUpdates", "kotlinx.coroutines.launch"],
    extraBody: `
/**
 * Fetch when the app comes to the foreground and apply live updates while it stays there; the socket
 * closes in the background. Call once from Application.onCreate().
 */
fun RemoteConfig.syncWhileForeground() {
    val app = ProcessLifecycleOwner.get()
    app.lifecycleScope.launch {
        app.repeatOnLifecycle(Lifecycle.State.STARTED) {
            fetchAndActivate()
            applyUpdates()
        }
    }
}
`,
  })
}

function desktopSetup(i: IntegrateInput, version: string, d: Detection): string {
  const compose = d.ui === "compose"
  return kotlinSetup({
    i, d, version, platform: "desktop",
    engine: { import: "io.ktor.client.engine.cio.CIO", expr: "HttpClient(CIO)" },
    extra: compose ? ["androidx.compose.runtime.Composable", "androidx.compose.runtime.LaunchedEffect",
      "com.mobilebytelabs.remoteconfig.start", "com.mobilebytelabs.remoteconfig.ui.RConfigTemplateHost"] : [],
    extraBody: compose ? ROOT : "",
  })
}

function javaSetup(i: IntegrateInput, version: string, d: Detection): string {
  return `${header("//")}
package rconfig;

import com.mobilebytelabs.remoteconfig.RConfigOptions;
import com.mobilebytelabs.remoteconfig.java.RConfig;
import java.util.Map;

public final class RConfigSetup {
    private RConfigSetup() {}

    public static final String WELCOME_MESSAGE = "${SAMPLE_KEY}";

    /** Creates the app's single instance; later calls return it. Callbacks arrive on the ${d.type === "android" ? "main" : "AWT event"} thread. */
    public static RConfig start() {
        // A publishable key is not a secret: the server binds it to your registered package.
        RConfigOptions options = new RConfigOptions("${i.key}", "${i.packageName}", "${version}");
        options.setPlatform("${d.type === "android" ? "android" : "desktop"}");
        options.setDefaults(Map.of(WELCOME_MESSAGE, "${SAMPLE_DEFAULT}"));
        RConfig rc = RConfig.initialize(options);
        rc.fetchAndActivate((changed, error) -> { });
        rc.addOnConfigUpdateListener(update -> rc.activate());
        return rc;
    }
}
`
}

function javaModule(d: Detection): string {
  return `${header("//")}
package rconfig;

import com.mobilebytelabs.remoteconfig.java.RConfig;
import dagger.Module;
import dagger.Provides;
${d.di === "hilt" ? "import dagger.hilt.InstallIn;\nimport dagger.hilt.components.SingletonComponent;\n" : ""}import javax.inject.Singleton;

@Module${d.di === "hilt" ? "\n@InstallIn(SingletonComponent.class)" : ""}
public final class RConfigModule {
    @Provides
    @Singleton
    static RConfig rconfig() {
        return RConfigSetup.start();
    }
}
`
}

function iosSetup(i: IntegrateInput): string {
  return `${header("//")}
import RConfig

enum RConfigKeys {
    static let welcomeMessage = "${SAMPLE_KEY}"
}

enum RConfigSetup {
    // A publishable key is not a secret: the server binds it to your registered bundle id.
    static func start() {
        RConfig.configure(publishableKey: "${i.key}", packageName: "${i.packageName}",
                          defaults: [RConfigKeys.welcomeMessage: "${SAMPLE_DEFAULT}"])
    }
}
`
}

function webSetup(i: IntegrateInput, version: string): string {
  return `${header("//")}
import { RConfig, renderTemplates } from "@mobilebytelabs/rconfig"

export const KEYS = { welcomeMessage: "${SAMPLE_KEY}" } as const

// A publishable key is not a secret: restrict it to your site's origin under Platforms → Web.
export const rc = new RConfig("${i.key}", "${i.packageName}", "${version}", {
  defaults: { [KEYS.welcomeMessage]: "${SAMPLE_DEFAULT}" },
})

/** Fetch + apply, apply live updates, show any delivered template in \`container\`, flush analytics when the tab hides. */
export async function startRConfig(container: HTMLElement = document.body): Promise<string> {
  await rc.fetchAndActivate()
  rc.onConfigUpdate(() => rc.activate())
  document.addEventListener("visibilitychange", () => { if (document.hidden) void rc.flushEvents() })
  await renderTemplates(container, rc)
  return rc.getString(KEYS.welcomeMessage)
}
`
}
