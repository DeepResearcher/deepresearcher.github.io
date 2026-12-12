// Builds the sector pages (/website-fuer-friseure, /website-fuer-handwerker, …) and their overview
// /website-branchen. Each page answers what customers of that sector look for on a website and leads into the
// Website-Studio with a sample description of the sector (/website-studio?branche=<key>, see
// website-studio-branchen.mjs). German only, like the studio.
//
//   node tools/build-branchen-pages.mjs          write the files
//   node tools/build-branchen-pages.mjs --check  exit 1 if any file is out of date (used in CI)
//
// Prices and package contents must match workers/contact-form/src/studio-shop.js (PLANS). Edit the texts here,
// never in the generated HTML.

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { SECTOR_IDEAS } from "../website-studio-branchen.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const SITE = "https://www.narli-digital.de";
const check = process.argv.includes("--check");
const HUB = { slug: "website-branchen", name: "Websites nach Branche" };

const escapeHtml = (value) =>
  String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

// The Content-Security-Policy fallback of the other German pages, so all pages allow the same sources.
const cspMeta = readFileSync(join(root, "website-erstellen-lassen.html"), "utf8")
  .split(/\r?\n/)
  .find((line) => line.includes('http-equiv="Content-Security-Policy"'))
  .trim();

// ---------- the sectors ----------

