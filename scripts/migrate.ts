import { migrate } from "drizzle-orm/neon-http/migrator";
import { getDb } from "@/db";
import { loadEnv } from "./lib/env";

loadEnv();

async function main() {
  const db = getDb();
  console.log("Applying migrations from src/db/migrations ...");
  await migrate(db, { migrationsFolder: "src/db/migrations" });
  console.log("Migrations applied.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
