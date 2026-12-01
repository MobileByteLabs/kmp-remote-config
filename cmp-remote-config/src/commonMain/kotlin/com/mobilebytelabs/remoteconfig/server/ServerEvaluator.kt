package com.mobilebytelabs.remoteconfig.server

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlin.time.ExperimentalTime
import kotlin.time.Instant

/*
 * The Kotlin twin of the TypeScript evaluator a backend runs over a published snapshot:
 * `_shared/condition.ts` (conditions), `_shared/resolve.ts` (overrides) and
 * `v1-configs/experiment.ts` (experiments). Every rule is a line-for-line port, and the jvmTest
 * suite holds it to the same truth tables — `contract/condition-vectors.json`,
 * `contract/resolve-vectors.json` and `contract/experiment-vectors.json` (generated from the TS) —
 * so a JVM backend, a Node backend and a device given one audience get one answer.
 *
 * Deliberately separate from [com.mobilebytelabs.remoteconfig.VersionCompare]: that one drops a
 * whole pre-release suffix, while the server rules read each dotted segment's leading digits.
 */

/** Who is asking. Every field is optional; a condition on an unknown field does not match. */
data class ServerAudience(
    val platform: String? = null,
    val screen: String? = null,
    val appVersion: String? = null,
    val build: Double? = null,
    val osVersion: String? = null,
    val country: String? = null,
    val locale: String? = null,
    val signals: Map<String, JsonElement> = emptyMap(),
    /** Epoch ms of the app's first open. */
    val firstOpen: Long? = null,
    /** The stable id percentage rollouts and experiments bucket on — the app's device id. */
    val device: String? = null,
    /** Clock override, for tests. */
    val at: String? = null,
)

@Serializable
data class SnapshotCondition(
    val id: String? = null,
    val name: String? = null,
    val predicate: JsonObject = JsonObject(emptyMap()),
)

@Serializable
data class SnapshotOverride(val priority: Int, val value: JsonElement, val condition: SnapshotCondition)

@Serializable
data class SnapshotParameter(
    val key: String,
    val type: String? = null,
    @SerialName("default_value") val defaultValue: JsonElement = JsonNull,
    val group: String? = null,
    val overrides: List<SnapshotOverride> = emptyList(),
    @SerialName("server_only") val serverOnly: Boolean = false,
)

@Serializable
data class SnapshotVariant(
    val id: String,
    val name: String = "",
    @SerialName("is_control") val isControl: Boolean = false,
    val weight: Double,
    val values: JsonObject = JsonObject(emptyMap()),
)

@Serializable
data class SnapshotExperiment(
    val id: String,
    val name: String = "",
    val mode: String = "split",
    @SerialName("traffic_percent") val trafficPercent: Double,
    @SerialName("goal_event") val goalEvent: String = "",
    val condition: SnapshotCondition? = null,
    val variants: List<SnapshotVariant> = emptyList(),
)

/** Which keys one experiment variant set for this audience — report an exposure for these. */
data class ExperimentKey(val experimentId: String, val variantId: String, val keys: List<String>)

object ServerEvaluator {

    /** FNV-1a 32-bit over UTF-16 code units, as `rollout.ts#fnv1a`. */
    fun fnv1a(input: String): Long {
        var h = 0x811c9dc5u
        for (c in input) {
            h = h xor c.code.toUInt()
            h *= 16777619u
        }
        return h.toLong()
    }

    /** `audience.ts#compareVersions`: each dotted segment's leading digits, anything else 0. */
    fun compareVersions(a: String, b: String): Int {
        val pa = a.split('.').map(::leadingInt)
        val pb = b.split('.').map(::leadingInt)
        for (i in 0 until maxOf(pa.size, pb.size)) {
            val d = pa.getOrElse(i) { 0 } - pb.getOrElse(i) { 0 }
            if (d != 0L) return if (d < 0) -1 else 1
        }
        return 0
    }

    // JS parseInt(s, 10) || 0: optional whitespace and sign, then digits.
    private fun leadingInt(s: String): Long {
        val t = s.trimStart()
        val m = Regex("^[+-]?\\d+").find(t) ?: return 0
        return m.value.toLongOrNull() ?: 0
    }

