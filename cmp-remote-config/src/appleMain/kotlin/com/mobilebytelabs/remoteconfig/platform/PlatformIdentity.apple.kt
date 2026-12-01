/*
 * Copyright 2026 MobileByteLabs · Apache 2.0
 */
package com.mobilebytelabs.remoteconfig.platform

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

/**
 * "Version 17.2.1 (Build 21C66)" → "17.2.1". Read from the version STRING, not the
 * `operatingSystemVersion` struct: its fields are NSInteger, whose width differs between the 32-bit
 * and 64-bit Apple targets, and shared appleMain code may not use such types (the commonized
 * metadata compile — what `assemble` and publishing run — refuses them).
 */
internal actual fun platformOsVersion(): String? =
    osVersionFrom(platform.Foundation.NSProcessInfo.processInfo.operatingSystemVersionString)

internal fun osVersionFrom(versionString: String): String? = Regex("""\d+(\.\d+)+""").find(versionString)?.value

internal actual fun platformBuildNumber(): String? =
    platform.Foundation.NSBundle.mainBundle.objectForInfoDictionaryKey("CFBundleVersion") as? String

internal actual fun platformAppVersion(): String? =
    platform.Foundation.NSBundle.mainBundle.objectForInfoDictionaryKey("CFBundleShortVersionString") as? String

internal actual fun platformLocale(): String? = NSLocale.currentLocale.localeIdentifier.replace('_', '-')

internal actual fun platformRegion(): String? = regionOf(platformLocale())