const sectors = [
  {
    key: "friseur",
    slug: "website-fuer-friseure",
    name: "Friseure",
    title: "Website für Friseure: Entwurf kostenlos, online ab 39,90 €",
    description: "Website für Ihren Friseursalon mit Leistungen und Preisen, Öffnungszeiten, Termin-Link und Anfahrt. Entwurf kostenlos im Website-Studio erstellen, online ab 39,90 €.",
    h1: "Die Website für Ihren Friseursalon. Der erste Entwurf in wenigen Minuten.",
    lead: "Wer einen neuen Friseur sucht, schaut zuerst online: Was kostet ein Schnitt, wann ist geöffnet, wie bekomme ich einen Termin? Beschreiben Sie Ihren Salon im Website-Studio in ein paar Sätzen, und die KI entwirft daraus Ihre Seite.",
    card: ["Leistungen und Preise", "Öffnungszeiten", "Termin per Telefon oder Online-Link", "Anfahrt und Parken", "Ihr Team und Ihr Salon"],
    needs: [
      ["Leistungen und Preise", "Schnitt, Farbe, Strähnen, Styling: Eine klare Preisliste beantwortet die häufigste Frage, bevor das Telefon klingelt."],
      ["Termin buchen", "Ein deutlicher Button zu Ihrer Telefonnummer oder zu Ihrem bestehenden Online-Terminkalender."],
      ["Öffnungszeiten", "Gut sichtbar und aktuell, mit Ruhetagen und Hinweisen zu Feiertagen."],
      ["Anfahrt", "Adresse, Parkmöglichkeiten und Haltestellen in der Nähe."],
      ["Ihr Team", "Wer schneidet hier? Fotos und ein Satz zu jeder Person schaffen Vertrauen."],
      ["Für das Smartphone gemacht", "Die meisten suchen unterwegs. Ihre Seite passt sich Smartphone, Tablet und PC an."],
    ],
    faq: [
      ["Kann ich meine Online-Terminbuchung einbinden?", "Ja, als Link oder Button zu Ihrem bestehenden Buchungssystem. Die Website selbst ist eine statische Seite; die Buchung läuft weiter über Ihren Anbieter."],
      ["Kann ich Fotos von Frisuren zeigen?", "Ja. Ihre eigenen Bilder ergänzen wir vor der Veröffentlichung. Zeigen Sie Kundinnen und Kunden nur mit deren Einverständnis."],
    ],
  },
  {
    key: "handwerk",
    slug: "website-fuer-handwerker",
    name: "Handwerker",
    title: "Website für Handwerker: Entwurf kostenlos, online ab 39,90 €",
    description: "Website für Ihren Handwerksbetrieb mit Leistungen, Einsatzgebiet, Referenzen und Kontakt. Entwurf kostenlos im Website-Studio erstellen, online ab 39,90 €.",
    h1: "Die Website für Ihren Handwerksbetrieb. Ohne Baukasten und ohne Wochenendarbeit.",
    lead: "Ob Elektro, Sanitär, Malerei oder Tischlerei: Kunden wollen schnell sehen, was Sie machen, wo Sie arbeiten und wie sie Sie erreichen. Beschreiben Sie Ihren Betrieb im Website-Studio, und die KI entwirft daraus Ihre Seite.",
    card: ["Leistungen", "Einsatzgebiet", "Fotos von Referenzen", "Telefon und E-Mail", "Meisterbetrieb und Qualifikationen"],
    needs: [
      ["Leistungen", "Was Sie übernehmen, kurz und verständlich, zum Beispiel Installation, Wartung und Reparatur."],
      ["Einsatzgebiet", "In welchen Orten und Landkreisen Sie arbeiten. Das hilft Kunden, die Sie über Google finden."],
      ["Referenzen", "Fotos abgeschlossener Arbeiten zeigen mehr als jede Beschreibung."],
      ["Erreichbarkeit", "Telefonnummer zum Antippen, E-Mail-Adresse und Ihre Bürozeiten."],
      ["Qualifikationen", "Meisterbetrieb, Innung, Zertifizierungen: was auf Sie zutrifft, auf einen Blick."],
      ["Für das Smartphone gemacht", "Wer einen Handwerker sucht, sucht oft unterwegs. Ihre Seite passt sich jedem Gerät an."],
    ],
    faq: [
      ["Ich habe kaum Zeit. Geht das trotzdem?", "Ja. Die Beschreibung dauert ein paar Minuten. Mit dem Paket „Wir gestalten für Sie“ übernehmen wir die Gestaltung auf Basis Ihres Entwurfs."],
      ["Kann ich ein Anfrageformular oder einen Angebotsrechner haben?", "Die einseitige Website zeigt Telefon und E-Mail zum Antippen. Formulare mit Datenbank, Rechner oder Online-Buchung gehören zu unserem Website-Service."],
    ],
  },
  {
    key: "physio",
    slug: "website-fuer-physiotherapeuten",
    name: "Physiotherapeuten",
    title: "Website für Physiotherapie-Praxen: Entwurf kostenlos, online ab 39,90 €",
    description: "Website für Ihre Physiotherapie-Praxis mit Leistungen, Kassen und Privat, Öffnungszeiten und Anfahrt. Entwurf kostenlos im Website-Studio erstellen, online ab 39,90 €.",
    h1: "Die Website für Ihre Physiotherapie-Praxis. Sachlich, freundlich und schnell online.",
    lead: "Patientinnen und Patienten suchen eine Praxis in der Nähe, die ihr Rezept annimmt und Termine frei hat. Beschreiben Sie Ihre Praxis im Website-Studio in ein paar Sätzen, und die KI entwirft daraus Ihre Seite.",
    card: ["Leistungen verständlich erklärt", "Kassen, Privat und Selbstzahler", "Öffnungszeiten und Termine", "Barrierefreiheit und Anfahrt", "Ihr Team"],
    needs: [
      ["Leistungen", "Krankengymnastik, manuelle Therapie, Lymphdrainage: kurz beschrieben, ohne Fachchinesisch."],
      ["Kassen und Privat", "Ob Sie Rezepte aller Kassen annehmen und Privatpatienten oder Selbstzahler behandeln."],
      ["Termine", "Telefon zum Antippen und Ihre Sprechzeiten. Gibt es eine Online-Terminbuchung, wird sie verlinkt."],
      ["Barrierefreiheit und Anfahrt", "Aufzug, ebenerdiger Zugang, Parkplätze und Haltestellen: wichtig für viele Patienten."],
      ["Team und Schwerpunkte", "Fortbildungen und Schwerpunkte zeigen, wofür Ihre Praxis steht."],
      ["Hausbesuche", "Wenn Sie Hausbesuche anbieten, steht es deutlich auf der Seite, mit Ihrem Einzugsgebiet."],
    ],
    faq: [
      ["Was gilt für Werbung einer Praxis?", "Für Gesundheitsleistungen gilt das Heilmittelwerbegesetz (HWG). Ihre Seite beschreibt die Leistungen deshalb sachlich und ohne Heilversprechen. Die Texte prüfen Sie vor der Veröffentlichung."],
      ["Kann ich eine Stellenanzeige ergänzen?", "Ja. Im Studio genügt ein Satz wie „Füge eine Stellenanzeige für Physiotherapeut (m/w/d) hinzu“, und die KI ergänzt den Abschnitt."],
    ],
  },
  {
    key: "gastro",
    slug: "website-fuer-restaurants-und-cafes",
    name: "Restaurants und Cafés",
    title: "Website für Restaurants und Cafés: Entwurf kostenlos, online ab 39,90 €",
    description: "Website für Ihr Café oder Restaurant mit Speisekarte, Öffnungszeiten, Reservierung und Anfahrt. Entwurf kostenlos im Website-Studio erstellen, online ab 39,90 €.",
    h1: "Die Website für Ihr Café oder Restaurant. Speisekarte, Öffnungszeiten, Reservierung.",
    lead: "Gäste entscheiden schnell: Was gibt es, wann ist geöffnet, kann ich reservieren? Beschreiben Sie Ihr Lokal im Website-Studio in ein paar Sätzen, und die KI entwirft daraus Ihre Seite.",
    card: ["Speisekarte mit Preisen", "Öffnungszeiten und Ruhetage", "Reservierung per Telefon oder Link", "Mittagstisch und Aktionen", "Fotos von Gerichten und Ambiente"],
    needs: [
      ["Speisekarte", "Gerichte und Getränke mit Preisen, auf dem Smartphone gut lesbar statt als PDF zum Herunterladen."],
      ["Öffnungszeiten", "Mit Ruhetagen und Küchenzeiten, damit niemand vor verschlossener Tür steht."],
      ["Reservierung", "Telefon zum Antippen oder ein Link zu Ihrem Reservierungsdienst."],
      ["Mittagstisch und Aktionen", "Wochenkarte, Frühstück oder Veranstaltungen, die Gäste kennen sollten."],
      ["Fotos", "Gerichte und Ambiente machen Appetit. Ihre eigenen Bilder ergänzen wir vor der Veröffentlichung."],
      ["Anfahrt", "Adresse, Parkmöglichkeiten, Haltestellen und ob es eine Terrasse gibt."],
    ],
    faq: [
      ["Kann ich Allergene und Zusatzstoffe angeben?", "Ja. Kennzeichnungen lassen sich in der Speisekarte ergänzen, zum Beispiel mit Kürzeln und einer Legende darunter."],
      ["Kann ich Online-Reservierungen annehmen?", "Als Link zu Ihrem bestehenden Reservierungsdienst, ja. Ein eigenes Reservierungs- oder Bestellsystem gehört zu unserem Website-Service."],
    ],
  },
  {
    key: "kosmetik",
    slug: "website-fuer-kosmetikstudios",
    name: "Kosmetikstudios",
    title: "Website für Kosmetikstudios: Entwurf kostenlos, online ab 39,90 €",
    description: "Website für Ihr Kosmetik-, Nagel- oder Wimpernstudio mit Behandlungen und Preisen, Terminvereinbarung und Anfahrt. Entwurf kostenlos im Website-Studio, online ab 39,90 €.",
    h1: "Die Website für Ihr Kosmetikstudio. Elegant, mit Preisliste und Terminvereinbarung.",
    lead: "Ob Kosmetik, Nägel oder Wimpern: Neue Kundinnen und Kunden wollen sehen, was Sie anbieten, was es kostet und wie sie einen Termin bekommen. Beschreiben Sie Ihr Studio im Website-Studio, und die KI entwirft daraus Ihre Seite.",
    card: ["Behandlungen und Preise", "Termin per Telefon, WhatsApp oder Link", "Öffnungszeiten", "Fotos von Ihrem Studio", "Gutscheine"],
    needs: [
      ["Behandlungen und Preise", "Jede Behandlung mit Dauer und Preis: Das beantwortet die meisten Fragen vorab."],
      ["Termin vereinbaren", "Telefon, WhatsApp oder Ihr Buchungslink, als gut sichtbarer Button."],
      ["Ihr Studio", "Fotos von Räumen und Ausstattung zeigen die Atmosphäre, bevor jemand vorbeikommt."],
      ["Gutscheine", "Ein Hinweis, dass es Gutscheine gibt und wie man sie bekommt."],
      ["Öffnungszeiten und Anfahrt", "Gut sichtbar, mit Adresse, Parkmöglichkeiten und Haltestellen."],
      ["Für das Smartphone gemacht", "Die meisten schauen auf dem Handy nach. Ihre Seite passt sich jedem Gerät an."],
    ],
    faq: [
      ["Kann ich WhatsApp als Kontakt angeben?", "Ja, als Button, der den Chat mit Ihrer Nummer öffnet. Die Seite lädt dabei nichts von WhatsApp; erst der Klick öffnet die App."],
      ["Kann ich Gutscheine online verkaufen?", "Ein Verkauf mit Online-Zahlung gehört zu unserem Website-Service. Auf der einseitigen Website zeigen Sie, dass es Gutscheine gibt und wie man sie bekommt."],
    ],
  },
  {
    key: "yoga",
    slug: "website-fuer-yoga-und-fitnessstudios",
    name: "Yoga- und Fitnessstudios",
    title: "Website für Yoga- und Fitnessstudios: Entwurf kostenlos, ab 39,90 €",
    description: "Website für Ihr Yoga-, Pilates- oder Fitnessstudio mit Kursplan, Preisen, Probestunde und Anfahrt. Entwurf kostenlos im Website-Studio erstellen, online ab 39,90 €.",
    h1: "Die Website für Ihr Yoga- oder Fitnessstudio. Kursplan, Preise, Probestunde.",
    lead: "Wer ein Studio sucht, will wissen: Welche Kurse gibt es, wann finden sie statt, was kostet es, und kann ich erst einmal ausprobieren? Beschreiben Sie Ihr Studio im Website-Studio, und die KI entwirft daraus Ihre Seite.",
    card: ["Kursplan nach Wochentagen", "Preise, Karten und Mitgliedschaft", "Probestunde", "Ihre Lehrerinnen und Trainer", "Studio und Anfahrt"],
    needs: [
      ["Kursplan", "Übersichtlich nach Wochentagen, mit Uhrzeit, Kursart und Niveau."],
      ["Preise", "Einzelstunde, Zehnerkarte oder Mitgliedschaft: klar und ohne Kleingedrucktes."],
      ["Probestunde", "Der wichtigste Schritt für Neue. Ein deutlicher Button macht ihn leicht."],
      ["Lehrerinnen und Trainer", "Wer unterrichtet hier? Ein Foto und ein paar Sätze zu Stil und Ausbildung."],
      ["Ihr Studio", "Räume, Ausstattung und was man mitbringen sollte."],
      ["Anfahrt", "Adresse, Parkmöglichkeiten und Haltestellen in der Nähe."],
    ],
    faq: [
      ["Kann ich eine Kursbuchung einbinden?", "Ja, als Link oder Button zu Ihrem bestehenden Buchungssystem. Die Website selbst ist eine statische Seite; gebucht wird weiter über Ihren Anbieter."],
      ["Ändert sich mein Kursplan oft. Ist das ein Problem?", "Halten Sie den Plan auf der Seite allgemein, etwa „Mo, Mi, Fr 18.00 Uhr“, und verlinken Sie für aktuelle Termine Ihr Buchungssystem."],
    ],
  },
];

