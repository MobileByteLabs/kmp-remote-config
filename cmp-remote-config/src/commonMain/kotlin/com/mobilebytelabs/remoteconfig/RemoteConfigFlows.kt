package com.mobilebytelabs.remoteconfig

import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch

/**
 * Realtime updates as a cold [Flow]: collecting opens the socket, cancelling the collector closes it.
 * The keys are FETCHED, not active — call [RemoteConfig.activate] to apply them (or use [applyUpdates]).
 */
val RemoteConfig.updates: Flow<ConfigUpdate>
    get() = callbackFlow {
        val registration = addOnConfigUpdateListener(
            object : ConfigUpdateListener {
                override fun onUpdate(update: ConfigUpdate) {
                    trySend(update)
                }
            },
        )
        awaitClose { registration.remove() }
    }

/** Activate every realtime update as it arrives. Suspends until the calling scope is cancelled. */
suspend fun RemoteConfig.applyUpdates() {
    updates.collect { activate() }
}

/**
 * The usual start: fetch and activate once, then keep applying realtime updates, inside [scope]
 * (an application scope, `viewModelScope`, or a `LaunchedEffect`). Cancel the job to stop.
 */
fun RemoteConfig.start(scope: CoroutineScope): Job = scope.launch {
    fetchAndActivate()
    applyUpdates()
}

/** The active value of [key], re-emitted whenever an activation changes it. */
fun RemoteConfig.valueFlow(key: String): Flow<RemoteConfigValue> =
    activations.map { getValue(key) }.distinctUntilChanged { a, b -> a.toString() == b.toString() }

fun RemoteConfig.stringFlow(key: String): Flow<String> = valueFlow(key).map { it.asString() }.distinctUntilChanged()

fun RemoteConfig.booleanFlow(key: String): Flow<Boolean> = valueFlow(key).map { it.asBoolean() }.distinctUntilChanged()

fun RemoteConfig.longFlow(key: String): Flow<Long> = valueFlow(key).map { it.asLong() }.distinctUntilChanged()

fun RemoteConfig.doubleFlow(key: String): Flow<Double> = valueFlow(key).map { it.asDouble() }.distinctUntilChanged()
