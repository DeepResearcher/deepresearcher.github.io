// Sector pages (/website-branchen, /website-fuer-…): German only, so no language switch, just the menu and the year.
const menuToggle = document.querySelector(".menu-toggle");
const primaryNav = document.querySelector(".primary-nav");

const setMenu = (open) => {
  primaryNav?.classList.toggle("is-open", open);
  menuToggle?.setAttribute("aria-expanded", String(open));
  document.body.classList.toggle("menu-open", open);
};

menuToggle?.addEventListener("click", () => setMenu(!primaryNav?.classList.contains("is-open")));
primaryNav?.querySelectorAll("a").forEach((link) => link.addEventListener("click", () => setMenu(false)));

const year = document.getElementById("year");
if (year) year.textContent = String(new Date().getFullYear());
