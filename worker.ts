// @ts-expect-error .open-next/worker.js is generated at build time by `opennextjs-cloudflare build`
import openNextHandler from "./.open-next/worker.js";

interface CfExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException(): void;
}

interface CfScheduledController {
  cron: string;
  scheduledTime: number;
  noRetry(): void;
}

interface CloudflareWorkerEnv {
  ASSETS: { fetch: typeof fetch };
  CRON_SECRET?: string;
  NEXT_PUBLIC_APP_URL?: string;
  DATABASE_URL?: string;
  HYPERDRIVE?: { connectionString: string };
}

const worker = {
  fetch(
    request: Request,
    env: CloudflareWorkerEnv,
    ctx: CfExecutionContext
  ): Response | Promise<Response> {
    return openNextHandler.fetch(request, env, ctx);
  },

  async scheduled(
    controller: CfScheduledController,
    env: CloudflareWorkerEnv,
    ctx: CfExecutionContext
  ): Promise<void> {
    const cronSecret = env.CRON_SECRET || process.env.CRON_SECRET || "";
    const baseUrl =
      env.NEXT_PUBLIC_APP_URL || process.env.NEXT_PUBLIC_APP_URL || "http://localhost";

    // Invoke the internal hold-expiry route directly through OpenNext's fetch handler
    const cronReq = new Request(`${baseUrl}/api/internal/expire-holds`, {
      method: "POST",
      headers: cronSecret ? { Authorization: `Bearer ${cronSecret}` } : {},
    });

    ctx.waitUntil(
      Promise.resolve(openNextHandler.fetch(cronReq, env, ctx))
        .then(async (res: Response) => {
          if (!res.ok) {
            console.error(
              `[CRON ${controller.cron}] expire-holds returned ${res.status}`
            );
          }
        })
        .catch((err: unknown) => {
          console.error(`[CRON ${controller.cron}] expire-holds failed:`, err);
        })
    );
  },
};

export default worker;
