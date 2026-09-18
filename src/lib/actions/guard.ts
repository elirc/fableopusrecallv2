import { cookies } from "next/headers";
import { SESSION_COOKIE, safeEqual, sessionToken } from "@/lib/auth";

/** Defence in depth for server actions; the middleware is the primary gate. */
export async function assertAuthenticated(): Promise<void> {
  const secret = process.env.RECALL_SECRET;
  if (!secret) throw new Error("RECALL_SECRET is not set");
  const presented = (await cookies()).get(SESSION_COOKIE)?.value ?? "";
  if (!presented || !safeEqual(presented, await sessionToken(secret))) {
    throw new Error("Not authenticated");
  }
}