    private fun num(v: JsonElement?): Double? {
        val p = v as? JsonPrimitive ?: return null
        if (p is JsonNull) return null
        if (!p.isString) return p.doubleOrNull?.takeIf { it.isFinite() }
        val s = p.content.trim()
        return if (s.isEmpty()) null else s.toDoubleOrNull()?.takeIf { it.isFinite() }
    }

    /** `condition.ts#text`: a string by content, anything else by its JSON (whole numbers without ".0"). */
    private fun text(v: JsonElement): String = when {
        v is JsonPrimitive && v.isString -> v.content

        v is JsonPrimitive && v !is JsonNull && v.booleanOrNull == null -> {
            val d = v.doubleOrNull
            if (d != null && d.isFinite() && d == kotlin.math.floor(d) &&
                kotlin.math.abs(d) < 1e21
            ) {
                d.toLong().toString()
            } else {
                v.content
            }
        }

        else -> v.toString()
    }

    private fun normLocale(l: String) = l.trim().lowercase().replace('_', '-')

    @OptIn(ExperimentalTime::class)
    private fun parseMs(s: String): Long? = runCatching { Instant.parse(s).toEpochMilliseconds() }.getOrNull()
        ?: runCatching { Instant.parse("${s}T00:00:00Z").toEpochMilliseconds() }.getOrNull()

    private fun strings(p: JsonObject, key: String): List<String> =
        (p[key] as? JsonArray)?.mapNotNull { (it as? JsonPrimitive)?.contentOrNull } ?: emptyList()

    private fun str(p: JsonObject, key: String): String? = (p[key] as? JsonPrimitive)?.takeIf {
        it !is JsonNull
    }?.content?.takeIf { it.isNotEmpty() }

    private fun signalHolds(s: JsonObject, signals: Map<String, JsonElement>): Boolean {
        val key = str(s, "key") ?: return false
        val got = signals[key] ?: return false // missing fails closed, even for `ne`
        val want = s["value"] ?: JsonNull
        return when (str(s, "op")) {
            "eq" -> text(got) == text(want)

            "ne" -> text(got) != text(want)

            "in" -> want is JsonArray && want.any { text(it) == text(got) }

            "contains" ->
                got is JsonPrimitive && got.isString && want is JsonPrimitive && want.isString &&
                    got.content.contains(want.content)

            "gt", "gte", "lt", "lte" -> {
                val a = num(got) ?: return false
                val b = num(want) ?: return false
                when (str(s, "op")) {
                    "gt" -> a > b
                    "gte" -> a >= b
                    "lt" -> a < b
                    else -> a <= b
                }
            }

            else -> false
        }
    }

