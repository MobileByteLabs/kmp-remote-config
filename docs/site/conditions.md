# Conditions & targeting

> Who gets which value.

A condition is a predicate over the request: platform, app version range, SDK version, country, language, build
number, first-open time, a percentage of devices, and **custom signals** your app sets
(`setCustomSignals(mapOf("tier" to "pro"))`). Conditions are evaluated on the server with the same code the
dashboard's Preview and the admin API's `preview_for_device` use, so what you preview is what devices get.
