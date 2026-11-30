# iOS only (Swift / SwiftUI)

> Swift Package or CocoaPods; async/await API.

**Swift Package Manager** — add the repository and depend on the `RConfig` product.
**CocoaPods** — `pod 'RConfig'`.

```swift
import RConfig

RConfig.configure(publishableKey: "rck_test_…", defaults: ["checkout_copy": "Proceed to checkout"])

let changed = try await RConfig.shared.fetchAndActivate()
let copy = RConfig.shared.string("checkout_copy")

for await keys in RConfig.shared.updates { RConfig.shared.activate() }   // after each publish

ZStack { ContentView(); RConfigTemplateView() }   // transparent; only takes touches while a template shows
```

`packageName` defaults to the bundle id — register it under **Platforms** (platform iOS).