    /** `condition.ts#conditionMatches`. [bucketSeed] is `<app_id>:<parameter key>`, set by the resolver. */
    fun conditionMatches(p: JsonObject, a: ServerAudience, nowMs: Long, bucketSeed: String? = null): Boolean {
        strings(p, "platforms").takeIf { it.isNotEmpty() }?.let {
            if (a.platform.isNullOrEmpty() ||
                a.platform !in it
            ) {
                return false
            }
        }
        strings(p, "screens").takeIf { it.isNotEmpty() }?.let {
            if (a.screen.isNullOrEmpty() ||
                a.screen !in it
            ) {
                return false
            }
        }

        val minV = str(p, "min_app_version")
        val maxV = str(p, "max_app_version")
        if (minV != null || maxV != null) {
            val v = a.appVersion?.trim()
            if (v.isNullOrEmpty()) return false
            if (minV != null && compareVersions(v, minV) < 0) return false
            if (maxV != null && compareVersions(v, maxV) > 0) return false
        }

        val minB = num(p["min_build"])
        val maxB = num(p["max_build"])
        if (minB != null || maxB != null) {
            val b = a.build ?: return false
            if (minB != null && b < minB) return false
            if (maxB != null && b > maxB) return false
        }

        val minOs = str(p, "min_os_version")
        val maxOs = str(p, "max_os_version")
        if (minOs != null || maxOs != null) {
            val v = a.osVersion?.trim()
            if (v.isNullOrEmpty()) return false
            if (minOs != null && compareVersions(v, minOs) < 0) return false
            if (maxOs != null && compareVersions(v, maxOs) > 0) return false
        }

        strings(p, "countries").takeIf { it.isNotEmpty() }?.let { cs ->
            val c = a.country?.trim()?.uppercase()
            if (c.isNullOrEmpty() || cs.none { it.uppercase() == c }) return false
        }

        strings(p, "languages").takeIf { it.isNotEmpty() }?.let { ls ->
            val locale = a.locale ?: return false
            val loc = normLocale(locale)
            val primary = loc.split('-')[0]
            // "en" matches any English locale; "pt-BR" matches only Brazilian Portuguese.
            if (ls.none {
                    val want = normLocale(it)
                    if ('-' in want) want == loc else want == primary
                }
            ) {
                return false
            }
        }

        (p["signals"] as? JsonArray)?.takeIf { it.isNotEmpty() }?.let { sigs ->
            if (!sigs.all { it is JsonObject && signalHolds(it, a.signals) }) return false
        }

        val after = str(p, "first_open_after")
        val before = str(p, "first_open_before")
        if (after != null || before != null) {
            val f = a.firstOpen ?: return false
            if (after != null && f < (parseMs(after) ?: Long.MAX_VALUE)) return false
            if (before != null && f >= (parseMs(before) ?: Long.MIN_VALUE)) return false
        }

        val now = a.at?.let(::parseMs) ?: nowMs
        str(p, "starts_at")?.let { if (now < (parseMs(it) ?: Long.MAX_VALUE)) return false }
        str(p, "ends_at")?.let { if (now >= (parseMs(it) ?: Long.MIN_VALUE)) return false }

        num(p["percentile"])?.let { pct ->
            if (pct >= 100) return true
            if (pct <= 0 || a.device.isNullOrEmpty() || bucketSeed.isNullOrEmpty()) return false
            if (fnv1a("$bucketSeed:${a.device}") % 100 >= pct) return false
        }
        return true
    }

    /** `resolve.ts#resolveSnapshot`: per parameter the matching override with the LOWEST priority, else the default. */
    fun resolve(
        appId: String,
        parameters: List<SnapshotParameter>,
        audience: ServerAudience,
        nowMs: Long,
    ): Map<String, JsonElement> = parameters.associate { p ->
        val win = p.overrides.sortedBy { it.priority }
            .firstOrNull { conditionMatches(it.condition.predicate, audience, nowMs, "$appId:${p.key}") }
        p.key to (win?.value ?: p.defaultValue)
    }

    /** `experiment.ts#assign`: deterministic per (experiment, device); enrollment and variant hash independently. */
    fun assign(exp: SnapshotExperiment, device: String?, allocation: Map<String, Double>? = null): SnapshotVariant? {
        if (device.isNullOrEmpty() || exp.variants.isEmpty()) return null
        if (fnv1a("${exp.id}:enroll:$device") % 100 >= exp.trafficPercent) return null
        val weights = exp.variants.map { maxOf(0.0, allocation?.get(it.id) ?: it.weight) }
        val total = weights.sum()
        if (total <= 0) return null
        var point = (fnv1a("${exp.id}:variant:$device") % 10_000) * total / 10_000
        for (i in weights.indices) {
            if (point < weights[i]) return exp.variants[i]
            point -= weights[i]
        }
        return exp.variants.last()
    }

    /** `experiment.ts#applyExperiments`: snapshot order; a key an earlier experiment set is left alone. */
    fun applyExperiments(
        parameters: Map<String, JsonElement>,
        experiments: List<SnapshotExperiment>,
        audience: ServerAudience,
        allocations: Map<String, Map<String, Double>>,
        nowMs: Long,
    ): Pair<Map<String, JsonElement>, List<ExperimentKey>> {
        val out = parameters.toMutableMap()
        val claimed = mutableSetOf<String>()
        val keys = mutableListOf<ExperimentKey>()
        for (e in experiments) {
            if (e.condition != null && !conditionMatches(e.condition.predicate, audience, nowMs)) continue
            val v = assign(e, audience.device, if (e.mode == "bandit") allocations[e.id] else null) ?: continue
            val set = v.values.keys.filter { it in out && it !in claimed }
            if (set.isEmpty()) continue
            for (k in set) {
                out[k] = v.values.getValue(k)
                claimed += k
            }
            keys += ExperimentKey(e.id, v.id, set)
        }
        return out to keys
    }
}
