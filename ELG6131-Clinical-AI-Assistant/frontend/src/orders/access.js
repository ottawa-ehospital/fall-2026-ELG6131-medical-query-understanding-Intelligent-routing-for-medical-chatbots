/**
 * Orders are a doctor-only tool. The dashboard is reachable without signing in
 * (no login → null), so only an explicit Patient login is blocked for now.
 * Tighten to `login?.type === "Doctor"` once login is enforced.
 */
export function canUseOrders(login) {
  return login?.type !== "Patient";
}
