import type { DbRuntime } from "./index";

export async function initPgliteRuntime(): Promise<DbRuntime> {
  throw new Error(
    "Embedded PGlite is disabled in Cloudflare Workers builds. Configure HYPERDRIVE or DATABASE_URL with PostgreSQL."
  );
}
