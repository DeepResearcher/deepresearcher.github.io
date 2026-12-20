// The Website-Studio preview frame (/studio-frame, served by the contact-form Worker with a strict CSP).
// It shows a design the studio sends by postMessage, keeps links and forms from leaving the preview,
// and in selection mode reports the element that was clicked.
import { describeElement, elementsOf, sanitizeBody } from "/website-studio-core.mjs?v=1";

const studio = window.parent !== window ? window.parent : null;
let selecting = false;
let hovered = null;
let selected = null;

const helperStyle = document.createElement("style");
helperStyle.textContent = `
  [data-nd-hover] { outline: 2px dashed #20bfa9 !important; outline-offset: 2px !important; cursor: pointer !important; }
  [data-nd-selected] { outline: 3px solid #087b6d !important; outline-offset: 2px !important; }
  html { scroll-behavior: smooth; }
`;
document.head.append(helperStyle);

const post = (message) => studio?.postMessage(message, location.origin);

function render(html, keepScroll) {
  const top = keepScroll ? document.scrollingElement.scrollTop : 0;
  document.body.innerHTML = sanitizeBody(html);
  selected = null;
  hovered = null;
  if (keepScroll) document.scrollingElement.scrollTop = top;
}

function setSelected(element) {
  selected?.removeAttribute("data-nd-selected");
  selected = element;
  selected?.setAttribute("data-nd-selected", "");
}

window.addEventListener("message", (event) => {
  if (event.origin !== location.origin || event.source !== studio) return;
  const message = event.data || {};
  // The studio page may start after this frame said "ready" (slow script, browser extensions): it asks again.
  if (message.type === "ping") post({ type: "ready" });
  if (message.type === "render") {
    render(message.html || "", Boolean(message.keepScroll));
    if (message.revision) requestAnimationFrame(() => post({ type: "rendered", revision: message.revision }));
  }
  if (message.type === "select-mode") {
    selecting = Boolean(message.on);
    hovered?.removeAttribute("data-nd-hover");
    hovered = null;
    if (!selecting) setSelected(null);
  }
  if (message.type === "clear-selection") setSelected(null);
});

document.addEventListener("mouseover", (event) => {
  if (!selecting) return;
  const target = event.target.closest("body *");
  if (target === hovered) return;
  hovered?.removeAttribute("data-nd-hover");
  hovered = target;
  hovered?.setAttribute("data-nd-hover", "");
});

document.addEventListener("click", (event) => {
  const target = event.target.closest("body *");
  if (selecting && target) {
    event.preventDefault();
    event.stopPropagation();
    setSelected(target);
    const index = elementsOf(document.body).indexOf(target);
    const clone = target.cloneNode(true);
    for (const element of [clone, ...clone.querySelectorAll("*")]) {
      element.removeAttribute("data-nd-hover");
      element.removeAttribute("data-nd-selected");
    }
    post({ type: "select", index, label: describeElement(target.tagName.toLowerCase(), target.innerText || target.getAttribute("alt") || ""), html: clone.outerHTML });
    return;
  }
  // Preview only: in-page anchors scroll, every other link stays here.
  const link = event.target.closest("a[href]");
  if (!link) return;
  event.preventDefault();
  const hash = link.getAttribute("href");
  if (hash?.startsWith("#") && hash.length > 1) document.getElementById(decodeURIComponent(hash.slice(1)))?.scrollIntoView({ block: "start" });
}, true);

document.addEventListener("submit", (event) => event.preventDefault(), true);

post({ type: "ready" });