for (const sector of sectors) {
  if (!SECTOR_IDEAS[sector.key]) throw new Error(`website-studio-branchen.mjs has no sample for "${sector.key}"`);
}

const commonFaq = [
  ["Kostet das Ausprobieren etwas?", "Nein. Drei KI-Schritte sind kostenlos und ohne Anmeldung: der erste Entwurf und zwei Änderungen. Bezahlt wird erst, wenn Sie Ihre Website veröffentlichen lassen möchten."],
  ["Muss ich die Texte selbst schreiben?", "Nein. Ein paar Sätze zu Ihrem Unternehmen genügen; die KI formuliert daraus die Texte. Was nicht passt, ändern Sie im Gespräch, zum Beispiel „Mach die Überschrift kürzer“."],
  ["Was ist mit Domain, Impressum und Datenschutz?", "Die Domain ist nicht im Paket enthalten: Sie nutzen eine vorhandene oder registrieren eine neue. Vor der Veröffentlichung prüfen und ergänzen wir die Seite mit Ihnen, mit Ihren Bildern, Kontaktdaten, Impressum und Datenschutzerklärung. Die rechtlichen Texte stellen Sie oder ein Rechtstext-Anbieter Ihrer Wahl."],
];

const plans = [
  { name: "Selbst gestalten", price: "39,90 €", cents: "39.90", text: "Sie gestalten Ihre Website im Studio fertig, wir veröffentlichen sie.", items: ["Statische einseitige Website", "Website-Studio freigeschaltet", "Veröffentlichung durch NARLI DIGITAL", "1 Jahr Hosting inklusive"] },
  { name: "Wir gestalten für Sie", price: "89,90 €", cents: "89.90", text: "Sie schicken uns Ihren Entwurf, wir gestalten die Website fertig.", items: ["Statische einseitige Website", "Gestaltung durch NARLI DIGITAL auf Basis Ihres Entwurfs", "Veröffentlichung durch NARLI DIGITAL", "1 Jahr Hosting inklusive"] },
];

