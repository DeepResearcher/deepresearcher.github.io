// Request forms. Two variants share this script and the /api/contact endpoint
// (a Cloudflare Worker, see workers/contact-form):
// - a dialog (website-service page): the "Website anfragen" buttons open it instead of the mail
//   program; without JavaScript or <dialog> support they stay plain mailto links;
// - an inline form (homepage contact section), always open; links with data-contact-focus jump
//   to it and put the cursor in the first field.
// All texts live in the page, so both languages work.
(() => {
  document.querySelectorAll("form.contact-form").forEach(setup);

  function setup(form) {
    const dialog = form.closest("dialog");
    if (dialog && typeof dialog.showModal !== "function") return;

    const content = form.querySelector(".contact-form-body");
    const success = form.querySelector(".contact-success");
    const submit = form.querySelector('button[type="submit"]');
    const messages = form.querySelectorAll("[data-msg]");
    const firstField = form.querySelector('[name="name"]');
    let startedAt = Date.now();

    const show = (name) => messages.forEach((message) => { message.hidden = message.dataset.msg !== name; });
    const showForm = () => {
      success.hidden = true;
      content.hidden = false;
      show(null);
    };

    if (dialog) {
      let trigger = null;
      const open = (link) => {
        trigger = link;
        showForm();
        dialog.showModal();
        startedAt = Date.now();
        firstField.focus();
      };
      document.querySelectorAll("[data-contact-open]").forEach((link) => link.addEventListener("click", (event) => {
        event.preventDefault();
        open(event.currentTarget);
      }));
      form.querySelectorAll("[data-contact-close]").forEach((button) => button.addEventListener("click", () => dialog.close()));
      // A click on the dimmed backdrop closes the dialog (the form fills the dialog box itself).
      dialog.addEventListener("click", (event) => { if (event.target === dialog) dialog.close(); });
      dialog.addEventListener("close", () => trigger?.focus());

      // A draft from the Website-Studio (website-studio.mjs): on its own page through an event,
      // from elsewhere through /website-erstellen-lassen?entwurf=1.
      const openWithDraft = () => {
        const draft = takeWebsiteDraft();
        if (draft) {
          form.elements.namedItem("company").value = draft.company.slice(0, 160);
          form.elements.namedItem("message").value = draft.message.slice(0, 4000);
          if (draft.businessPackage === true && document.documentElement.lang === "de") {
            const copy = [
              [".contact-kicker", "Angebot anfragen"],
              ["#contact-dialog-title", "Ihr Angebot für Ihre Website"],
              [".contact-intro", "Ihr Entwurf und Ihre Auswahl sind übernommen. Ergänzen Sie Ihre Kontaktdaten, damit wir uns bei Ihnen melden können."],
            ];
            const original = copy.map(([selector, text]) => {
              const element = form.querySelector(selector);
              const previous = element.textContent;
              element.textContent = text;
              return [element, previous];
            });
            form.addEventListener("reset", () => {
              for (const [element, text] of original) element.textContent = text;
            }, { once: true });
          }
        }
        open(document.querySelector("[data-contact-open]"));
      };
      if (form.dataset.kind === "website") {
        document.addEventListener("nd:website-draft-request", openWithDraft);
        const url = new URL(location.href);
        if (url.searchParams.get("entwurf") === "1") {
          url.searchParams.delete("entwurf");
          history.replaceState(history.state, "", url);
          openWithDraft();
        }
      }
    } else {
      // The 3-second bot check counts from the first time someone actually uses the form.
      form.addEventListener("focusin", () => { if (!form.dataset.touched) { form.dataset.touched = "1"; startedAt = Date.now(); } });
      form.querySelectorAll("[data-contact-reset]").forEach((button) => button.addEventListener("click", () => {
        showForm();
        firstField.focus();
      }));
      document.querySelectorAll("[data-contact-focus]").forEach((link) => link.addEventListener("click", () => {
        if (!success.hidden) showForm();
        setTimeout(() => firstField.focus({ preventScroll: true }), 450);
      }));
    }

    // The Worker is stricter than the browser (message.js): "a@b" and a message of a few spaces
    // pass here but come back as 422. Say which field it is instead of "please fill in everything".
    const emailField = form.elements.namedItem("email");
    const messageField = form.elements.namedItem("message");
    const checkLikeServer = () => {
      const english = document.documentElement.lang === "en";
      const email = emailField.value.trim();
      emailField.setCustomValidity(!email || /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[^\s@<>()[\]\\,;:".]{2,}$/.test(email) ? ""
        : english ? "Please check the email address, for example name@company.com." : "Bitte prüfen Sie die E-Mail-Adresse, zum Beispiel name@firma.de.");
      messageField.setCustomValidity(messageField.value.trim().length >= 10 ? ""
        : english ? "Please write at least 10 characters." : "Bitte schreiben Sie mindestens 10 Zeichen.");
    };
    for (const field of [emailField, messageField]) field.addEventListener("input", () => field.setCustomValidity(""));

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      checkLikeServer();
      if (!form.checkValidity()) {
        show("invalid");
        form.reportValidity();
        return;
      }

      const data = Object.fromEntries(new FormData(form));
      data.elapsed = Date.now() - startedAt;
      data.lang = document.documentElement.lang === "en" ? "en" : "de";
      data.page = location.pathname;
      data.kind = ["project", "ai"].includes(form.dataset.kind) ? form.dataset.kind : "website";

      submit.disabled = true;
      form.setAttribute("aria-busy", "true");
      show("sending");
      try {
        const response = await fetch("/api/contact", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(data),
        });
        const result = await response.json().catch(() => ({}));
        if (response.ok && result.ok) {
          form.reset();
          show(null);
          content.hidden = true;
          success.hidden = false;
          success.querySelector("button").focus({ preventScroll: true });
          if (!dialog) success.scrollIntoView({ block: "nearest", behavior: "smooth" });
          // cookie-consent.js only reports this when the visitor allowed statistics or marketing.
          if (typeof window.ndTrackLead === "function") window.ndTrackLead(data.kind);
        } else {
          show(response.status === 429 ? "rate" : response.status === 422 ? "invalid" : "error");
        }
      } catch {
        show("error");
      } finally {
        submit.disabled = false;
        form.removeAttribute("aria-busy");
      }
    });
  }

  function takeWebsiteDraft() {
    try {
      const saved = sessionStorage.getItem("nd-website-draft");
      sessionStorage.removeItem("nd-website-draft");
      const draft = JSON.parse(saved);
      return typeof draft?.company === "string" && typeof draft?.message === "string" ? draft : null;
    } catch {
      return null;
    }
  }
})();
