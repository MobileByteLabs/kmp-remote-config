# Native ads

> Ad slots you place in your layout — banner strip, list row, card or media hero — shown only where, when and to whom remote config says.

A native ad is a `native_ad` config with display **inline**. It never appears as an overlay: it shows only in an
`RConfigNativeAd("placement")` slot your layout already has, and the slot takes **no space** when no ad applies.
Everything about whether it shows is remote config — publish, schedule, conditions, staged rollout and frequency
caps — and a publish reaches a slot on screen over realtime, without a restart.

## 1. Put a slot in your layout

<!-- tabs:start -->

#### **Compose**

```kotlin
LazyColumn {
    items(feed.take(3)) { FeedRow(it) }
    item { RConfigNativeAd("home_feed", Modifier.padding(horizontal = 16.dp)) }
    items(feed.drop(3)) { FeedRow(it) }
}
```

It reads the shared instance (see [Initialise once](dependency-injection.md)); pass `core =` to use another, and
`onAction =` to handle the tap yourself instead of the registered action handlers.

#### **Android Views**

```kotlin
container.addView(RConfigViews.nativeAd(context, "home_feed"))   // wrap_content height
```

```java
container.addView(RConfigViews.nativeAd(this, "home_feed"));
```

<!-- tabs:end -->

The placement name is any string you choose — `home_feed`, `article_end`, `settings_footer`. One screen can have
several slots.

## 2. Create the ad

In the dashboard: **Configs → New → Native ad** (or adopt one from **Template library → Ads**). Pick a format, write
the copy, and under **Placements** list the slot names it should appear in (empty = every slot). Then enable and
**publish**.

| Field | Used by | Notes |
|---|---|---|
| `format` | all | `banner` · `compact` · `card` · `media` |
| `size` | all | one of the format's sizes (below); absent = the format's default |
| `headline` | all | up to 60 characters |
| `body` | compact, card, media | up to 160 |
| `image_url` | card, media (icon fallback for banner/compact) | loaded asynchronously |
| `icon_url` | banner, compact | square |
| `cta_label`, `cta_action` | all | the action uses the same grammar as every template: `premium`, `https://…`, `deeplink:app://…`, `store:…` |
| `sponsored_label`, `advertiser` | all | shown as “Sponsored · Advertiser” |
| `accent_color` | card, media, compact | `#RRGGBB` for the call-to-action |

### Formats and sizes

Each format comes in sizes modelled on familiar ad units. The first is the default.

| Format | Size | Looks like | Good for |
|---|---|---|---|
| `banner` | `standard` | one line: icon, headline, button (~56dp, 320×50 class) | between sections, above a bottom bar |
| | `large` | taller strip with a line of body (~100dp, 320×100 class) | more room to sell in a strip |
| | `full_width` | edge to edge, square corners | under a toolbar, above a tab bar |
| | `leaderboard` | 728×90, centred | tablets and desktop |
| `compact` | `medium` | list row: icon, headline, two lines of body | feed or settings rows |
| | `small` | icon and headline only | dense lists |
| | `large` | big icon, three lines of body, a button | a featured row |
| `card` | `large` | image 16:9 on top, text, full-width button | inside a feed |
| | `small` | thumbnail beside the text | where a list row would go |
| | `medium` | the 300×250 medium rectangle, centred | in-content, articles |
| `media` | `landscape` | 4:3 image, text over it | hero at the top of a screen |
| | `square` | 1:1 | grids, social-style feeds |
| | `wide` | 16:9, one-line headline | carousels, wide heroes |
| | `portrait` | 4:5, full-width button | between stories or reels |

The server refuses a size the format does not allow. A slot can force a size — for example a sidebar that only
fits the rectangle — and the dashboard's choice applies everywhere else:

```kotlin
RConfigNativeAd("article_sidebar", size = NativeAdSize.MEDIUM)
```

## 3. Control who sees it

Everything a config can target applies:

- **Conditions** — platform, app version, country, language, custom signals. Hide ads for subscribers with a
  `premium = false` condition: `RemoteConfig.core.signals.set(mapOf("premium" to isPro))`.
- **Schedule** — start and end times; a sale ad switches itself on and off.
- **Staged rollout** — show it to 10% of devices first.
- **Frequency caps** — a native ad defaults to unlimited impressions and no cooldown (it stays in its slot). Set
  *max impressions* or a *cooldown* to cap it. An ad already on screen stays until the user leaves it — a cap never
  yanks it mid-view.
- **Dismissible** — shows a close button; a closed ad stays hidden on that device.

The admin API, CLI and MCP `create_config` take `max_impressions` and `cooldown_hours` too, with the same defaults.

## Analytics

Each showing counts an **impression**, each tap an **action**, each close a **dismiss** — the same events as every
template, so the dashboard's analytics give each ad its CTR.

## Compatibility

Native ads need SDK 5.0.0 or later: the server never sends one to an older app, and older apps' overlay hosts
ignore inline items. On the web, inline items are skipped by `renderTemplates`; a web slot is not available yet.
