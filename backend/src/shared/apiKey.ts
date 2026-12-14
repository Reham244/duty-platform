import { timingSafeEqual } from "node:crypto";

// Compares the key a system sent with the expected one, in constant time.
export function keyMatches(given: string | undefined, expected: string): boolean {
  if (!expected || !given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
