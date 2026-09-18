"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { SESSION_COOKIE, SESSION_MAX_AGE_SECONDS, safeEqual, safeNextPath, sessionToken } from "@/lib/auth";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function login(formData: FormData): Promise<void> {
  const secret = process.env.RECALL_SECRET;
  const provided = String(formData.get("secret") ?? "");
  const next = safeNextPath(String(formData.get("next") ?? "/"));

  if (!secret || !provided || !safeEqual(provided, secret)) {
    await sleep(500); // blunt brute-force throttle for a single-user app
    redirect(`/login?error=1&next=${encodeURIComponent(next)}`);
  }

  const store = await cookies();
  store.set(SESSION_COOKIE, await sessionToken(secret), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_MAX_AGE_SECONDS,
  });
  redirect(next);
}

export async function logout(): Promise<void> {
  const store = await cookies();
  store.delete(SESSION_COOKIE);
  redirect("/login");
}
