import { applyDraftRevision, EXTRA_PAGE_LABELS, HOME_SECTIONS, INDUSTRIES, findRequestedPage, MAX_BRIEF, MAX_REVISION, MIN_BRIEF, MIN_REVISION, normalizeDraft, normalizeExtraPages, PALETTES, parseWebsiteBrief, STYLES } from "./website-draft-data.mjs?v=11";

const examples = {
  bakery: {
    brief: "Wir betreiben die Bäckerei Morgenkruste in Potsdam. Wir bieten Sauerteigbrot, feine Brötchen und saisonale Kuchen. Die Seite soll warm und einladend wirken.",
    name: "Morgenkruste", location: "Potsdam", style: "warm", headline: "Gutes Brot braucht Zeit.",
    intro: "Sauerteigbrot, feine Brötchen und saisonale Kuchen aus unserer Bäckerei in Potsdam.",
    services: ["Sauerteigbrot", "Feine Brötchen", "Saisonale Kuchen"],
    serviceDetails: ["Brot mit aromatischer Kruste und saftiger Krume.", "Brötchen für das Frühstück oder eine kleine Pause.", "Kuchen, die sich mit der Jahreszeit ändern."],
    about: "Morgenkruste ist eine Bäckerei in Potsdam. Bei uns dreht sich alles um Sauerteigbrot, feine Brötchen und Kuchen, die zur Jahreszeit passen.",
  },
  workshop: {
    brief: "Wir betreiben die Schreinerei Holz & Maß in Berlin. Wir bieten Einbaumöbel, Küchen und individuelle Regale. Die Seite soll klar und modern wirken.",
    name: "Holz & Maß", location: "Berlin", style: "clear", headline: "Holz, das zu Ihrem Raum passt.",
    intro: "Einbaumöbel, Küchen und Regale nach Maß. Entdecken Sie, was sich aus Ihrem Raum machen lässt.",
    services: ["Einbaumöbel", "Küchen", "Individuelle Regale"],
    serviceDetails: ["Einbauten, die Raum und Stauraum zusammenbringen.", "Küchenmöbel passend zum Grundriss und zu Ihrem Alltag.", "Regale, die sich in Nischen und freie Wände einfügen."],
    about: "Holz & Maß ist eine Schreinerei in Berlin. Wir fertigen Einbaumöbel, Küchen und Regale nach Maß und besprechen mit Ihnen, was Sie für Ihren Raum brauchen.",
  },
  studio: {
    brief: "Wir betreiben das Yogastudio Atemraum in Leipzig. Wir bieten Hatha-Yoga, Rückenyoga und Meditation. Wir wünschen uns einen Kursplan und eine Seite für die Probestunde. Die Seite soll ruhig und elegant wirken.",
    name: "Atemraum", location: "Leipzig", style: "calm", headline: "Raum für Bewegung und Ruhe.",
    intro: "Hatha-Yoga, Rückenyoga und Meditation in Leipzig. Finden Sie Zeit für sich und Ihren eigenen Rhythmus.",
    services: ["Hatha-Yoga", "Rückenyoga", "Meditation"],
    serviceDetails: ["Bewegung und Atem in bewusstem Tempo.", "Übungen mit Fokus auf Rücken und Beweglichkeit.", "Zeit für bewusste Aufmerksamkeit und Ruhe."],
    about: "Atemraum ist ein Yogastudio in Leipzig. Unser Angebot verbindet Hatha-Yoga, Rückenyoga und Meditation mit Zeit für den eigenen Rhythmus.",
  },
};

const extraPageTemplates = {
  speisekarte: {
    match: /speisekarte|menükarte|mittagskarte/iu,
    heading: "Unsere Speisekarte",
    intro: "",
    useServices: true,
  },
  reservierung: {
    match: /reservier/iu,
    heading: "Einen Tisch anfragen",
    intro: "Schreiben Sie uns, wann Sie uns besuchen möchten und für wie viele Personen Sie einen Tisch suchen.",
    action: "Tisch anfragen",
  },
  kursplan: {
    match: /kursplan|stundenplan|kursprogramm/iu,
    heading: "Finden Sie Ihren Kurs",
    intro: "Entdecken Sie unser Kursangebot. Die aktuellen Termine erfahren Sie auf Anfrage.",
    useServices: true,
  },
  probestunde: {
    match: /probestunde|schnupperstunde|probetraining/iu,
    heading: "Eine Probestunde anfragen",
    intro: "Lernen Sie unser Angebot kennen. Schreiben Sie uns, welcher Kurs Sie interessiert.",
    action: "Probestunde anfragen",
  },
  referenzen: {
    match: /referenz|projekte zeigen|portfolio/iu,
    heading: "Ausgewählte Projekte",
    intro: "Hier können Sie ausgewählte Projekte und Arbeitsbeispiele vorstellen.",
  },
  termin: {
    match: /terminbuchung|terminanfrage|terminvereinbarung|termin (?:online )?buchen|terminseite|\btermine\b/iu,
    heading: "Einen Termin anfragen",
    intro: "Teilen Sie uns Ihr Anliegen und einen passenden Zeitpunkt mit.",
    action: "Termin anfragen",
  },
  faq: {
    match: /\bfaqs?\b|häufige fragen/iu,
    heading: "Häufige Fragen",
    intro: "Hier können die häufigsten Fragen zu Ihrem Angebot beantwortet werden.",
  },
};

const photos = {
  bakery: { alt: "Sauerteigbrot auf einem Holztisch", match: /bäckerei|brot|backstube|konditorei|brötchen/iu },
  workshop: { alt: "Maßgefertigte Schränke aus Holz", match: /schreinerei|tischlerei|einbaumöbel|möbelbau|holzwerk/iu },
  studio: { alt: "Yogamatten in einem lichtdurchfluteten Raum", match: /yoga|meditation|pilates/iu },
};

