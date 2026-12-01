package com.mobilebytelabs.remoteconfig

import com.mobilebytelabs.remoteconfig.local.RemoteConfigLocalStore
import com.mobilebytelabs.remoteconfig.model.DeviceImpression
import com.mobilebytelabs.remoteconfig.model.RemoteConfigItem
import com.russhwolf.settings.MapSettings
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

/** A dismissal covers the version the user saw; an operator's edit (higher version) shows again. */
class DismissalVersionTest {

    private val settings = MapSettings()
    private val store = RemoteConfigLocalStore(settings)
    private val evaluator = RemoteConfigEvaluator(store)

    private fun item(version: Int) = RemoteConfigItem(
        id = "a",
        template = "announcement",
        display = "dialog",
        maxImpressions = 0,
        cooldownHours = 0,
        version = version,
    )

    @Test
    fun a_dismissed_version_stays_hidden() {
        store.markDismissed("a", 1)
        assertNull(evaluator.evaluate(listOf(item(1))))
    }

    @Test
    fun an_edited_config_shows_again_after_the_old_version_was_dismissed() {
        store.markDismissed("a", 1)
        assertEquals("a", evaluator.evaluate(listOf(item(2)))?.id)
        store.markDismissed("a", 2)
        assertNull(evaluator.evaluate(listOf(item(2))))
    }

    @Test
    fun a_dismissal_stored_before_versioning_counts_as_version_1() {
        settings.putBoolean("rc_a_dismissed", true)
        assertNull(evaluator.evaluate(listOf(item(1))))
        assertEquals("a", evaluator.evaluate(listOf(item(2)))?.id)
    }

    @Test
    fun the_servers_unversioned_dismissal_only_covers_version_1() {
        val server = mapOf("a" to DeviceImpression(configId = "a", dismissed = true))
        assertNull(evaluator.evaluate(listOf(item(1)), server))
        assertEquals("a", evaluator.evaluate(listOf(item(2)), server)?.id)
    }
}
