import { defineCloudflareConfig } from "@opennextjs/cloudflare";

export default defineCloudflareConfig({
  // All booking routes are dynamic / backed by PostgreSQL + Upstash Redis REST.
  // Enable R2/KV incrementalCache here later if you add static/ISR marketing pages.
});
