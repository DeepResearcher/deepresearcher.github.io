// The owner's pages live on www only: the inbox's login cookie belongs to www.narli-digital.de. Without
// www, Cloudflare Pages would answer /admin/destek with the home page (its relative CSS paths break),
// so the Worker also takes that route there and sends the browser on to www, path and query kept.
const BARE = "narli-digital.de";

export function adminToWww(request) {
  const url = new URL(request.url);
  if (url.hostname !== BARE || !url.pathname.startsWith("/admin/")) return null;
  url.hostname = `www.${BARE}`;
  return new Response(null, { status: 301, headers: { Location: url.toString(), "Cache-Control": "no-store" } });
}
