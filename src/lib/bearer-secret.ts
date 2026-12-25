import { createHash, timingSafeEqual } from "node:crypto";

const digest = (text: string) => createHash("sha256").update(text).digest();

/**
 * Does the request carry `Authorization: Bearer <secret>`?
 * Never true when the secret is unset or empty.
 */
export function hasBearerSecret(req: Request, secret: string | undefined): boolean {
  if (!secret) return false;
  const sent = req.headers.get("authorization") ?? "";
  return timingSafeEqual(digest(sent), digest(`Bearer ${secret}`));
}