// ---------- page parts ----------

function head({ title, description, path, jsonLd }) {
  const url = `${SITE}/${path}`;
  return `<!doctype html>
<html lang="de">
<head>
  <meta charset="utf-8">
  <!-- Generated by tools/build-branchen-pages.mjs: edit the texts there, not here. -->
  ${cspMeta}
  <meta name="referrer" content="strict-origin-when-cross-origin">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="index,follow">
  <title>${escapeHtml(title)} | NARLI DIGITAL</title>
  <meta name="description" content="${escapeHtml(description)}">
  <link rel="canonical" href="${url}">
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="NARLI DIGITAL">
  <meta property="og:locale" content="de_DE">
  <meta property="og:url" content="${url}">
  <meta property="og:title" content="${escapeHtml(title)}">
  <meta property="og:description" content="${escapeHtml(description)}">
  <meta property="og:image" content="${SITE}/assets/og/website-service-de.png">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta name="twitter:card" content="summary_large_image">
  <script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, "\\u003c")}</script>
  <meta name="theme-color" content="#ffffff">
  <link rel="icon" href="favicon.svg" type="image/svg+xml">
  <link rel="stylesheet" href="styles.css">
  <link rel="stylesheet" href="enhancements.css?v=20260724-landing-1">
  <link rel="stylesheet" href="redesign.css">
  <link rel="stylesheet" href="landing-pages.css?v=20260724-1">
  <link rel="stylesheet" href="webservice.css?v=20261113-2">
  <link rel="stylesheet" href="cookie-consent.css?v=20261115-1">
  <link rel="stylesheet" href="light-theme.css?v=20261126-1">
  <link rel="stylesheet" href="support-chat.css?v=20261130-1">
  <link rel="stylesheet" href="branchen.css?v=1">
  <script src="branchen.js?v=1" defer></script>
  <script src="cookie-consent.js?v=20261115-2" defer></script>
  <script src="support-chat.js?v=20261130-1" defer></script>
</head>`;
}

