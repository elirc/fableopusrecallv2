import { neonConfig, Pool } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-serverless";
import { migrate } from "drizzle-orm/neon-serverless/migrator";
import ws from "ws";
import * as schema from "@/db/schema";
import { loadEnv } from "./lib/env";

loadEnv();

// Migrations run over a WebSocket Pool (drizzle-orm/neon-serverless), whose migrator wraps every
// pending migration in ONE transaction: a failing statement rolls back the whole run instead of
// leaving a half-built, unrecorded schema (O8). The neon-http migrator runs statements one by
// one with no transaction. The app itself keeps using neon-http (src/db/index.ts).
neonConfig.webSocketConstructor = ws;

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set. Copy .env.example to .env.local and fill in your Neon connection string.");
  const pool = new Pool({ connectionString: url });
  try {
    const db = drizzle(pool, { schema });
    console.log("Applying migrations from src/db/migrations (single transaction) ...");
    await migrate(db, { migrationsFolder: "src/db/migrations" });
    console.log("Migrations applied.");
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
