// The landing page of the Website-Studio (website-entwurf.html): site header menu and the year in
// the footer. German only, so it does not use landing-pages.js (that would switch the language).
(() => {
  const toggle = document.querySelector(".menu-toggle");
  const nav = document.querySelector(".primary-nav");
  const setMenu = (open) => {
    nav?.classList.toggle("is-open", open);
    toggle?.setAttribute("aria-expanded", String(open));
    document.body.classList.toggle("menu-open", open);
  };
  toggle?.addEventListener("click", () => setMenu(!nav?.classList.contains("is-open")));
  nav?.querySelectorAll("a").forEach((link) => link.addEventListener("click", () => setMenu(false)));
  const year = document.getElementById("year");
  if (year) year.textContent = String(new Date().getFullYear());
})();
