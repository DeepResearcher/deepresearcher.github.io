// Size limits and cleaning for Website-Studio designs (shared by studio.js and studio-shop.js).
export const MAX_PAGE_HTML = 60_000;
export const MAX_PART_HTML = 12_000;

/** Removes what must never run or load in a design (the frame's CSP blocks it as well). */
export function stripDesign(html) {
  return String(html)
    .replace(/<(script|iframe|object|embed|noscript|template)\b[\s\S]*?<\/\1\s*>/giu, "")
    .replace(/<\/?(script|iframe|object|embed|noscript|template|link|meta|base)\b[^>]*>/giu, "")
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/giu, "")
    .replace(/(href|src|action)\s*=\s*("|')\s*javascript:[^"']*\2/giu, '$1="#"');
}
