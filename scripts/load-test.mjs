/**
 * Simple zero-dependency Node.js load test for 1,000 concurrent virtual users.
 * Usage: node scripts/load-test.mjs http://localhost:3000 1000
 */
const baseUrl = process.argv[2] || "http://localhost:3000";
const concurrency = Number(process.argv[3] || 1000);

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[idx];
}

async function main() {
  console.log(`Testing ${concurrency} concurrent requests against ${baseUrl}/api/availability ...`);
  const latencies = [];
  let ok = 0;
  let rateLimited = 0;
  let failed = 0;

  const startedAt = performance.now();
  const tasks = Array.from({ length: concurrency }, async (_, i) => {
    const t0 = performance.now();
    try {
      const res = await fetch(`${baseUrl}/api/availability`, {
        headers: { "x-forwarded-for": `10.0.${Math.floor(i / 250)}.${(i % 250) + 1}` },
      });
      latencies.push(performance.now() - t0);
      if (res.status === 200) ok += 1;
      else if (res.status === 429) rateLimited += 1;
      else failed += 1;
    } catch {
      failed += 1;
    }
  });

  await Promise.all(tasks);
  const totalMs = performance.now() - startedAt;
  latencies.sort((a, b) => a - b);

  console.log("\n=== Load Test Summary ===");
  console.log(`Total wall time : ${totalMs.toFixed(0)} ms`);
  console.log(`HTTP 200 OK     : ${ok}`);
  console.log(`HTTP 429 Limited: ${rateLimited}`);
  console.log(`Errors          : ${failed}`);
  console.log(`p50 latency     : ${percentile(latencies, 50).toFixed(0)} ms`);
  console.log(`p95 latency     : ${percentile(latencies, 95).toFixed(0)} ms`);
  console.log(`p99 latency     : ${percentile(latencies, 99).toFixed(0)} ms`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