const header = `<body class="service-page sector-page">
  <a class="skip-link" href="#main">Zum Inhalt springen</a>

  <header class="site-header" id="top">
    <div class="container header-inner">
      <a class="brand" href="/" aria-label="NARLI DIGITAL Startseite">
        <span class="brand-mark" aria-hidden="true"><img src="assets/brand-mark.svg" width="560" height="390" alt=""></span>
        <span class="brand-text"><strong>NARLI</strong><span>DIGITAL</span></span>
      </a>

      <button class="menu-toggle" type="button" aria-expanded="false" aria-controls="primary-nav">
        <span class="sr-only">Menü öffnen</span><span></span><span></span><span></span>
      </button>

      <nav class="primary-nav" id="primary-nav" aria-label="Hauptnavigation">
        <a href="/">Startseite</a>
        <a href="/website-studio">Website-Studio</a>
        <a href="/${HUB.slug}">Branchen</a>
        <a href="/website-erstellen-lassen">Website-Service</a>
        <a href="/ki-produkte-entwickeln-lassen">KI-Produkte</a>
      </nav>
    </div>
  </header>
`;

const footer = `  <footer class="site-footer">
    <div class="container footer-grid">
      <div>
        <a class="brand footer-brand" href="/"><span class="brand-mark" aria-hidden="true"><img src="assets/brand-mark.svg" width="560" height="390" loading="lazy" alt=""></span><span class="brand-text"><strong>NARLI</strong><span>DIGITAL</span></span></a>
        <p>Websites, KI-Produkte und digitale Lösungen</p>
      </div>
      <div class="footer-links">
        <a href="/website-studio">Website-Studio</a>
        <a href="/${HUB.slug}">${HUB.name}</a>
        <a href="/website-erstellen-lassen">Website-Service</a>
        <a href="/impressum">Impressum</a>
        <a href="/datenschutz">Datenschutz</a>
        <a href="/agb">AGB</a>
      </div>
      <div class="footer-meta">
        <span>Berlin / Brandenburg · Europe</span>
        <span><a href="mailto:info@narli-digital.de">info@narli-digital.de</a></span>
        <span>© <span id="year">2026</span> NARLI DIGITAL</span>
        <span><button type="button" class="cookie-settings-link" data-cookie-settings>Cookie-Einstellungen</button></span>
      </div>
    </div>
  </footer>
</body>
</html>
`;