// One template per kind of business: how to recognise it, its layout, its default home sections and
// the draft texts for highlights and steps. Texts are first drafts the customer edits; they make
// no claims about prices, opening hours, ratings or qualifications.
const businessProfiles = {
  bakery: {
    match: /bäckerei|backstube|sauerteig|konditorei|patisserie/iu, style: "warm", heading: "Aus der Backstube",
    sections: ["services", "highlights", "about", "contact", "cta"],
    highlights: () => [
      { title: "Mit Zeit gebacken", description: "Backwaren, die mit Ruhe und Sorgfalt entstehen." },
      { title: "Für jeden Tag", description: "Vom Frühstück bis zum Kaffee am Nachmittag." },
      { title: "Persönlich", description: "Fragen Sie uns gern nach Bestellungen für Ihren Anlass." },
    ],
  },
  restaurant: {
    match: /restaurant|bistro|gaststätte|speisekarte|café|kaffeehaus|pizzeria|trattoria|imbiss|bar\b/iu, style: "warm", heading: "Aus unserer Küche",
    sections: ["services", "highlights", "about", "contact", "cta"],
    highlights: () => [
      { title: "Gastfreundschaft", description: "Ein Ort, an dem Sie gern Zeit verbringen." },
      { title: "Mit Sorgfalt gekocht", description: "Gerichte, die wir mit Freude für Sie zubereiten." },
      { title: "Für Ihren Anlass", description: "Fragen Sie uns nach Plätzen für Gruppen und Feiern." },
    ],
  },
  salon: {
    match: /friseur|frisör|haarschnitt|kosmetik|nagelstudio|beauty|barbier|barber|wimpern|massage/iu, style: "calm", heading: "Unsere Leistungen",
    sections: ["services", "highlights", "steps", "about", "cta"],
    highlights: () => [
      { title: "Beratung zuerst", description: "Wir besprechen Ihren Wunsch, bevor wir beginnen." },
      { title: "Zeit für Sie", description: "Termine ohne Hektik, in angenehmer Atmosphäre." },
      { title: "Zum Wohlfühlen", description: "Ein Ort, an dem Sie kurz durchatmen können." },
    ],
    steps: () => [
      { title: "Termin anfragen", description: "Schreiben Sie uns oder rufen Sie an." },
      { title: "Beratung", description: "Wir besprechen, was zu Ihnen passt." },
      { title: "Genießen", description: "Lehnen Sie sich zurück, den Rest machen wir." },
    ],
  },
  health: {
    match: /praxis|physio|therapie|therapeut|heilpraktik|zahnarzt|arztpraxis|ergotherapie|logopädie|osteopath|psycholog/iu, style: "calm", heading: "Unsere Leistungen",
    sections: ["services", "highlights", "steps", "about", "contact", "cta"],
    highlights: () => [
      { title: "Persönlich", description: "Wir nehmen uns Zeit für Ihr Anliegen." },
      { title: "Verständlich", description: "Wir erklären Ihnen jeden Schritt in Ruhe." },
      { title: "Gut erreichbar", description: "Vereinbaren Sie Ihren Termin unkompliziert." },
    ],
    steps: () => [
      { title: "Termin vereinbaren", description: "Schreiben Sie uns oder rufen Sie an." },
      { title: "Erstes Gespräch", description: "Wir besprechen Ihr Anliegen und Ihre Ziele." },
      { title: "Gemeinsam weiter", description: "Wir planen die nächsten Schritte mit Ihnen." },
    ],
  },
  fitness: {
    match: /yoga|pilates|meditation|wellness|fitness|tanzschule|kampfsport|personal training|kurse?\b/iu, style: "calm", heading: "Kurse und Angebote",
    sections: ["services", "highlights", "steps", "about", "cta"],
    highlights: () => [
      { title: "Ihr eigenes Tempo", description: "Angebote, bei denen Sie in Ihrem Rhythmus bleiben." },
      { title: "Persönlich begleitet", description: "Fragen Sie uns, welches Angebot zu Ihnen passt." },
      { title: "Zeit für sich", description: "Ein Ort für Bewegung, Ruhe und neue Energie." },
    ],
    steps: () => [
      { title: "Probestunde anfragen", description: "Lernen Sie uns unverbindlich kennen." },
      { title: "Ausprobieren", description: "Finden Sie heraus, was Ihnen guttut." },
      { title: "Dranbleiben", description: "Wählen Sie das Angebot, das zu Ihnen passt." },
    ],
  },
  trade: {
    match: /handwerk|schreinerei|tischlerei|elektro|wallbox|dachdeck|malerbetrieb|maler\b|sanitär|heizung|photovoltaik|einbaumöbel|fliesen|garten- und landschaftsbau|bauunternehmen|renovierung/iu, style: "clear", heading: "Leistungen für Ihr Projekt",
    sections: ["services", "highlights", "steps", "about", "cta"],
    highlights: (draft) => [
      { title: "Persönliche Beratung", description: "Wir besprechen Ihr Vorhaben, bevor es losgeht." },
      { title: "Sorgfältige Arbeit", description: "Gut geplant und ordentlich umgesetzt." },
      { title: "Aus der Region", description: draft.location ? `Für Kundinnen und Kunden in ${draft.location} und Umgebung.` : "Für Kundinnen und Kunden in Ihrer Region." },
    ],
    steps: () => [
      { title: "Anfrage", description: "Erzählen Sie uns von Ihrem Vorhaben." },
      { title: "Beratung und Angebot", description: "Wir besprechen die Details und machen Ihnen ein Angebot." },
      { title: "Umsetzung", description: "Wir setzen Ihr Projekt sorgfältig um." },
    ],
  },
  consulting: {
    match: /büro|beratung|agentur|kanzlei|coach|fotostudio|fotograf|projektplanung|steuer|immobilien|makler|versicherung|übersetz|it-service|dienstleist/iu, style: "clear", heading: "Unsere Leistungen",
    sections: ["services", "highlights", "steps", "about", "cta"],
    highlights: () => [
      { title: "Klarer Plan", description: "Sie wissen von Anfang an, wie es weitergeht." },
      { title: "Persönlicher Kontakt", description: "Eine feste Ansprechperson für Ihr Anliegen." },
      { title: "Verständlich erklärt", description: "Wir sprechen Ihre Sprache, nicht Fachchinesisch." },
    ],
    steps: () => [
      { title: "Erstgespräch", description: "Wir lernen Ihr Anliegen kennen." },
      { title: "Vorschlag", description: "Sie erhalten einen klaren Plan und ein Angebot." },
      { title: "Umsetzung", description: "Wir begleiten Sie bis zum Ergebnis." },
    ],
  },
  retail: {
    match: /laden|boutique|geschäft|shop\b|onlineshop|blumen|buchhandlung|feinkost|weinhandlung|second-hand|concept store/iu, style: "warm", heading: "Unser Sortiment",
    sections: ["services", "highlights", "about", "contact", "cta"],
    highlights: () => [
      { title: "Ausgewählt", description: "Ein Sortiment, das wir mit Sorgfalt zusammenstellen." },
      { title: "Persönliche Beratung", description: "Wir helfen Ihnen, das Richtige zu finden." },
      { title: "Schön verpackt", description: "Fragen Sie uns nach Geschenken für Ihren Anlass." },
    ],
  },
};

const generalProfile = {
  style: "clear", heading: "Unser Angebot",
  sections: ["services", "highlights", "about", "cta"],
  highlights: (draft) => [
    { title: "Persönlich", description: "Sie sprechen direkt mit den Menschen, die sich um Ihr Anliegen kümmern." },
    { title: draft.location ? `In ${draft.location}` : "Gut erreichbar", description: "Persönlich, am Telefon oder per E-Mail." },
    { title: "Klar und verlässlich", description: "Sie wissen vorher, was Sie erwartet." },
  ],
};

const profileOf = (industry) => businessProfiles[industry] || generalProfile;

const knownServiceDetails = [
  [/photovoltaik|solaranlage/iu, "Strom aus Sonnenenergie. Besprechen Sie mit uns, was an Ihrem Standort möglich ist."],
  [/wallbox|ladestation/iu, "Lademöglichkeiten für Ihr Elektroauto passend zu Ihrem Stellplatz."],
  [/elektroinstallation/iu, "Elektrik für Ihr Gebäude. Schildern Sie uns die Anforderungen Ihres Projekts."],
  [/energieberatung/iu, "Fragen rund um Energieverbrauch und mögliche Maßnahmen für Ihr Gebäude."],
  [/bauplanung/iu, "Die Anforderungen Ihres Bauvorhabens als Grundlage für die weitere Planung."],
  [/sauerteigbrot/iu, "Ein kräftiges Brot mit aromatischer Kruste."],
  [/meditation/iu, "Eine bewusste Pause mit Raum für Ruhe und Aufmerksamkeit."],
];

const germanList = new Intl.ListFormat("de", { style: "long", type: "conjunction" });

