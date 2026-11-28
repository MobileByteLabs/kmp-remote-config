package com.mobilebytelabs.remoteconfig.network

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonPrimitive

/**
 * One reported interaction with a delivered config.
 *
 * `eventId` is client-generated and the server dedupes on it (ring-buffered, last 50 per
 * impression row). It must be unique PER EVENT, not per config: `dismiss` and `ack` are
 * idempotent state transitions, but `impression` increments a counter — a genuine second
 * showing must count twice while a network retry of the first must not. Deduping on
 * (config, device, type) instead would silently cap every config at one impression.
 */
@Serializable
data class ConfigEvent(
    @SerialName("event_id") val eventId: String,
    /** impression · dismiss · ack · action — or an analytics kind: fetch · activate · param_exposure · custom · kill_switch */
    val type: String,
    /** ISO-8601 UTC. */
    val at: String,
    /** Required for the four UI kinds, absent otherwise. */
    @SerialName("config_id") val configId: String? = null,
    /** `fetch` only: success · failure · throttled · disabled. */
    val status: String? = null,
    /** `param_exposure` only. */
    @SerialName("param_key") val paramKey: String? = null,
    @SerialName("experiment_id") val experimentId: String? = null,
    @SerialName("variant_id") val variantId: String? = null,
    /** `custom` only: snake_case, with at most ten primitive [params]. */
    val name: String? = null,
    val params: Map<String, JsonPrimitive>? = null,
)

@Serializable
internal data class EventBatch(
    @SerialName("device_id") val deviceId: String,
    val events: List<ConfigEvent>,
)