const studioLink = (key) => `/website-studio?branche=${key}`;
const list = (items) => items.map((item) => `<li>${escapeHtml(item)}</li>`).join("");

const breadcrumbs = (items) => ({
  "@type": "BreadcrumbList",
  itemListElement: items.map(([name, path], index) => ({ "@type": "ListItem", position: index + 1, name, item: `${SITE}/${path}` })),
});

function sectorPage(sector) {
  const idea = SECTOR_IDEAS[sector.key];
  const faq = [...sector.faq, ...commonFaq];
  const others = sectors.filter((other) => other !== sector);
  const jsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      breadcrumbs([["Startseite", ""], [HUB.name, HUB.slug], [`Website für ${sector.name}`, sector.slug]]),
      {
        "@type": "Service",
        name: `Website für ${sector.name}`,
        serviceType: "Website-Erstellung",
        description: sector.description,
        provider: { "@id": `${SITE}/#organization` },
        areaServed: "DE",
        url: `${SITE}/${sector.slug}`,
        offers: plans.map((plan) => ({ "@type": "Offer", name: plan.name, price: plan.cents, priceCurrency: "EUR" })),
      },
      {
        "@type": "FAQPage",
        mainEntity: faq.map(([q, a]) => ({ "@type": "Question", name: q, acceptedAnswer: { "@type": "Answer", text: a } })),
      },
    ],
  };
  return `${head({ title: sector.title, description: sector.description, path: sector.slug, jsonLd })}
${header}
  <main id="main">
    <section class="service-hero">
      <div class="container service-hero-grid">
        <div class="service-hero-copy">
          <nav class="sector-crumbs" aria-label="Brotkrumen"><a href="/">Startseite</a> › <a href="/${HUB.slug}">${HUB.name}</a> › <span>${escapeHtml(sector.name)}</span></nav>
          <span class="section-kicker">Website für ${escapeHtml(sector.name)}</span>
          <h1>${escapeHtml(sector.h1)}</h1>
          <p>${escapeHtml(sector.lead)}</p>
          <div class="hero-actions">
            <a class="button button-primary" href="${studioLink(sector.key)}">Kostenlos ausprobieren</a>
            <a class="button button-secondary" href="#ablauf">So funktioniert es</a>
          </div>
          <p class="sector-hero-note">3 KI-Schritte kostenlos, ohne Anmeldung. Online ab 39,90 €.</p>
        </div>

        <aside class="service-hero-card" aria-label="Typisch auf Ihrer Website">
          <span>Typisch auf Ihrer Website</span>
          <ul>${list(sector.card)}</ul>
        </aside>
      </div>
    </section>

    <section class="section section-light" id="inhalte">
      <div class="container">
        <div class="section-heading compact">
          <span class="section-kicker">Was Kunden suchen</span>
          <h2>Das gehört auf Ihre Website.</h2>
          <p>Diese Punkte entscheiden, ob jemand anruft, bucht oder weitersucht.</p>
        </div>
        <div class="deliverable-grid">
          ${sector.needs.map(([title, text], index) => `<article class="deliverable-card"><span class="deliverable-number">${String(index + 1).padStart(2, "0")}</span><h3>${escapeHtml(title)}</h3><p>${escapeHtml(text)}</p></article>`).join("\n          ")}
        </div>
      </div>
    </section>

    <section class="section section-dark" id="beispiel">
      <div class="container sector-sample-shell">
        <div class="section-heading compact">
          <span class="section-kicker">So fangen Sie an</span>
          <h2>Ein paar Sätze genügen für den ersten Entwurf.</h2>
          <p>So könnte Ihre Beschreibung aussehen. Im Studio steht dieses Beispiel schon im Eingabefeld: Sie ersetzen Name, Ort und Angebot durch Ihre eigenen Angaben.</p>
        </div>
        <figure class="sector-sample">
          <blockquote>${escapeHtml(idea.text)}</blockquote>
          <figcaption>Beispiel, Unternehmen erfunden</figcaption>
        </figure>
        <p><a class="button button-primary" href="${studioLink(sector.key)}">Mit diesem Beispiel starten</a></p>
      </div>
    </section>

    <section class="section section-light" id="ablauf">
      <div class="container">
        <div class="section-heading compact">
          <span class="section-kicker">Ablauf</span>
          <h2>In drei Schritten zu Ihrer Website.</h2>
        </div>
        <ol class="process-list webservice-process">
          <li><span>Schritt 1</span><h3>Beschreiben</h3><p>Name, Ort, Angebot und gewünschter Stil. Die KI entwirft daraus eine komplette Seite, die Sie sofort in der Vorschau sehen.</p></li>
          <li><span>Schritt 2</span><h3>Verfeinern</h3><p>Ändern Sie im Gespräch, was nicht passt, oder klicken Sie einen Bereich der Seite an. Drei KI-Schritte sind kostenlos.</p></li>
          <li><span>Schritt 3</span><h3>Veröffentlichen</h3><p>Wählen Sie ein Paket. Vor der Veröffentlichung ergänzen wir mit Ihnen Bilder, Kontaktdaten, Impressum und Datenschutz.</p></li>
        </ol>
      </div>
    </section>

    <section class="section section-dark" id="preise">
      <div class="container">
        <div class="section-heading compact">
          <span class="section-kicker">Preise</span>
          <h2>Einmal zahlen, ein Jahr Hosting inklusive.</h2>
          <p>Ausprobieren ist kostenlos. Bezahlt wird erst, wenn Ihre Website online gehen soll. Die Domain ist nicht enthalten.</p>
        </div>
        <div class="integration-grid sector-plans">
          ${plans.map((plan) => `<article class="integration-card"><span class="model-tag">${plan.price} einmalig</span><h3>${plan.name}</h3><p>${plan.text}</p><ul class="check-list">${list(plan.items)}</ul></article>`).join("\n          ")}
          <article class="integration-card"><span class="model-tag">Angebot nach Gespräch</span><h3>Mehr als eine Seite?</h3><p>Mehrere Seiten, Online-Buchung, Shop oder eigene E-Mail-Adressen: Das übernimmt unser Website-Service.</p><p><a href="/website-erstellen-lassen">Zum Website-Service</a></p></article>
        </div>
      </div>
    </section>

    <section class="section section-light" id="faq">
      <div class="container webservice-faq">
        <div class="section-heading compact">
          <span class="section-kicker">Häufige Fragen</span>
          <h2>Gut zu wissen.</h2>
        </div>
        ${faq.map(([q, a]) => `<details><summary>${escapeHtml(q)}</summary><p>${escapeHtml(a)}</p></details>`).join("\n        ")}
      </div>
    </section>

    <section class="service-cta-section">
      <div class="container service-cta-shell">
        <div>
          <h2>Probieren Sie es aus. Der erste Entwurf ist kostenlos.</h2>
          <p>Ohne Anmeldung und ohne Zahlungsdaten. Sie sehen Ihre Seite in wenigen Minuten.</p>
        </div>
        <a class="button button-primary" href="${studioLink(sector.key)}">Website-Studio öffnen</a>
      </div>
    </section>

    <section class="section section-light sector-others">
      <div class="container">
        <h2>Websites für andere Branchen</h2>
        <ul class="sector-links">${others.map((other) => `<li><a href="/${other.slug}">Website für ${escapeHtml(other.name)}</a></li>`).join("")}</ul>
      </div>
    </section>
  </main>

${footer}`;
}

