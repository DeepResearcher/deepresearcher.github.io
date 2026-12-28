// The first draft has its own form. The editor only handles changes to an existing version.
const $ = selector => document.querySelector(selector);
const KEY = "nd-studio-brief-v1";
const fields = ["company", "place", "services"];
const titles = {
  choice: "Wie möchten Sie starten?",
  empty: "Kein Entwurf verfügbar",
  invite: "Ihre Einladung ins Studio",
  address: "Wie lautet Ihre Webadresse?",
  business: "Was macht Ihr Unternehmen?",
  review: "Wie soll Ihre Website aussehen?",
};

export function createGuide({ api, activate, create, context, editor, track, importError, importSummary }) {
  const box = $("#guide");
  const business = $("#guide-business");
  const address = $("#v0-import");
  const review = $("#v0-form");
  const description = $("#v0-input");
  const back = $("#guide-back");
  const button = $("#v0-send");
  let step = "choice";
  let path = "";
  let invite = "";
  let source = "";
  let original = "";
  let summary = "";
  let waiting = false;

  function note(selector, message = "") {
    const el = $(selector);
    el.textContent = message;
    el.hidden = !message;
  }

  function store() {
    if (invite) return;
    if (step === "choice") {
      try { sessionStorage.removeItem(KEY); } catch { /* optional */ }
      return;
    }
    try {
      sessionStorage.setItem(KEY, JSON.stringify({
        ref: context().ref, path, step, source, original, summary,
        url: address.elements.url.value, description: description.value, style: review.elements.style.value,
        ...Object.fromEntries(fields.map(key => [key, business.elements[key].value])),
      }));
    } catch { /* The form also works without storage. */ }
  }

  function reset() {
    try { sessionStorage.removeItem(KEY); } catch { /* optional */ }
    address.reset();
    review.reset();
    business.reset();
    original = summary = path = source = invite = "";
    $("#v0-invite-activate").disabled = false;
  }

  function display(next, focus = true) {
    step = next;
    const state = context();
    box.hidden = false;
    $("#editor").hidden = true;
    $("#v0-app").dataset.state = "setup";
    $("#guide-loading").hidden = true;
    $(".guide-inner").hidden = false;
    $("#guide-title").textContent = titles[step];
    for (const section of box.querySelectorAll("[data-step]")) section.hidden = section.dataset.step !== step;
    box.dataset.page = step;
    const steps = { choice: "Website-Studio", empty: "Website-Studio", invite: "Persönliche Einladung", address: "1 / 2 · Webadresse", business: "1 / 2 · Ihr Unternehmen", review: "2 / 2 · Gestaltung" };
    $("#guide-step").textContent = steps[step];
    back.hidden = step === "choice" || step === "empty";
    $("#guide-return").hidden = !state.own;
    const free = invite ? 10 : state.left;
    const allowance = !invite && state.paid ? "Ihr Paket bleibt erhalten" : !Number.isFinite(free) ? "Kostenlos ausprobieren" :
      free === 1 ? "Noch 1 kostenloser KI-Schritt" : free + " kostenlose KI-Schritte" + (invite ? " mit Ihrer Einladung" : "");
    const captions = {
      empty: "Die kostenlosen KI-Schritte für dieses Projekt sind aufgebraucht. Wir konnten keine gespeicherte Version finden.",
      choice: state.own && !invite ? "Eine neue Version erstellen. Ihr bisheriger Entwurf bleibt in der Versionsliste." :
        allowance + (state.signedIn || state.paid || state.own ? "" : " · Ohne Anmeldung"),
      invite: "10 kostenlose KI-Schritte für Ihre Website",
      address: "Wir lesen öffentliche Angaben wie Name, Kontakt, Öffnungszeiten und Leistungen. Sie prüfen alles vor dem ersten Entwurf.",
      business: "Ein paar Stichworte genügen. Im nächsten Schritt können Sie alles ergänzen.",
      review: summary || "Prüfen Sie Ihre Angaben und ergänzen Sie Ihre Wünsche. Anschließend sehen Sie Ihren Entwurf direkt im Studio.",
    };
    $("#guide-caption").textContent = captions[step];
    $("#v0-invite-detail").textContent = state.signedIn && (state.own || state.paid)
      ? "Die Einladung öffnet ein anderes Projekt. Ihr bisheriges Projekt finden Sie unter „Meine Projekte“."
      : state.own || state.paid
      ? "Die Einladung öffnet ein anderes Projekt. Speichern Sie Ihren bisherigen Entwurf zuerst in einem Konto, damit Sie ihn wieder öffnen können."
      : "Die Einladung gilt für ein Projekt. Das Aktivieren verbraucht keinen KI-Schritt.";
    $("#guide-foot").textContent = step === "choice" ? "Sie entscheiden erst nach der Vorschau, ob Sie veröffentlichen möchten." :
      (step === "invite" || step === "empty" ? "" : allowance + " · Bitte nur öffentliche Angaben verwenden.");
    for (const el of box.querySelectorAll(".guide-alert")) el.hidden = true;
    count();
    store();
    if (focus) {
      $("#guide-title").focus({ preventScroll: true });
      window.scrollTo({ top: 0, behavior: "instant" });
    }
  }

  function savedDraft() {
    try {
      const draft = JSON.parse(sessionStorage.getItem(KEY));
      if (draft && draft.ref === context().ref && ["address", "business", "review"].includes(draft.step)) return draft;
    } catch { /* optional */ }
    return null;
  }

  const hasText = draft => fields.some(key => draft[key]?.trim()) ||
    Boolean(draft.description?.trim() && draft.description !== draft.original);

  function start({ code = "", website = "", sector = null, requested = "", saved = null } = {}) {
    // A link to a sector or a fresh start must not silently throw away what was typed in this tab.
    const typed = !code && !saved ? savedDraft() : null;
    if (typed && hasText(typed) && !confirm("Sie haben hier schon Angaben eingegeben. Möchten Sie neu beginnen und diese Angaben verwerfen? Mit Abbrechen machen Sie dort weiter, wo Sie aufgehört haben.")) saved = typed;
    reset();
    invite = code;
    address.elements.url.value = website;
    if (saved) {
      ({ path, source, original, summary = "" } = saved);
      for (const key of fields) business.elements[key].value = saved[key] || "";
      address.elements.url.value = saved.url || "";
      description.value = saved.description || "";
      review.elements.style.value = saved.style || "";
      display(saved.step, false);
    } else if (invite) {
      display("choice", false);
    } else if (sector) {
      source = "sector";
      path = "new";
      original = description.value = sector.text;
      summary = "Beispiel für " + sector.forLabel + ". Ersetzen Sie die Musterangaben durch Ihre eigenen.";
      display("review", false);
    } else if (website || requested === "renew" || requested === "new") {
      choose(website ? "renew" : requested, false);
    } else display("choice", false);
  }

  function choose(selected, focus = true) {
    if (waiting) return;
    path = selected;
    if (step !== "invite") track("studio_path_selected", { path });
    display(invite ? "invite" : path === "renew" ? "address" : "business", focus);
  }

  function setWaiting(on) {
    waiting = on;
    for (const el of box.querySelectorAll("button, input, textarea")) el.disabled = on;
    box.setAttribute("aria-busy", String(on));
    $("#v0-account").disabled = on;
  }

  for (const card of box.querySelectorAll("[data-path]")) card.addEventListener("click", () => choose(card.dataset.path));
  back.addEventListener("click", () => {
    if (step === "review" && source === "sector" && !business.elements.services.value) {
      display("choice");
    } else display(step === "review" ? source === "address" ? "address" : "business" : "choice");
  });
  $("#guide-manual").addEventListener("click", () => choose("new"));
  function dismissInvite() {
    invite = "";
    const target = new URL(location.href);
    target.searchParams.delete("website");
    target.searchParams.delete("path");
    target.hash = "";
    history.replaceState(history.state, "", target.href);
  }

  $("#guide-return").addEventListener("click", () => {
    if (invite) dismissInvite();
    reset();
    editor();
  });
  $("#invite-skip").addEventListener("click", () => {
    dismissInvite();
    if (context().locked) editor();
    else choose(path);
  });
  $("#v0-invite-activate").addEventListener("click", async () => {
    if (waiting || !invite) return;
    const state = context();
    if ((state.own || state.paid) && !state.signedIn) {
      note("#v0-invite-msg", "Bitte melden Sie sich zuerst an, um Ihr jetziges Projekt zu behalten.");
      $("#v0-account").focus();
      return;
    }
    setWaiting(true);
    note("#v0-invite-msg", "Einladung wird geprüft …");
    try {
      await activate(invite);
      invite = "";
      track("studio_invite_result", { result: "success" });
      setWaiting(false);
      if (context().locked || context().own) editor();
      else choose(path);
    } catch (error) {
      setWaiting(false);
      track("studio_invite_result", { result: "error", reason: error.code || "network" });
      note("#v0-invite-msg", error.message || "Bitte versuchen Sie es erneut.");
    }
  });

  function invalid(selector, field, reason, message) {
    track("studio_validation", { path, reason });
    note(selector, message);
    field.focus();
    $(selector).scrollIntoView({ block: "nearest", behavior: "instant" });
  }

  function count() {
    const style = review.elements.style.value;
    const remaining = 1200 - description.value.trim().length - (style ? style.length + "\nStil: ".length : 0);
    $("#guide-length").textContent = remaining < 0 ? "Bitte um " + (-remaining) + " Zeichen kürzen." : remaining + " Zeichen übrig";
    return remaining;
  }

  function inspect(text, from, info = "") {
    const edited = description.value.trim() && description.value !== original;
    if (edited && original !== text && !confirm("Ihre bearbeitete Beschreibung mit den neuen Angaben ersetzen? Mit Abbrechen behalten Sie Ihren Text.")) {
      info = "Ihre bearbeitete Beschreibung wurde beibehalten.";
    } else if (!edited || original !== text) {
      original = description.value = text;
    }
    source = from;
    summary = info;
    display("review");
  }

  address.addEventListener("submit", async event => {
    event.preventDefault();
    if (waiting) return;
    const { url, allowed } = address.elements;
    if (!url.value.trim()) return invalid("#v0-import-msg", url, "url", importError("url"));
    if (!allowed.checked) return invalid("#v0-import-msg", allowed, "consent", importError("consent"));
    setWaiting(true);
    note("#v0-import-msg");
    $("#v0-import-send").textContent = "Website wird gelesen …";
    track("studio_import_start", { path });
    try {
      const { ok, data } = await api("/import", { method: "POST", body: { url: url.value.trim(), allowed: true } });
      if (!ok || !data.brief?.trim()) throw Object.assign(new Error(), { code: data.error || (ok ? "empty" : "server") });
      track("studio_import_result", { result: "success" });
      inspect(data.brief, "address", importSummary(data));
    } catch (error) {
      const reason = error.code || "network";
      track("studio_import_result", { result: "error", reason });
      note("#v0-import-msg", importError(reason));
    } finally {
      $("#v0-import-send").textContent = "Angaben übernehmen →";
      setWaiting(false);
    }
  });

  business.addEventListener("submit", event => {
    event.preventDefault();
    if (waiting) return;
    const { company, place, services } = business.elements;
    if (!company.value.trim()) return invalid("#business-msg", company, "empty", "Wie heißt Ihr Unternehmen?");
    if (services.value.trim().length < 3) return invalid("#business-msg", services, "short", "Bitte nennen Sie mindestens eine Leistung.");
    inspect([company.value.trim(), place.value.trim() && "Ort: " + place.value.trim(), "Angebot: " + services.value.trim()].filter(Boolean).join("\n"), "business");
  });

  box.addEventListener("input", () => { count(); store(); });
  review.addEventListener("submit", async event => {
    event.preventDefault();
    if (waiting) return;
    track("studio_create_click", { path });
    const text = description.value.trim();
    if (text.length < 15) return invalid("#guide-msg", description, text ? "short" : "empty", "Bitte beschreiben Sie Ihren Betrieb in mindestens 15 Zeichen.");
    if (count() < 0) return invalid("#guide-msg", description, "invalid", "Bitte kürzen Sie die Beschreibung etwas.");
    const style = review.elements.style.value;
    setWaiting(true);
    button.textContent = "Entwurf wird erstellt …";
    try {
      await create(text + (style ? "\nStil: " + style : ""));
    } finally {
      setWaiting(false);
      button.textContent = "Vorschau erstellen →";
    }
  });

  return {
    start, reset, savedDraft,
    empty: () => display("empty"),
    hasInvite: () => Boolean(invite),
    notice: text => note("#guide-note", text),
    retry(text) {
      display("review");
      note("#guide-msg", text);
      $("#guide-msg").scrollIntoView({ block: "nearest", behavior: "instant" });
    },
  };
}