const form = document.querySelector("#brief-form");
const input = document.querySelector("#brief");
const generate = document.querySelector("#generate");
const briefControls = document.querySelector("#brief-controls");
const revisionPanel = document.querySelector("#revision-panel");
const revisionForm = document.querySelector("#revision-form");
const revisionInput = document.querySelector("#revision");
const applyRevision = document.querySelector("#apply-revision");
const undoRevision = document.querySelector("#revision-undo");
const revisionHistory = document.querySelector("#revision-history");
const revisionStatus = document.querySelector("#revision-status");
const wishBox = document.querySelector("#revision-wishes");
const wishList = document.querySelector("#revision-wish-list");
const maxWishes = 10;
const editPreview = document.querySelector("#edit-preview");
const preview = document.querySelector("#preview");
const photo = document.querySelector("#sample-photo");
const status = document.querySelector("#status");
const request = document.querySelector("#request");
const requestHint = document.querySelector("#request-hint");
const exampleButtons = document.querySelectorAll("[data-example]");
const pages = preview.querySelector("#sample-pages");
const menu = preview.querySelector(".sample-nav");
const menuButton = preview.querySelector("#sample-menu-button");
const previewPath = document.querySelector("#preview-path");
const previewDesign = document.querySelector("#preview-design");
const previewDesignLabel = document.querySelector("#preview-design-label");
const extraPages = preview.querySelector("#sample-extra-pages");
const extraLinks = preview.querySelector("#sample-extra-links");
const sampleForm = document.querySelector("#sample-form");
const channels = document.querySelector("#package-channels");
const packageOptions = new Map(Array.from(document.querySelectorAll('[name="package-option"]'), (field) => [field.value, field]));
const packageLabels = {
  setup: "Social-Media-Profile einrichten",
  management: "Laufende Social-Media-Betreuung",
  support: "Website-Betreuung und persönlicher Support",
};
const previewPrefix = "#vorschau/";
const homePage = "startseite";
const editorKey = "nd-website-studio";
const revisionLimit = 10;
const revisions = [];
let current = null;
let busy = false;
let activeExample = "bakery";
let generation = 0;

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const brief = input.value.trim();
  if (busy) return;
  if (brief.length < MIN_BRIEF) {
    input.setCustomValidity("Bitte beschreiben Sie Ihr Unternehmen mit mindestens 15 Zeichen.");
    input.reportValidity();
    return;
  }

  // The template draft shows at once; the AI's version (about 20 seconds) replaces it when it arrives.
  const showDraft = (draft, label) => {
    const visual = findVisual(`${draft.name} ${draft.services.join(" ")}`);
    current = { brief, draft: withPages(draft, brief), label, visual };
    for (const button of exampleButtons) button.setAttribute("aria-pressed", "false");
    render(current.draft, visual);
    returnToHome();
    resetEditing();
  };
  const round = ++generation;
  showDraft(fromTemplate(brief), "Entwurf aus Vorlage");
  setBusy(true);
  generate.textContent = "KI schreibt …";
  status.textContent = "Erster Entwurf. Die KI schreibt gerade eine bessere Version (etwa 20 Sekunden) …";
  showPreviewOnMobile();

  const result = await requestDraft({ brief }, "", 45000);
  if (round !== generation) return; // an example or a newer brief took over meanwhile
  if (result.draft) showDraft(result.draft, "KI-Entwurf");
  status.textContent = result.draft ? "KI-Entwurf" : result.rateLimited ? "Entwurf aus Vorlage. Das KI-Kontingent ist für heute erreicht." : "Entwurf aus Vorlage";
  generate.textContent = "Entwurf erstellen";
  setBusy(false);
  saveEditor();
  if (input.value.trim() === brief && !matchMedia("(max-width: 760px)").matches) revisionInput.focus({ preventScroll: true });
});

revisionForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const instruction = revisionInput.value.trim();
  if (busy || !current || instruction.length < MIN_REVISION) return;

  const previous = current;
  const route = selectedRoute();
  setBusy(true);
  applyRevision.textContent = "KI arbeitet …";
  revisionStatus.textContent = "Die KI setzt Ihre Änderung um (etwa 15 Sekunden) …";

  const result = await requestDraft({ draft: previous.draft, instruction }, "?mode=revise");
  let draft = result.draft;
  // Clear commands (colours, removing or moving sections, pages, "Überschrift: …") are also applied
  // here, on top of the AI's answer: the model sometimes does only part of a wish.
  const base = draft || previous.draft;
  const changes = revisionFromInstruction(withPages(base), instruction);
  if (Object.keys(changes).length) draft = applyDraftRevision(base, changes) || draft;
  const next = draft && withPages(draft);

  if (next && JSON.stringify(normalizeDraft(next)) !== JSON.stringify(normalizeDraft(previous.draft))) {
    revisions.push({ instruction, previous, route });
    if (revisions.length > revisionLimit) revisions.shift();
    current = { ...previous, draft: next, label: result.draft ? "KI-Überarbeitung" : "Bearbeiteter Entwurf" };
    showCurrentDraft(revisedPage(previous.draft, next, route));
    revisionStatus.textContent = "Änderung übernommen.";
    if (revisionInput.value.trim() === instruction) revisionInput.value = "";
    updateRevisionHistory();
    saveEditor();
    showPreviewOnMobile();
  } else if (result.draft) {
    revisionStatus.textContent = "Die KI hat keine Änderung vorgeschlagen. Beschreiben Sie genauer, was sich ändern soll.";
  } else {
    // Without the AI (or beyond what the preview can change) the wish goes into the request:
    // the team builds it, nothing is lost and no error is shown.
    addWish(instruction);
    revisionStatus.textContent = "Diesen Wunsch kann die Vorschau nicht direkt zeigen. Wir haben ihn für Ihre Anfrage notiert und setzen ihn bei der Umsetzung um.";
    if (revisionInput.value.trim() === instruction) revisionInput.value = "";
    saveEditor();
  }
  applyRevision.textContent = "Änderung anwenden";
  setBusy(false);
});

undoRevision.addEventListener("click", () => {
  if (busy || !revisions.length) return;
  const { previous, route } = revisions.pop();
  current = { ...previous, wishes: current.wishes };
  showCurrentDraft(route);
  revisionStatus.textContent = "Letzte Änderung rückgängig gemacht.";
  updateRevisionHistory();
  saveEditor();
  showPreviewOnMobile();
});

