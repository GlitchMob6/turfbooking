import { spawnSync } from "node:child_process";

const cmd = process.platform === "win32" ? "npx.cmd" : "npx";
const result = spawnSync(cmd, ["opennextjs-cloudflare", "build"], {
  stdio: "inherit",
  shell: process.platform === "win32",
  env: {
    ...process.env,
    CLOUDFLARE_BUILD: "1",
  },
});

if (result.status !== 0) {
  process.exit(result.status ?? 1);
}
