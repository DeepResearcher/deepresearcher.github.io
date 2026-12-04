// The Website-Studio sign-in session: the cookie "nd_studio_konto" (sent only to /api/website-studio) holds a random
// token; the SupportDesk keeps only its SHA-256 hash with the e-mail address (studio-store.js, table studio_logins).
// Kept apart from studio-account.js so that studio-shop.js can read the session without an import cycle.
import { desk } from "./desk.js";
import { isToken, sha256Hex } from "./support-core.js";

export const ACCOUNT_COOKIE = "nd_studio_konto";
export const SESSION_DAYS = 180;

export function readAccountCookie(request) {
  const match = (request.headers.get("Cookie") || "").match(new RegExp(`(?:^|;\\s*)${ACCOUNT_COOKIE}=([^;]+)`));
  return match && isToken(match[1]) ? match[1] : null;
}

/** `maxAge` 0 deletes it. Shared by www and the bare domain, like the project cookie. */
export function accountCookie(token, host, maxAge = SESSION_DAYS * 86400) {
  const domain = /(^|\.)narli-digital\.de$/.test(host) ? "; Domain=narli-digital.de" : "";
  return `${ACCOUNT_COOKIE}=${token}; Path=/api/website-studio; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax${domain}`;
}

export const loginHash = (token) => sha256Hex(`studio-login:${token}`);

/** The signed-in e-mail address of this request, or null. */
export async function accountEmail(request, env) {
  const token = readAccountCookie(request);
  return token && env.SUPPORT ? desk(env).studioSessionEmail(await loginHash(token)) : null;
}
