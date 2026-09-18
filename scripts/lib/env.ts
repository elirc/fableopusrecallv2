import { config } from "dotenv";

// `.env.local` wins over `.env` (dotenv never overrides variables that are already set).
export function loadEnv(): void {
  config({ path: ".env.local" });
  config({ path: ".env" });
}