async function requestDraft(body, query = "", timeout = 40000) {
  try {
    const response = await fetch(`/api/website-draft${query}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeout),
    });
    if (response.ok) return { draft: normalizeDraft((await response.json()).draft) };
    if (response.status === 503) {
      const error = await response.json().catch(() => null);
      return { localPreview: error?.error === "local_preview" };
    }
    return { rateLimited: response.status === 429 };
  } catch {
    return {};
  }
}

function setBusy(next) {
  busy = next;
  generate.disabled = next;
  applyRevision.disabled = next;
  undoRevision.disabled = next || !revisions.length;
  for (const button of exampleButtons) button.disabled = next;
  if (next) preview.setAttribute("aria-busy", "true");
  else preview.removeAttribute("aria-busy");
  updateRequest();
}

function resetEditing() {
  revisions.length = 0;
  revisionInput.value = "";
  revisionStatus.textContent = "";
  updateEditorVisibility();
  updateRevisionHistory();
}

function updateEditorVisibility() {
  revisionPanel.hidden = !current;
  editPreview.hidden = !current;
  briefControls.toggleAttribute("data-editing", Boolean(current));
  briefControls.open = !current || current.brief !== input.value.trim();
}

function addWish(instruction) {
  if (!current) return;
  const wishes = current.wishes || [];
  if (!wishes.includes(instruction)) current = { ...current, wishes: [...wishes, instruction].slice(-maxWishes) };
  renderWishes();
}

function renderWishes() {
  const wishes = current?.wishes || [];
  wishList.replaceChildren(...wishes.map((wish, index) => {
    const item = document.createElement("li");
    const text = document.createElement("span");
    text.textContent = wish;
    const remove = document.createElement("button");
    remove.type = "button";
    remove.textContent = "Entfernen";
    remove.setAttribute("aria-label", `Wunsch entfernen: ${wish}`);
    remove.addEventListener("click", () => {
      current = { ...current, wishes: current.wishes.filter((_, position) => position !== index) };
      renderWishes();
      saveEditor();
      revisionInput.focus();
    });
    item.append(text, remove);
    return item;
  }));
  wishBox.hidden = !wishes.length;
}

function updateRevisionHistory() {
  revisionHistory.replaceChildren(...revisions.map(({ instruction }) => {
    const item = document.createElement("li");
    item.textContent = instruction;
    return item;
  }));
  revisionHistory.hidden = !revisions.length;
  renderWishes();
  revisionHistory.scrollTop = revisionHistory.scrollHeight;
  undoRevision.disabled = busy || !revisions.length;
}

function showPreviewOnMobile() {
  if (!matchMedia("(max-width: 760px)").matches) return false;
  document.querySelector("#preview-title").scrollIntoView({ block: "start" });
  return true;
}

input.addEventListener("input", () => {
  input.setCustomValidity("");
  updateRequest();
  saveEditor();
});
revisionInput.addEventListener("input", saveEditor);

for (const chip of document.querySelectorAll("[data-command]")) {
  chip.addEventListener("click", () => {
    const command = chip.dataset.command;
    revisionInput.value = command;
    revisionInput.focus();
    revisionInput.setSelectionRange(command.length, command.length);
    // "Überschrift: " waits for the new text; the others can be applied at once.
    if (!command.endsWith(": ")) revisionForm.requestSubmit();
  });
}

for (const button of exampleButtons) {
  button.addEventListener("click", () => {
    const key = button.dataset.example;
    const example = examples[key];
    generation += 1;
    activeExample = key;
    current = null;
    input.value = example.brief;
    input.setCustomValidity("");
    for (const toggle of exampleButtons) toggle.setAttribute("aria-pressed", String(toggle === button));
    status.textContent = "Beispielentwurf";
    render(withPages(example, example.brief), key);
    returnToHome();
    resetEditing();
    updateRequest();
    saveEditor();
    if (matchMedia("(max-width: 760px)").matches) {
      document.querySelector("#preview-title").scrollIntoView({ block: "start" });
    }
  });
}

const deviceButtons = document.querySelectorAll("[data-device]");
const stage = document.querySelector("#preview-stage");
const previewWindow = document.querySelector("#preview-window");
const fullPreview = document.querySelector("#full-preview");
const fullPreviewButton = document.querySelector("#open-full-preview");
const fullPreviewContent = document.querySelector("#full-preview-content");
let beforeFullPreview;

fullPreviewButton.addEventListener("click", () => {
  beforeFullPreview = { route: selectedRoute(), scrollTop: preview.scrollTop };
  menuButton.setAttribute("aria-expanded", "false");
  fullPreviewContent.append(previewWindow);
  fullPreview.showModal();
  preview.scrollTop = 0;
});

fullPreview.addEventListener("close", () => {
  stage.append(previewWindow);
  preview.scrollTop = selectedRoute() === beforeFullPreview.route ? beforeFullPreview.scrollTop : 0;
  fullPreviewButton.focus();
});
for (const button of deviceButtons) {
  button.addEventListener("click", () => {
    setPreviewDevice(button.dataset.device);
    saveEditor();
  });
}

function setPreviewDevice(device) {
  stage.dataset.device = device;
  menuButton.setAttribute("aria-expanded", "false");
  for (const toggle of deviceButtons) toggle.setAttribute("aria-pressed", String(toggle.dataset.device === device));
}

window.addEventListener("hashchange", () => {
  applyPreviewRoute(true);
  saveEditor();
});

sampleForm.addEventListener("submit", (event) => {
  event.preventDefault();
  sampleForm.reset();
  document.querySelector("#sample-form-status").textContent = "Test erfolgreich. In der fertigen Website gehen Nachrichten an Ihr Unternehmen.";
});
sampleForm.querySelector("button").disabled = false;

for (const field of packageOptions.values()) field.addEventListener("change", () => {
  updateChannels();
  saveEditor();
});
channels.addEventListener("change", saveEditor);

request.addEventListener("click", () => {
  if (request.disabled || !current) return;
  saveEditor();
  const { brief, draft, visual } = current;
  const options = ["Website mit Startseite, Angebot, Über uns und Kontakt, eigener Domain und geschäftlicher E-Mail"];
  for (const [key, field] of packageOptions) {
    if (field.checked) options.push(packageLabels[key]);
  }
  const selectedChannels = Array.from(channels.querySelectorAll("input:checked"), (field) => field.value);
  const offers = draft.services.map((title, index) => {
    const detail = draft.serviceDetails[index];
    return detail ? `- ${title}: ${detail}` : `- ${title}`;
  });
  const design = [STYLES[draft.style], draft.palette && PALETTES[draft.palette]].filter(Boolean).join(", ");
  const message = [
    "Ich möchte ein unverbindliches Angebot für mein Business-Paket erhalten.",
    "",
    `Meine Beschreibung: ${brief}`,
    "",
    "Gewünschte Leistungen:",
    ...options.map((option) => `- ${option}`),
    ...(!channels.disabled ? [`Social-Media-Kanäle: ${selectedChannels.join(", ") || "Noch offen"}`] : []),
    "",
    `Design: ${design}`,
    `Branche: ${INDUSTRIES[draft.industry] || INDUSTRIES.general}`,
    `Aufbau der Startseite: ${["Kopfbereich", ...draft.sections.map((kind) => HOME_SECTIONS[kind])].join(" → ")}`,
    [draft.name, draft.location].filter(Boolean).join(" · "),
    "Startseite:",
    draft.headline,
    draft.intro,
    ...(visual && draft.showImage !== false ? [`Bildmotiv in der Vorschau: ${photos[visual].alt}`] : []),
    "Angebot:",
    ...offers,
    ...(draft.sections.includes("highlights") && draft.highlights.length ? ["Vorteile:", ...draft.highlights.map((card) => `- ${card.title}${card.description ? `: ${card.description}` : ""}`)] : []),
    ...(draft.sections.includes("steps") && draft.steps.length ? ["Ablauf:", ...draft.steps.map((card, index) => `${index + 1}. ${card.title}${card.description ? `: ${card.description}` : ""}`)] : []),
    ...(draft.hours ? [`Öffnungszeiten: ${draft.hours}`] : []),
    `Über uns: ${draft.about}`,
    `Kontakt: ${draft.contactIntro}`,
    ...draft.extraPages.map((page) => {
      const items = page.items.map((item) => item.title).join(", ");
      return `${EXTRA_PAGE_LABELS[page.kind]}: ${[page.heading, page.intro, items].filter(Boolean).join(" · ")}`;
    }),
    ...(current.wishes?.length ? ["", "Weitere Wünsche (in der Vorschau noch nicht umgesetzt):", ...current.wishes.map((wish) => `- ${wish}`)] : []),
  ].join("\n");

  try {
    sessionStorage.setItem("nd-website-draft", JSON.stringify({ company: draft.name, message, businessPackage: true }));
    // The request form is on this page (contact-form.js); elsewhere the website service page opens it.
    if (document.querySelector("#contact-dialog")) document.dispatchEvent(new CustomEvent("nd:website-draft-request"));
    else location.assign("/website-erstellen-lassen?entwurf=1");
  } catch {
    // Keep the brief off the URL when the browser blocks storage.
    const mail = new URL("mailto:info@narli-digital.de");
    mail.searchParams.set("subject", "Business-Paket");
    mail.searchParams.set("body", message);
    location.assign(mail.href.replaceAll("+", "%20"));
  }
});

function updateRequest() {
  const changed = current && current.brief !== input.value.trim();
  request.disabled = busy || !current || changed;
  if (!current) {
    requestHint.textContent = "Erstellen Sie oben einen Entwurf für Ihre Anfrage.";
  } else if (changed) {
    requestHint.textContent = "Erstellen Sie einen neuen Entwurf mit Ihrer geänderten Beschreibung.";
  } else {
    requestHint.textContent = "Ihr Website-Entwurf und Ihre Auswahl werden in die unverbindliche Anfrage übernommen.";
  }
}

menuButton.addEventListener("click", () => {
  menuButton.setAttribute("aria-expanded", String(menuButton.getAttribute("aria-expanded") !== "true"));
});

menu.addEventListener("click", (event) => {
  const link = event.target.closest("a[aria-current=page]");
  if (link && menuButton.getAttribute("aria-expanded") === "true") {
    menuButton.setAttribute("aria-expanded", "false");
    menuButton.focus();
  }
});

preview.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && menuButton.getAttribute("aria-expanded") === "true") {
    event.preventDefault();
    menuButton.setAttribute("aria-expanded", "false");
    menuButton.focus();
  }
});

function render(draft, visual) {
  const industry = draft.industry || "general";
  const profile = profileOf(industry);
  const palette = draft.palette || "default";
  preview.dataset.style = draft.style;
  preview.dataset.palette = palette;
  preview.dataset.profile = industry;
  previewDesign.dataset.style = draft.style;
  previewDesign.dataset.palette = palette;
  previewDesignLabel.textContent = palette === "default" ? STYLES[draft.style] : `${STYLES[draft.style]} · ${PALETTES[palette]}`;
  if (visual && draft.showImage !== false) {
    preview.dataset.visual = visual;
    photo.src = `/assets/website-draft/${visual}.webp`;
    photo.alt = photos[visual].alt;
  } else {
    delete preview.dataset.visual;
    photo.removeAttribute("src");
    photo.alt = "";
  }
  document.querySelector("#sample-name").textContent = draft.name;
  const mark = initials(draft.name);
  document.querySelector("#sample-brand-mark").textContent = mark;
  document.querySelector("#sample-identity-mark").textContent = mark;
  const location = document.querySelector("#sample-location");
  location.textContent = draft.location;
  location.hidden = !draft.location;
  document.querySelector("#sample-headline").textContent = draft.headline;
  document.querySelector("#sample-intro").textContent = draft.intro;
  const offers = draft.services.map((title, index) => ({ title, description: draft.serviceDetails[index] }));
  document.querySelector("#sample-offers-title").textContent = profile.heading;
  document.querySelector("#sample-offers").replaceChildren(...offerCards(offers));
  document.querySelector("#sample-about").textContent = draft.about;
  document.querySelector("#sample-contact").textContent = draft.contactIntro;
  const contactLocation = document.querySelector("#sample-contact-location");
  contactLocation.textContent = draft.location;
  contactLocation.hidden = !draft.location;
  extraLinks.replaceChildren(...draft.extraPages.map((page) => previewLink(page.kind, EXTRA_PAGE_LABELS[page.kind])));
  extraPages.replaceChildren(...draft.extraPages.map(renderExtraPage));
  const actions = renderActions(industry, draft.extraPages);
  homeSections.replaceChildren(...draft.sections.map((kind) => homeSectionBuilders[kind]?.(draft, profile, actions)).filter(Boolean));
  renderFooter(draft);
  sampleForm.reset();
  document.querySelector("#sample-form-status").textContent = "";
}

const homeSections = document.querySelector("#sample-home-sections");

// Each home section below the hero, built from the draft. Missing content means no section.
const homeSectionBuilders = {
  services(draft, profile) {
    const offers = draft.services.map((title, index) => ({ title, description: draft.serviceDetails[index] }));
    const section = el("section", "sample-services");
    const heading = el("div", "sample-services-heading");
    const all = previewLink("leistungen", ["trade", "consulting", "health"].includes(draft.industry) ? "Alle Leistungen" : "Alle Angebote");
    all.className = "sample-text-link";
    heading.append(el("h4", "", profile.heading), all);
    const list = el("ul", "sample-offer-grid");
    list.append(...offerCards(offers, "h5"));
    section.append(heading, list);
    return section;
  },
  highlights(draft) {
    if (!draft.highlights?.length) return null;
    const section = el("section", "sample-highlights");
    section.append(el("h4", "", `Warum ${draft.name}?`));
    const list = el("ul", "sample-highlight-grid");
    list.append(...draft.highlights.map((card, index) => {
      const item = el("li");
      item.append(el("span", "sample-highlight-mark", String(index + 1).padStart(2, "0")), el("h5", "", card.title));
      if (card.description) item.append(el("p", "", card.description));
      return item;
    }));
    section.append(list);
    return section;
  },
  steps(draft) {
    if (!draft.steps?.length) return null;
    const section = el("section", "sample-steps");
    section.append(el("h4", "", "So läuft es ab"));
    const list = el("ol", "sample-step-list");
    list.append(...draft.steps.map((card) => {
      const item = el("li");
      item.append(el("h5", "", card.title));
      if (card.description) item.append(el("p", "", card.description));
      return item;
    }));
    section.append(list);
    return section;
  },
  about(draft) {
    if (!draft.about) return null;
    const section = el("section", "sample-story");
    const text = el("div");
    const more = previewLink("ueber-uns", "Mehr über uns");
    more.className = "sample-text-link";
    text.append(el("p", "", draft.about), more);
    section.append(el("h4", "", `Über ${draft.name}`), text);
    return section;
  },
  contact(draft, profile, actions) {
    const section = el("section", "sample-visit");
    const copy = el("div");
    copy.append(el("h4", "", draft.location ? `Besuchen Sie uns in ${draft.location}` : "So erreichen Sie uns"));
    copy.append(el("p", "", draft.contactIntro));
    const details = el("dl", "sample-visit-details");
    const add = (term, value) => { details.append(el("dt", "", term), el("dd", "", value)); };
    if (draft.location) add("Ort", draft.location);
    add("Öffnungszeiten", draft.hours || "Ihre Öffnungszeiten");
    add("Kontakt", "Telefon und E-Mail");
    const button = previewLink(actions.next[0], actions.next[1]);
    button.className = "sample-button";
    section.append(copy, details, button);
    return section;
  },
  cta(draft, profile, actions) {
    const section = el("section", "sample-next");
    const copy = el("div");
    copy.append(el("h4", "", actions.next[2]), el("p", "", actions.next[3]));
    const button = previewLink(actions.next[0], actions.next[1]);
    button.className = "sample-button";
    section.append(copy, button);
    return section;
  },
};

function renderFooter(draft) {
  const foot = document.querySelector("#sample-foot");
  const who = el("div");
  who.append(el("strong", "", draft.name));
  if (draft.location) who.append(el("span", "", draft.location));
  const links = el("div", "sample-foot-links");
  links.append(previewLink("leistungen", "Angebot"), ...draft.extraPages.map((page) => previewLink(page.kind, EXTRA_PAGE_LABELS[page.kind])), previewLink("ueber-uns", "Über uns"), previewLink("kontakt", "Kontakt"));
  const legal = el("div", "sample-foot-legal");
  legal.append(el("span", "", `© ${new Date().getFullYear()} ${draft.name}`), el("span", "", "Impressum"), el("span", "", "Datenschutz"));
  foot.replaceChildren(who, links, legal);
}

function el(tag, className = "", text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function detectIndustry(text) {
  return Object.keys(businessProfiles).find((key) => businessProfiles[key].match.test(text)) || "general";
}

function initials(name) {
  const words = name.match(/[\p{L}\p{N}]+/gu) || [];
  const brand = words.filter((word) => !/^(?:bäckerei|schreinerei|tischlerei|restaurant|yogastudio|praxis|friseursalon|salon|studio|gmbh|ug)$/iu.test(word));
  return (brand.length ? brand : words).slice(0, 2).map((word) => word[0].toLocaleUpperCase("de")).join("") || "";
}

/** The preview's calls to action: hero buttons and the closing call (route, label, title, text). */
function renderActions(industry, pages) {
  const kinds = new Set(pages.map((page) => page.kind));
  let main = ["leistungen", "Angebot entdecken"];
  let alternate = ["kontakt", "Kontakt"];
  let next = ["kontakt", "Kontakt aufnehmen", "Fragen zu unserem Angebot?", "Schreiben Sie uns, wenn Sie mehr erfahren möchten."];

  if (industry === "trade" || industry === "consulting") {
    main = ["kontakt", "Projekt anfragen"];
    alternate = ["leistungen", "Leistungen ansehen"];
    next = ["kontakt", "Projekt anfragen", "Was haben Sie vor?", "Erzählen Sie uns von Ihrem Projekt und was Sie dafür brauchen."];
  }
  if (industry === "salon" || industry === "health") {
    main = ["kontakt", "Termin anfragen"];
    alternate = ["leistungen", "Leistungen ansehen"];
    next = ["kontakt", "Termin anfragen", "Möchten Sie einen Termin?", "Schreiben Sie uns, wann es Ihnen passt."];
  }
  if (kinds.has("termin")) {
    next = ["termin", "Termin anfragen", "Möchten Sie einen Termin?", "Teilen Sie uns Ihr Anliegen und einen passenden Zeitpunkt mit."];
  }
  if (kinds.has("speisekarte")) main = ["speisekarte", "Speisekarte ansehen"];
  if (kinds.has("reservierung")) {
    alternate = ["reservierung", "Tisch anfragen"];
    next = ["reservierung", "Tisch anfragen", "Planen Sie Ihren Besuch", "Für wie viele Personen suchen Sie einen Tisch?"];
  }
  if (kinds.has("kursplan")) main = ["kursplan", "Kursplan ansehen"];
  if (kinds.has("probestunde")) {
    alternate = ["probestunde", "Probestunde anfragen"];
    next = ["probestunde", "Probestunde anfragen", "Probieren Sie einen Kurs aus", "Schreiben Sie uns, welcher Kurs Sie interessiert."];
  }

  for (const [id, [route, label]] of [["sample-main-action", main], ["sample-alt-action", alternate]]) {
    const link = document.getElementById(id);
    link.href = `${previewPrefix}${route}`;
    link.textContent = label;
  }
  return { main, alternate, next };
}

function offerCards(offers, headingTag = "h4") {
  return offers.map(({ title, description }) => {
    const item = document.createElement("li");
    const heading = document.createElement(headingTag);
    heading.textContent = title;
    item.append(heading);
    if (description) {
      const paragraph = document.createElement("p");
      paragraph.textContent = description;
      item.append(paragraph);
    }
    return item;
  });
}

function previewLink(kind, label) {
  const link = document.createElement("a");
  link.href = `${previewPrefix}${kind}`;
  link.textContent = label;
  return link;
}

function renderExtraPage(page) {
  const section = document.createElement("section");
  section.className = "sample-subpage";
  section.dataset.sitePage = page.kind;
  section.hidden = true;

  const heading = document.createElement("h3");
  heading.id = `sample-page-${page.kind}`;
  heading.tabIndex = -1;
  heading.textContent = page.heading;
  section.setAttribute("aria-labelledby", heading.id);
  section.append(heading);

  if (page.intro) {
    const intro = document.createElement("p");
    intro.className = "sample-page-text";
    intro.textContent = page.intro;
    section.append(intro);
  }
  if (page.items.length) {
    const list = document.createElement("ul");
    list.className = "sample-offer-grid";
    list.append(...offerCards(page.items));
    section.append(list);
  }

  const link = previewLink("kontakt", extraPageTemplates[page.kind].action || "Kontakt aufnehmen");
  link.className = "sample-button";
  section.append(link);
  return section;
}

function extraPagesFromBrief(brief, draft, respectNegation = false) {
  const matches = Object.entries(extraPageTemplates).flatMap(([kind, template]) => {
    const match = respectNegation ? findRequestedPage(brief, template.match) : template.match.exec(brief);
    if (!match) return [];
    const { heading, intro, useServices } = template;
    const items = useServices ? draft.services.map((title) => ({ title })) : [];
    return [{ kind, heading, intro, items, index: match.index }];
  });
  matches.sort((a, b) => a.index - b.index);
  return normalizeExtraPages(matches);
}

function withPages(draft, brief = "") {
  const business = [draft.name, draft.location].filter(Boolean).join(" · ");
  return {
    ...draft,
    serviceDetails: draft.serviceDetails || [],
    about: draft.about || `${business}. ${draft.intro} Gerne besprechen wir persönlich, welches Angebot zu Ihnen passt.`,
    contactIntro: draft.contactIntro || "Haben Sie Fragen zu unserem Angebot? Schreiben Sie uns und erzählen Sie uns, wie wir Ihnen helfen können.",
    extraPages: draft.extraPages || extraPagesFromBrief(brief, draft, true),
    ...sectionDefaults(draft, brief),
  };
}

/** Industry, home sections, highlights and steps for a draft that does not bring its own. */
function sectionDefaults(draft, brief = "") {
  const industry = draft.industry || detectIndustry([brief, draft.name, ...draft.services, draft.intro].join(" "));
  const profile = profileOf(industry);
  // The AI's highlights (claims are filtered out on the server) are topped up to three from the template.
  const own = draft.highlights || [];
  const titles = new Set(own.map((card) => card.title.toLocaleLowerCase("de")));
  const highlights = [...own, ...profile.highlights(draft).filter((card) => !titles.has(card.title.toLocaleLowerCase("de")))].slice(0, 3);
  const steps = draft.steps || profile.steps?.(draft) || [];
  let base = draft.sections || profile.sections;
  // Opening hours from the brief belong on the home page: they appear in the contact section.
  if (!draft.sections && draft.hours && !base.includes("contact")) {
    const ctaAt = base.indexOf("cta");
    base = ctaAt < 0 ? [...base, "contact"] : [...base.slice(0, ctaAt), "contact", ...base.slice(ctaAt)];
  }
  const sections = base.filter((kind) =>
    (kind !== "highlights" || highlights.length) && (kind !== "steps" || steps.length));
  return { industry, highlights, steps, sections };
}

function updateChannels() {
  channels.disabled = !packageOptions.get("setup").checked && !packageOptions.get("management").checked;
  channels.hidden = channels.disabled;
}

function applyPreviewRoute(focus = false) {
  const hash = location.hash;
  if (hash && !hash.startsWith(previewPrefix)) return;
  const route = hash.slice(previewPrefix.length) || homePage;
  showPage(pageForRoute(route), focus);
}

function pageForRoute(route) {
  return Array.from(pages.querySelectorAll("[data-site-page]")).find((page) => page.dataset.sitePage === route)
    || pages.querySelector('[data-site-page="startseite"]');
}

function showPage(activePage, focus) {
  const route = activePage.dataset.sitePage;
  menuButton.setAttribute("aria-expanded", "false");
  previewPath.textContent = route === homePage ? "/" : `/${route}`;
  for (const page of pages.querySelectorAll("[data-site-page]")) page.hidden = page !== activePage;
  for (const link of menu.querySelectorAll("a")) {
    if (link.hash === `${previewPrefix}${route}`) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  preview.scrollTop = 0;
  if (focus) activePage.querySelector("h3").focus({ preventScroll: true });
}

function returnToHome() {
  if (location.hash.startsWith(previewPrefix)) history.replaceState(history.state, "", `${location.pathname}${location.search}`);
  showPage(pages.querySelector('[data-site-page="startseite"]'), false);
}

function selectedRoute() {
  return pages.querySelector("[data-site-page]:not([hidden])")?.dataset.sitePage || homePage;
}

function revisedPage(previous, next, route) {
  const changedPage = next.extraPages.find((page) => {
    const before = previous.extraPages.find((entry) => entry.kind === page.kind);
    return JSON.stringify(before) !== JSON.stringify(page);
  });
  if (changedPage) return changedPage.kind;
  if (next.headline !== previous.headline || next.intro !== previous.intro) return homePage;
  if (next.about !== previous.about) return "ueber-uns";
  if (next.contactIntro !== previous.contactIntro) return "kontakt";
  if (JSON.stringify(next.services) !== JSON.stringify(previous.services)
    || JSON.stringify(next.serviceDetails) !== JSON.stringify(previous.serviceDetails)) return "leistungen";
  return route;
}

function showCurrentDraft(route) {
  status.textContent = current.label;
  render(current.draft, current.visual);
  const active = pageForRoute(route);
  const url = new URL(location.href);
  url.hash = active.dataset.sitePage === homePage ? "" : `${previewPrefix}${active.dataset.sitePage}`;
  history.replaceState(history.state, "", url);
  showPage(active, false);
}

function saveEditor() {
  try {
    sessionStorage.setItem(editorKey, JSON.stringify({
      current, revisions, activeExample,
      brief: input.value,
      instruction: revisionInput.value,
      route: selectedRoute(),
      device: stage.dataset.device,
      options: Array.from(packageOptions.values(), (field) => [field.value, field.checked]),
      channels: Array.from(channels.querySelectorAll("input:checked"), (field) => field.value),
    }));
  } catch {
    // The editor also works with browser storage disabled.
  }
}

function reviveDraft(saved) {
  const draft = normalizeDraft(saved?.draft);
  const brief = typeof saved?.brief === "string" ? saved.brief.slice(0, MAX_BRIEF).trim() : "";
  if (!draft || brief.length < MIN_BRIEF) return null;
  const labels = ["Entwurf aus Vorlage", "KI-Entwurf", "KI-Überarbeitung", "Bearbeiteter Entwurf"];
  const label = saved.label === "Lokal bearbeitet" ? "Bearbeiteter Entwurf" : labels.includes(saved.label) ? saved.label : labels[0];
  const wishes = Array.isArray(saved.wishes)
    ? saved.wishes.filter((wish) => typeof wish === "string" && wish.trim()).map((wish) => wish.slice(0, MAX_REVISION).trim()).slice(0, maxWishes)
    : [];
  const visual = typeof saved.visual === "string" && Object.hasOwn(photos, saved.visual) ? saved.visual : undefined;
  return { brief, draft: withPages(draft, brief), label, visual, wishes };
}

function restoreEditor() {
  let saved;
  try {
    saved = JSON.parse(sessionStorage.getItem(editorKey));
  } catch {
    saved = null;
  }

  if (typeof saved?.activeExample === "string" && Object.hasOwn(examples, saved.activeExample)) activeExample = saved.activeExample;
  current = reviveDraft(saved?.current);
  input.value = typeof saved?.brief === "string" ? saved.brief.slice(0, MAX_BRIEF) : current?.brief || "";
  revisionInput.value = typeof saved?.instruction === "string" ? saved.instruction.slice(0, MAX_REVISION) : "";

  if (current) {
    for (const entry of Array.isArray(saved.revisions) ? saved.revisions.slice(-revisionLimit) : []) {
      const previous = reviveDraft(entry?.previous);
      const instruction = typeof entry?.instruction === "string" ? entry.instruction.slice(0, MAX_REVISION).trim() : "";
      if (previous && previous.brief === current.brief && instruction) revisions.push({ previous, instruction, route: entry.route });
    }
    status.textContent = current.label;
    revisionStatus.textContent = "Ihr Entwurf wurde wiederhergestellt.";
    render(current.draft, current.visual);
  } else {
    const example = examples[activeExample];
    render(withPages(example, example.brief), activeExample);
  }

  for (const button of exampleButtons) button.setAttribute("aria-pressed", String(!current && button.dataset.example === activeExample));
  for (const entry of Array.isArray(saved?.options) ? saved.options : []) {
    if (Array.isArray(entry) && packageOptions.has(entry[0]) && typeof entry[1] === "boolean") packageOptions.get(entry[0]).checked = entry[1];
  }
  const checkedChannels = new Set(Array.isArray(saved?.channels) ? saved.channels : []);
  for (const field of channels.querySelectorAll("input")) field.checked = checkedChannels.has(field.value);

  const hash = location.hash;
  showPage(pageForRoute(hash.startsWith(previewPrefix) ? hash.slice(previewPrefix.length) : saved?.route), false);
  setPreviewDevice(saved?.device === "mobile" ? "mobile" : "desktop");
  updateChannels();
  updateEditorVisibility();
  updateRevisionHistory();
  updateRequest();
}

const editableText = [
  ["hours", /öffnungszeiten|sprechzeiten/iu],
  ["contactIntro", /kontakttext|iletişim metni/iu],
  ["about", /über uns|hakkımızda/iu],
  ["intro", /einleitung|untertitel|intro|giriş/iu],
  ["headline", /überschrift|\btitel\b|başlık|başlığı/iu],
  ["name", /firmenname|unternehmensname|firma adı/iu],
  ["services", /leistungen|hizmetler/iu],
];

const paletteOptions = [
  ["navy", /dunkelblau|marineblau|navy|lacivert|koyu mavi/iu],
  ["blue", /blau|mavi/iu],
  ["green", /grün|yeşil/iu],
  ["dark", /dunkel|schwarz|anthrazit|koyu|siyah/iu],
  ["light", /hell|weiß|weiss|açık|beyaz/iu],
  ["default", /standardfarben|ursprüngliche farben/iu],
];

function textRevision(label, value) {
  const field = editableText.find(([, match]) => match.test(label))?.[0];
  const text = value.trim().replace(/^[„“"«]+|[“”"»]+$/gu, "");
  if (!field || !text) return {};
  if (field === "services") return { services: text.split(/[,;\n]+|\s+(?:und|ve)\s+/iu).map((service) => service.trim()).filter(Boolean) };
  return { [field]: text };
}

function revisionFromInstruction(draft, instruction) {
  const direct = instruction.match(/^([^:\n]{2,36}):\s*([\s\S]+)$/u);
  if (direct) {
    const change = textRevision(direct[1], direct[2]);
    // Opening hours show in the contact section, so it comes back if it was removed.
    if (change.hours) {
      const sections = draft.sections || sectionDefaults(draft).sections;
      if (!sections.includes("contact")) change.sections = [...sections.filter((kind) => kind !== "cta"), "contact", ...(sections.includes("cta") ? ["cta"] : [])];
    }
    if (Object.keys(change).length) return change;
  }

  const quotes = [];
  const command = instruction.replace(/„([^“”]+)[“”]|“([^”]+)”|"([^"]+)"/gu, (_match, german, curly, straight) => {
    quotes.push(german || curly || straight);
    return `§${quotes.length - 1}§`;
  });
  const changes = {};
  const clauses = command.split(/[;\n]+|(?<=[.!?])\s+|\s+(?:und|ve)\s+(?=(?:füge|entferne|lösche|mach|ändere|ekle|kaldır|sil)\b)/iu);
  for (const clause of clauses) {
    const quoted = clause.match(/§(\d+)§/u);
    const spoken = clause.match(/^((?:ändere|setze|ersetze|schreibe)\s+.+?)\s+(?:auf|in|zu|durch)\s+(.+?)[.!?]?$/iu);
    const replacement = spoken && editableText.some(([, match]) => match.test(spoken[1])) ? spoken : null;
    const action = replacement?.[1] || clause;
    const value = quoted ? quotes[Number(quoted[1])] : replacement?.[2];
    const matchingPages = extraPagesFromBrief(action, { ...draft, ...changes });
    if (value) {
      const change = textRevision(action, value);
      if (matchingPages.length && (change.headline || change.intro)) {
        const kinds = new Set(matchingPages.map((page) => page.kind));
        changes.extraPages = (changes.extraPages || draft.extraPages).map((page) => kinds.has(page.kind) ? { ...page, heading: change.headline || page.heading, intro: change.intro || page.intro } : page);
      } else {
        Object.assign(changes, change);
      }
    }

    const palette = paletteOptions.find(([, match]) => match.test(action))?.[0];
    if (palette) changes.palette = palette;
    if (/warm|gemütlich|einladend|sıcak/iu.test(action)) changes.style = "warm";
    if (/elegant|ruhig|sakin/iu.test(action)) changes.style = "calm";
    if (/modern|minimalistisch|schlicht|professionell|profesyonel/iu.test(action)) changes.style = "clear";

    const remove = /entfern|lösch|streich|weglass|wegnehm|nimm\b.*\b(?:raus|heraus|weg)\b|herausnehm|ausblend|nicht mehr|ohne|\bkein(?:e|en)?\b|kaldır|\bsil\b/iu.test(action);
    if (/\b(?:bild|foto|vorschaubild)\b|görsel|fotoğraf/iu.test(action)) {
      if (remove) changes.showImage = false;
      else if (/zeig|einblend|wieder|göster|ekle/iu.test(action)) changes.showImage = true;
    }
    const sectionChange = sectionRevision(action, { ...draft, ...changes }, remove);
    if (sectionChange) Object.assign(changes, sectionChange);
    if (matchingPages.length && !value) {
      const pagesByKind = new Map((changes.extraPages || draft.extraPages).map((page) => [page.kind, page]));
      for (const page of matchingPages) {
        if (!findRequestedPage(action, extraPageTemplates[page.kind].match) || (remove && matchingPages.length === 1)) pagesByKind.delete(page.kind);
        else if (!pagesByKind.has(page.kind)) pagesByKind.set(page.kind, page);
      }
      changes.extraPages = [...pagesByKind.values()];
    }
  }
  return changes;
}

// Home sections by the words people use for them.
const sectionWords = [
  ["highlights", /vorteile|warum wir|stärken|highlights/iu],
  ["steps", /ablauf|so läuft|schritte|vorgehen/iu],
  ["contact", /kontaktbereich|anfahrt|öffnungszeiten|besuchen sie uns/iu],
  ["about", /über[- ]uns[- ]?(?:abschnitt|bereich|teil)|abschnitt über uns/iu],
  ["services", /angebots?(?:abschnitt|bereich)|leistungs(?:abschnitt|bereich)|abschnitt (?:angebot|leistungen)/iu],
];

/** "Ablauf entfernen", "Füge den Abschnitt Vorteile hinzu", "Vorteile nach oben". */
function sectionRevision(action, draft, remove) {
  const kind = sectionWords.find(([, match]) => match.test(action))?.[0];
  if (!kind) return null;
  const withDefaults = { ...draft, ...sectionDefaults(draft) };
  let sections = [...withDefaults.sections];
  const extra = {};
  if (remove) sections = sections.filter((entry) => entry !== kind);
  else if (/nach oben|an den anfang|zuerst|ganz oben/iu.test(action)) sections = [kind, ...sections.filter((entry) => entry !== kind)];
  else if (/nach unten|ans ende|zuletzt|ganz unten/iu.test(action)) sections = [...sections.filter((entry) => entry !== kind), kind];
  else if (/hinzu|ergänz|zeig|einfüg|wieder|ekle/iu.test(action) && !sections.includes(kind)) {
    const ctaAt = sections.indexOf("cta");
    sections = ctaAt < 0 ? [...sections, kind] : [...sections.slice(0, ctaAt), kind, ...sections.slice(ctaAt)];
    const profile = profileOf(withDefaults.industry);
    if (kind === "steps" && !withDefaults.steps.length) extra.steps = (profile.steps || businessProfiles.consulting.steps)(withDefaults);
    if (kind === "highlights" && !withDefaults.highlights.length) extra.highlights = profile.highlights(withDefaults);
  } else return null;
  return { sections, ...extra };
}

function findVisual(description) {
  return Object.keys(photos).find((key) => photos[key].match.test(description));
}

function fromTemplate(brief) {
  const parsed = parseWebsiteBrief(brief);
  const { description, location: place } = parsed;
  const describedServices = parsed.offers.map((offer) => offer.title);
  const services = describedServices.map((service) => service[0].toLocaleUpperCase("de") + service.slice(1));

  const name = parsed.name || description.match(/\b(?:Bäckerei|Schreinerei|Yogastudio|Friseursalon|Restaurant|Café|Praxis|Fotostudio|Elektrobetrieb|Kanzlei)\b/iu)?.[0] || "Ihr Unternehmen";
  const visual = findVisual(`${name} ${services.join(" ")}`);
  const industry = detectIndustry(`${name} ${services.join(" ")} ${description}`);
  const profile = profileOf(industry);
  let style = profile.style || "clear";
  const styleRequest = parsed.style || description;
  if (/\b(?:warm|einladend|gemütlich)\b/iu.test(styleRequest)) style = "warm";
  if (/\b(?:ruhig|elegant|natürlich)\b/iu.test(styleRequest)) style = "calm";
  if (/\b(?:modern|minimalistisch|klar)\b/iu.test(styleRequest)) style = "clear";

  const listedServices = germanList.format(describedServices);
  const intro = listedServices ? `${listedServices[0].toLocaleUpperCase("de")}${listedServices.slice(1)}${place ? ` in ${place}` : ""}.` : `Entdecken Sie ${name}${place ? ` in ${place}` : ""} und lernen Sie unser Angebot kennen.`;
  const profileHeadline = {
    restaurant: /saisonal|jahreszeit/iu.test(description) ? "Saison auf dem Teller." : "Wir freuen uns auf Ihren Besuch.",
    trade: /elektro|wallbox|photovoltaik/iu.test(description) ? "Elektrik für Ihr Vorhaben." : "Handwerk für Ihr Vorhaben.",
    consulting: "Ein klarer Plan für Ihr Vorhaben.",
    salon: "Zeit für Sie.",
    health: "Gut aufgehoben.",
    retail: "Schön, dass Sie da sind.",
  }[industry];
  const headline = parsed.headline || examples[visual]?.headline || profileHeadline || (place ? `${name} in ${place}` : name);
  const example = examples[visual];
  const serviceDetails = services.map((service, position) => {
    const index = example?.services.findIndex((entry) => entry.toLocaleLowerCase("de") === service.toLocaleLowerCase("de"));
    return parsed.offers[position].description || example?.serviceDetails[index] || knownServiceDetails.find(([match]) => match.test(service))?.[1] || "";
  });
  const about = parsed.about || (listedServices ? `${name}${place ? ` in ${place}` : ""} bietet ${listedServices}. Lernen Sie unsere Leistungen kennen und sprechen Sie uns bei Fragen direkt an.` : undefined);
  const palette = parsed.style && paletteOptions.find(([, match]) => match.test(parsed.style))?.[0];
  return normalizeDraft({
    name,
    location: place,
    style,
    palette,
    showImage: parsed.hideImage ? false : undefined,
    headline,
    intro,
    about,
    contactIntro: parsed.contactIntro,
    hours: parsed.hours,
    industry,
    services: services.length ? services : ["Leistungen kennenlernen"],
    serviceDetails,
  });
}

// The site header on this page (the other service pages get this from landing-pages.js).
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
for (const link of document.querySelectorAll("[data-studio-start]")) {
  link.addEventListener("click", (event) => {
    event.preventDefault();
    document.querySelector("#studio").scrollIntoView({ block: "start" });
    const field = current ? revisionInput : input;
    field.focus({ preventScroll: true });
  });
}

restoreEditor();
