import { cookies } from "next/headers";
import { SESSION_COOKIE, isValidSession } from "@/lib/auth";

/** Defence in depth for server actions; the middleware is the primary gate. */
export async function assertAuthenticated(): Promise<void> {
  const secret = process.env.RECALL_SECRET;
  if (!secret) throw new Error("RECALL_SECRET is not set");
  if (!(await isValidSession((await cookies()).get(SESSION_COOKIE)?.value, secret))) {
    throw new Error("Not authenticated");
  }
}
