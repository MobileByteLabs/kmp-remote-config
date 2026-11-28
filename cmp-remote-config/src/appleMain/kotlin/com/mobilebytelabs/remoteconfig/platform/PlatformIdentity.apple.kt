/*
 * Copyright 2026 MobileByteLabs · Apache 2.0
 */
package com.mobilebytelabs.remoteconfig.platform

import kotlinx.cinterop.useContents
import platform.Foundation.NSLocale
import platform.Foundation.currentLocale
import platform.Foundation.localeIdentifier

/**
 * No signing-certificate concept on this platform, so the digest is null — correct rather than
 * missing. The server drives the cert check off whether the KEY registers digests, not off the
 * platform header, so a null here simply means there is nothing to prove.
 */
internal actual fun platformSigningDigest(): String? = null

internal actual fun platformSigningDigestSha1(): String? = null

internal actual fun platformName(): String = "ios"

@OptIn(kotlinx.cinterop.ExperimentalForeignApi::class)
internal actual fun platformOsVersion(): String? =
    platform.Foundation.NSProcessInfo.processInfo.operatingSystemVersion.useContents {
        "$majorVersion.$minorVersion.$patchVersion"
    }

internal actual fun platformBuildNumber(): String? =
    platform.Foundation.NSBundle.mainBundle.objectForInfoDictionaryKey("CFBundleVersion") as? String

internal actual fun platformAppVersion(): String? =
    platform.Foundation.NSBundle.mainBundle.objectForInfoDictionaryKey("CFBundleShortVersionString") as? String

internal actual fun platformLocale(): String? =
    NSLocale.currentLocale.localeIdentifier.replace('_', '-')

internal actual fun platformRegion(): String? = regionOf(platformLocale())
