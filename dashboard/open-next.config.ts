import { defineCloudflareConfig } from "@opennextjs/cloudflare"
import staticAssetsIncrementalCache from "@opennextjs/cloudflare/overrides/incremental-cache/static-assets-incremental-cache"

// Nothing revalidates (no ISR), so the build output is the cache: prerendered pages are read from
// the Worker's static assets and there is no R2 / KV to provision. Same setup as PayCraft's
// dashboard. Switch to the R2 cache if a page ever gains `revalidate`.
export default defineCloudflareConfig({
  incrementalCache: staticAssetsIncrementalCache,
  enableCacheInterception: true,
})
