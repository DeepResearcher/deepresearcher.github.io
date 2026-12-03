export const MAX_BRIEF = 600;
export const MIN_BRIEF = 15;
export const MAX_REVISION = 600;
export const MIN_REVISION = 3;

export const STYLES = {
  warm: "Warm und einladend",
  clear: "Klar und modern",
  calm: "Ruhig und elegant",
};

export const PALETTES = {
  default: "Standardfarben",
  light: "Hell",
  dark: "Dunkel",
  navy: "Dunkelblau",
  blue: "Blau",
  green: "Grün",
};

export const EXTRA_PAGE_LABELS = {
  speisekarte: "Speisekarte",
  reservierung: "Reservierung",
  kursplan: "Kursplan",
  probestunde: "Probestunde",
  referenzen: "Referenzen",
  termin: "Termine",
  faq: "Häufige Fragen",
};

/** Kinds of business; they pick the default sections, texts, icon and layout of the preview. */
export const INDUSTRIES = {
  bakery: "Bäckerei oder Konditorei",
  restaurant: "Restaurant oder Café",
  salon: "Friseur oder Kosmetik",
  health: "Praxis oder Therapie",
  fitness: "Yoga, Sport oder Kurse",
  trade: "Handwerk",
  consulting: "Beratung oder Dienstleistung",
  retail: "Laden oder Shop",
  general: "Anderes Unternehmen",
};

/** The sections of the home page below the hero, in the order they appear. */
export const HOME_SECTIONS = {
  services: "Angebot",
  highlights: "Vorteile",
  steps: "Ablauf",
  about: "Über uns",
  contact: "Kontaktbereich",
  cta: "Aufruf zum Kontakt",
};

const MAX_EXTRA_PAGES = 4;
const cardLimits = { title: 50, description: 140 };
const MAX_PAGE_ITEMS = 3;
const extraPageLimits = { heading: 75, intro: 200 };
const pageItemLimits = { title: 65, description: 135 };

const textLimits = {
  name: 65,
  location: 55,
  headline: 105,
  intro: 220,
};

const pageTextLimits = { about: 420, contactIntro: 190, hours: 160 };
const textFields = { ...textLimits, ...pageTextLimits };
const serviceDetailLimit = 200;
const textProperties = (limits) => Object.fromEntries(Object.entries(limits).map(([field, maxLength]) => [field, { type: "string", maxLength }]));

export const draftSchema = {
  type: "object",
  properties: {
    ...textProperties(textFields),
    style: { type: "string", enum: Object.keys(STYLES) },
    palette: { type: "string", enum: Object.keys(PALETTES) },
    industry: { type: "string", enum: Object.keys(INDUSTRIES) },
    showImage: { type: "boolean" },
    sections: { type: "array", items: { type: "string", enum: Object.keys(HOME_SECTIONS) }, maxItems: Object.keys(HOME_SECTIONS).length },
    highlights: { type: "array", maxItems: 3, items: cardSchema() },
    steps: { type: "array", maxItems: 3, items: cardSchema() },
    services: { type: "array", items: { type: "string", maxLength: 65 }, minItems: 1, maxItems: 3 },
    serviceDetails: { type: "array", items: { type: "string", maxLength: serviceDetailLimit }, minItems: 1, maxItems: 3 },
    extraPages: {
      type: "array",
      maxItems: MAX_EXTRA_PAGES,
      items: {
        type: "object",
        properties: {
          kind: { type: "string", enum: Object.keys(EXTRA_PAGE_LABELS) },
          ...textProperties(extraPageLimits),
          items: {
            type: "array",
            maxItems: MAX_PAGE_ITEMS,
            items: {
              type: "object",
              properties: textProperties(pageItemLimits),
              required: Object.keys(pageItemLimits),
              additionalProperties: false,
            },
          },
        },
        required: ["kind", ...Object.keys(extraPageLimits), "items"],
        additionalProperties: false,
      },
    },
  },
  required: [...Object.keys(textLimits), "about", "contactIntro", "style", "industry", "services", "serviceDetails", "highlights", "sections", "extraPages"],
  additionalProperties: false,
};

function cardSchema() {
  return { type: "object", properties: textProperties(cardLimits), required: Object.keys(cardLimits), additionalProperties: false };
}

export const revisionSchema = {
  type: "object",
  properties: draftSchema.properties,
  additionalProperties: false,
};

const briefFieldNames = {
  name: "name", firmenname: "name", firma: "name", unternehmen: "name",
  ort: "location", standort: "location", sitz: "location", stadt: "location",
  leistungen: "offers", angebot: "offers", produkte: "offers",
  überschrift: "headline", headline: "headline", titel: "headline",
  "über uns": "about", kontakttext: "contactIntro",
  design: "style", stil: "style", farben: "style", seiten: "pages", menü: "pages",
  öffnungszeiten: "hours", sprechzeiten: "hours", geöffnet: "hours",
};

