import { getDbRuntime } from "./index";
import { bootstrapDatabase } from "./bootstrap";

async function main() {
  const runtime = await getDbRuntime();
  const hasGist = await bootstrapDatabase(runtime);
  console.log(
    `Migration complete (driver=${runtime.driver}, btree_gist=${hasGist}).`
  );
  await runtime.close();
}

main().catch((err) => {
  console.error("Migration failed:", err);
  process.exit(1);
});