function hubPage() {
  const title = "Websites nach Branche: Entwurf kostenlos im Website-Studio";
  const description = "Websites für Friseure, Handwerker, Physiotherapie-Praxen, Cafés und Restaurants, Kosmetik-, Yoga- und Fitnessstudios. Entwurf kostenlos im Website-Studio, online ab 39,90 €.";
  const jsonLd = {
    "@context": "https://schema.org",
    "@graph": [
      breadcrumbs([["Startseite", ""], [HUB.name, HUB.slug]]),
      {
        "@type": "ItemList",
        itemListElement: sectors.map((sector, index) => ({ "@type": "ListItem", position: index + 1, name: `Website für ${sector.name}`, url: `${SITE}/${sector.slug}` })),
      },
    ],
  };
  return `${head({ title, description, path: HUB.slug, jsonLd })}
${header}
  <main id="main">
    <section class="service-hero">
      <div class="container">
        <div class="service-hero-copy">
          <span class="section-kicker">${HUB.name}</span>
          <h1>Die passende Website für Ihre Branche.</h1>
          <p>Jede Branche braucht etwas anderes: Der Friseursalon seine Preisliste, das Café seine Speisekarte, die Praxis ihre Sprechzeiten. Wählen Sie Ihre Branche. Im Website-Studio steht dann schon ein passendes Beispiel bereit, und der erste Entwurf ist kostenlos.</p>
          <div class="hero-actions">
            <a class="button button-primary" href="/website-studio">Website-Studio öffnen</a>
          </div>
        </div>
      </div>
    </section>

    <section class="section section-light">
      <div class="container">
        <div class="integration-grid sector-hub">
          ${sectors.map((sector) => `<article class="integration-card"><span class="model-tag">ab 39,90 €</span><h2 class="sector-hub-title"><a href="/${sector.slug}">Website für ${escapeHtml(sector.name)}</a></h2><p>${escapeHtml(sector.card.join(" · "))}</p></article>`).join("\n          ")}
        </div>
        <p class="sector-hub-note">Ihre Branche ist nicht dabei? Das Studio funktioniert für jedes kleine Unternehmen: Beschreiben Sie einfach, was Sie anbieten. <a href="/website-studio">Zum Website-Studio</a></p>
      </div>
    </section>
  </main>

${footer}`;
}

// ---------- write or check ----------

const outputs = [[`${HUB.slug}.html`, hubPage()], ...sectors.map((sector) => [`${sector.slug}.html`, sectorPage(sector)])];
let stale = 0;
for (const [file, html] of outputs) {
  const path = join(root, file);
  const current = existsSync(path) ? readFileSync(path, "utf8").replace(/\r\n/g, "\n") : null;
  if (current === html) continue;
  if (check) {
    console.error(`${file} is out of date: run node tools/build-branchen-pages.mjs`);
    stale += 1;
  } else {
    writeFileSync(path, html);
    console.log(`wrote ${file}`);
  }
}
if (check && stale) process.exit(1);
if (check) console.log(`${outputs.length} sector pages up to date`);