export function parseWebsiteBrief(brief) {
  const text = brief.trim().replace(/\r\n?/g, "\n");
  const description = text.replace(/\s+/gu, " ");
  const pattern = new RegExp(`(?:^|[\\n;,.])\\s*(${Object.keys(briefFieldNames).join("|")}):[^\\S\\n]*`, "giu");
  const labels = [...text.matchAll(pattern)];
  const fields = {};
  for (const [index, label] of labels.entries()) {
    const key = briefFieldNames[label[1].toLocaleLowerCase("de")];
    const value = text.slice(label.index + label[0].length, labels[index + 1]?.index).trim();
    if (value) fields[key] = value;
  }

  const lead = description.split(/[.!?;]/u, 1)[0];
  const commaPair = lead.match(/^([^,]{2,65}),\s*([A-ZÄÖÜ][\p{L}\p{M} -]{1,53})$/u);
  const shorthand = commaPair && !/\b(?:in|aus|mit|für|bieten)\b/iu.test(commaPair[1]) ? commaPair : null;
  const introduction = description.match(/(?:web(?:site|seite) für |homepage für |(?:betreiben|führe|haben|sind) )(?:(?:die|das|den|eine|einen|ein) )?([^.!?;,]+?)(?=\s+(?:in|aus|mit)\s+|[.!?;,]|$)/iu)?.[1];
  const declaredName = lead.match(/^([^,]{2,65}?)\s+ist\s+(?:ein|eine)\s+/iu)?.[1];
  // "Friseursalon Schnittpunkt in Hoppegarten": a name before "in <Ort>" in a first sentence without a verb.
  const placedName = /\s(?:ist|sind|bin|bieten|biete|gibt|haben|hat|betreiben|machen|backen)\s/iu.test(` ${lead} `) ? null
    : lead.match(/^(?!(?:wir|ich|unser|unsere|mein|meine|die|der|das|ein|eine|einen)\s)(\p{Lu}[\p{L}\p{N}&'. -]{1,63}?)\s+(?:in|aus)\s+\p{Lu}/u)?.[1];
  const city = description.match(/\b(?:in|aus)\s+([A-ZÄÖÜ][\p{L}-]*(?:\s+(?:(?:am|im|an der|an den)\s+)?[A-ZÄÖÜ][\p{L}-]*){0,2})(?=[.!?,;]|\s|$)/u)?.[1];
  const explicitOffer = description.match(/\b(?:wir (?:bieten|backen|fertigen|installieren|planen|verkaufen)|ich biete|bietet|spezialisiert auf)\s+([^.!?;]+)/iu)?.[1];
  const websiteOffer = /\b(?:webseite|website|homepage) für\b/iu.test(lead) ? lead.match(/\smit\s+(.+)$/iu)?.[1] : "";
  const standaloneOffer = description.split(/[.!?]\s+/u).slice(1).find((sentence) => /^[\p{Lu}][\p{L}\d /-]{2,45},\s+[\p{Lu}][\p{L}\d ,/-]{2,85}\s+und\s+[\p{Lu}][\p{L}\d /-]{2,45}$/u.test(sentence));

  return {
    description,
    name: firstClause(fields.name || introduction || declaredName || shorthand?.[1] || placedName),
    location: firstClause(fields.location || shorthand?.[2] || city),
    offers: parseOffers(fields.offers || explicitOffer || websiteOffer || standaloneOffer || ""),
    headline: fields.headline?.split("\n", 1)[0].trim(),
    about: fields.about,
    contactIntro: fields.contactIntro,
    // Only the first line: "8.00–18.00 Uhr" must keep its dots.
    hours: fields.hours?.split(/\n/u, 1)[0].trim() || "",
    style: fields.style || description.split(/[.!?]\s+/u).find((part) => /(?:seite|design|stil|farben?)\s/iu.test(part) && !/^web(?:seite|site) für\b/iu.test(part)),
    hideImage: /\b(?:ohne|kein(?:e|en)?)\s+(?:ein )?(?:bild(?:er)?|foto(?:s)?|vorschaubild)\b/iu.test(description),
  };
}

function firstClause(value) {
  return value?.split(/[.!?;\n]/u, 1)[0].trim() || "";
}

function parseOffers(value) {
  const bullets = /^(?:[-*•]\s*|\d+[.)]\s+)/u;
  const lines = value.split("\n").map((line) => line.trim()).filter(Boolean);
  const endOfList = bullets.test(lines[0] || "") ? lines.findIndex((line) => !bullets.test(line)) : -1;
  const entries = lines.length > 1 ? lines.slice(0, endOfList < 0 ? lines.length : endOfList).map((line) => line.replace(bullets, ""))
    : value.split(/,|\s+und\s+/iu).map((entry) => entry.trim().replace(bullets, ""));
  return entries.map((entry) => {
    const [title, ...detail] = entry.split(/\s+[–—-]\s+|:\s+/u);
    return { title: title.trim().replace(/^(?:ein|eine|einen)\s+/iu, ""), description: detail.join(" – ").trim() };
  }).filter((entry) => entry.title).slice(0, 3);
}

export function findRequestedPage(brief, pattern) {
  const matches = brief.matchAll(new RegExp(pattern.source, pattern.global ? pattern.flags : `${pattern.flags}g`));
  let requested = null;
  for (const match of matches) {
    const before = brief.slice(0, match.index).split(/[,.;!?\n]|\b(?:aber|jedoch|sondern|mit)\b/iu).at(-1);
    const after = brief.slice(match.index + match[0].length).split(/[,.;!?\n]/u)[0];
    const no = /\b(?:kein(?:e|en|er|es)?|ohne|nicht(?!\s+nur\b))\s+(?:[\p{L}-]+\s*){0,3}$/iu.test(before)
      || /^(?:[\p{L}-]+)?\s+(?:nein|weglassen|entfernen)\b/iu.test(after);
    requested = no ? null : match;
  }
  return requested;
}

/**
 * One line of text, at most maxLength characters. Stray marks a model may put in front (">", "-",
 * "•", "*") go; text that is too long ends at the last whole word with "…" instead of mid-word.
 */
function cleanText(value, maxLength) {
  if (typeof value !== "string") return "";
  const text = value.replace(/\s+/g, " ").trim().replace(/^[^\p{L}\p{N}„"'(«]+/u, "");
  if (text.length <= maxLength) return text;
  const cut = text.slice(0, maxLength - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > maxLength * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,;:–-]+$/u, "")}…`;
}

export function normalizeDraft(value) {
  if (typeof value?.style !== "string" || !Object.hasOwn(STYLES, value.style) || !Array.isArray(value.services)) return null;

  const draft = Object.fromEntries(Object.entries(textLimits).map(([field, limit]) => [field, cleanText(value[field], limit)]));
  const details = Array.isArray(value.serviceDetails) ? value.serviceDetails : [];
  const offers = value.services.slice(0, 3).map((service, index) => ({
    title: cleanText(service, 65),
    description: cleanText(details[index], serviceDetailLimit),
  })).filter((offer) => offer.title);
  if (!draft.name || !draft.headline || !draft.intro || !offers.length) return null;

  for (const [field, limit] of Object.entries(pageTextLimits)) {
    const text = cleanText(value[field], limit);
    if (text) draft[field] = text;
  }
  const serviceDetails = offers.map((offer) => offer.description);
  if (serviceDetails.some(Boolean)) draft.serviceDetails = serviceDetails;
  if (typeof value.palette === "string" && Object.hasOwn(PALETTES, value.palette)) draft.palette = value.palette;
  if (typeof value.showImage === "boolean") draft.showImage = value.showImage;
  if (typeof value.industry === "string" && Object.hasOwn(INDUSTRIES, value.industry)) draft.industry = value.industry;
  if (Array.isArray(value.sections)) {
    draft.sections = [...new Set(value.sections.filter((kind) => typeof kind === "string" && Object.hasOwn(HOME_SECTIONS, kind)))];
  }
  for (const field of ["highlights", "steps"]) {
    if (Array.isArray(value[field])) draft[field] = normalizeCards(value[field]);
  }
  if (Array.isArray(value.extraPages)) draft.extraPages = normalizeExtraPages(value.extraPages);
  return { ...draft, style: value.style, services: offers.map((offer) => offer.title) };
}

export function applyDraftRevision(draft, changes) {
  if (!changes || typeof changes !== "object" || Array.isArray(changes)) return null;

  const updated = { ...draft };
  for (const field of Object.keys(revisionSchema.properties)) {
    if (Object.hasOwn(changes, field)) updated[field] = changes[field];
  }
  if (Array.isArray(changes.services) && !Object.hasOwn(changes, "serviceDetails")) {
    const descriptions = new Map(draft.services.map((title, index) => [title, draft.serviceDetails?.[index] || ""]));
    updated.serviceDetails = changes.services.map((title) => descriptions.get(cleanText(title, 65)) || "");
  }
  return normalizeDraft(updated);
}

/** Up to three cards with a title (and an optional line), e.g. highlights or steps. */
export function normalizeCards(value) {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 3).map((card) => ({
    title: cleanText(card?.title, cardLimits.title),
    description: cleanText(card?.description, cardLimits.description),
  })).filter((card) => card.title);
}

export function normalizeExtraPages(value) {
  if (!Array.isArray(value)) return [];

  const pages = new Map();
  for (const page of value) {
    const kind = page?.kind;
    if (typeof kind !== "string" || !Object.hasOwn(EXTRA_PAGE_LABELS, kind) || pages.has(kind)) continue;

    const items = Array.isArray(page.items) ? page.items.slice(0, MAX_PAGE_ITEMS).map((item) => ({
      title: cleanText(item?.title, pageItemLimits.title),
      description: cleanText(item?.description, pageItemLimits.description),
    })).filter((item) => item.title) : [];

    pages.set(kind, {
      kind,
      heading: cleanText(page.heading, extraPageLimits.heading) || EXTRA_PAGE_LABELS[kind],
      intro: cleanText(page.intro, extraPageLimits.intro),
      items,
    });
    if (pages.size === MAX_EXTRA_PAGES) break;
  }
  return [...pages.values()];
}
