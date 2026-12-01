package com.mobilebytelabs.remoteconfig.server

import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals

/**
 * The Kotlin server evaluator against the three truth tables the TypeScript and SQL are held to.
 * A failure here means a JVM backend would serve something a device or a Node backend does not.
 */
class ServerEvaluatorVectorsTest {

    private val json = Json { ignoreUnknownKeys = true }
    private fun contract(name: String) = json.parseToJsonElement(File("../contract/$name").readText()).jsonObject

    private fun JsonObject.str(k: String) = (this[k] as? JsonPrimitive)?.takeIf { it !is JsonNull }?.contentOrNull

    private fun audience(a: JsonObject) = ServerAudience(
        platform = a.str("platform"),
        screen = a.str("screen"),
        appVersion = a.str("app_version"),
        // TS num(): a number, or a numeric string.
        build = (a["build"] as? JsonPrimitive)?.takeIf {
            it !is JsonNull
        }?.let { if (it.isString) it.content.trim().takeIf(String::isNotEmpty)?.toDoubleOrNull() else it.doubleOrNull },
        osVersion = a.str("os_version"),
        country = a.str("country"),
        locale = a.str("locale"),
        signals = (a["signals"] as? JsonObject) ?: emptyMap(),
        firstOpen = (a["first_open"] as? JsonPrimitive)?.longOrNull,
        device = a.str("device"),
        at = a.str("at"),
    )

    // Whole numbers compare equal whether JSON wrote 50 or 50.0.
    private fun norm(e: JsonElement): JsonElement = when (e) {
        is JsonObject -> JsonObject(e.mapValues { norm(it.value) })

        is kotlinx.serialization.json.JsonArray -> kotlinx.serialization.json.JsonArray(e.map(::norm))

        is JsonPrimitive -> if (!e.isString && e !is JsonNull &&
            e.booleanOrNull == null
        ) {
            JsonPrimitive(e.content.toDouble())
        } else {
            e
        }
    }

    @Test
    fun every_condition_vector_matches_like_the_typescript_and_sql() {
        val vectors = contract("condition-vectors.json")["vectors"]!!.jsonArray
        val wrong = vectors.map { it.jsonObject }.filter { v ->
            val a = v["audience"]!!.jsonObject
            ServerEvaluator.conditionMatches(
                v["predicate"]!!.jsonObject,
                audience(a),
                System.currentTimeMillis(),
                a.str("bucket_seed"),
            ) !=
                v["expect"]!!.jsonPrimitive.booleanOrNull
        }.map { it.str("name") }
        assertEquals(emptyList(), wrong)
        assertEquals(58, vectors.size)
    }

    @Test
    fun every_resolve_vector_resolves_like_the_typescript_and_sql() {
        val t = contract("resolve-vectors.json")
        val params = json.decodeFromJsonElement(ListSerializer(SnapshotParameter.serializer()), t["parameters"]!!)
        for (c in t["cases"]!!.jsonArray.map { it.jsonObject }) {
            val got = ServerEvaluator.resolve(
                t.str("app_id")!!,
                params,
                audience(c["audience"]!!.jsonObject),
                System.currentTimeMillis(),
            )
            assertEquals(norm(c["expect"]!!), norm(JsonObject(got)), c.str("name"))
        }
    }

    @Test
    fun every_experiment_vector_assigns_the_variant_the_typescript_does() {
        val t = contract("experiment-vectors.json")
        val appId = t.str("app_id")!!
        val params = json.decodeFromJsonElement(ListSerializer(SnapshotParameter.serializer()), t["parameters"]!!)
        val exps = json.decodeFromJsonElement(ListSerializer(SnapshotExperiment.serializer()), t["experiments"]!!)
        val alloc = t["allocations"]!!.jsonObject.mapValues { (_, v) ->
            v.jsonObject.mapValues { it.value.jsonPrimitive.doubleOrNull!! }
        }
        val cases = t["cases"]!!.jsonArray.map { it.jsonObject }
        for (c in cases) {
            val a = audience(c["audience"]!!.jsonObject)
            val now = System.currentTimeMillis()
            val (values, keys) = ServerEvaluator.applyExperiments(
                ServerEvaluator.resolve(appId, params, a, now),
                exps,
                a,
                alloc,
                now,
            )
            val expect = c["expect"]!!.jsonObject
            assertEquals(norm(expect["parameters"]!!), norm(JsonObject(values)), a.toString())
            val expectKeys = expect["experiment_keys"]!!.jsonArray.map {
                val o = it.jsonObject
                ExperimentKey(
                    o.str("experiment_id")!!,
                    o.str("variant_id")!!,
                    o["keys"]!!.jsonArray.map { k ->
                        k.jsonPrimitive.content
                    },
                )
            }
            assertEquals(expectKeys, keys, a.toString())
        }
        assertEquals(25, cases.size)
    }

    @Test
    fun fnv1a_matches_the_typescript_buckets() {
        val buckets = contract("condition-vectors.json")["buckets"]!!.jsonArray.map { it.jsonObject }
        for (b in buckets) {
            assertEquals(
                b["bucket"]!!.jsonPrimitive.longOrNull,
                ServerEvaluator.fnv1a("${b.str("seed")}:${b.str("device")}") % 100,
                b.toString(),
            )
        }
    }
}
