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
// Every sector has title, description, h1, lead, card, needs and faq. Optional, for sectors with more to say:
// needsTitle, example (a real studio draft), trades, local, legal, checklist, costTitle (adds the cost table).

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
    title: "Website für Handwerker erstellen: Kosten, Inhalte, Ablauf",
    description: "Was auf die Homepage eines Handwerksbetriebs gehört, was sie kostet und wie Sie in wenigen Minuten zum ersten Entwurf kommen. Entwurf kostenlos, online ab 39,90 €.",
    h1: "Website für Handwerker: ohne Baukasten und ohne Wochenendarbeit.",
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
    needsTitle: "Das gehört auf die Homepage eines Handwerksbetriebs.",
    trades: {
      title: "Jedes Gewerk braucht andere Inhalte.",
      intro: "Ein Dachdecker wird anders gesucht als eine Tischlerei. Diese Angaben helfen Ihren Kunden am schnellsten weiter.",
      items: [
        ["Website für Elektriker", "Installation, Zählerschrank, Wallbox, Photovoltaik und E-Check. Sagen Sie dazu, ob Sie einen Notdienst anbieten und in welchen Zeiten."],
        ["Website für Sanitär, Heizung und Klima", "Wartung, Heizungstausch und Badsanierung getrennt zeigen. Notfallnummer ganz oben, dazu die Marken und Systeme, die Sie betreuen."],
        ["Website für Maler", "Innenanstrich, Fassade, Tapeten, Böden. Hier überzeugen Bilder: zwei oder drei Räume oder Fassaden vorher und nachher."],
        ["Website für Tischler und Schreiner", "Möbel nach Maß, Türen, Fenster, Treppen. Zeigen Sie einzelne Stücke mit Holzart und einem Satz zur Aufgabe."],
        ["Website für Dachdecker", "Neueindeckung, Reparatur, Dämmung, Dachfenster. Wichtig sind das Einsatzgebiet und was nach einem Sturmschaden zu tun ist."],
        ["Website für Garten- und Landschaftsbau", "Pflaster, Terrassen, Bepflanzung und Pflege. Nennen Sie, was Sie dauerhaft betreuen und was Sie einmalig bauen."],
      ],
    },
    local: {
      title: "Damit Kunden aus Ihrer Region Sie finden.",
      intro: "Die meisten suchen Beruf und Ort zusammen, zum Beispiel „Elektriker Cottbus“. Eine Website ist dafür die Grundlage, aber keine Garantie für einen Platz ganz oben.",
      items: [
        ["Gewerk und Ort in die Überschrift", "„Elektroinstallation in Cottbus und Umgebung“ sagt mehr als „Herzlich willkommen“."],
        ["Orte beim Namen nennen", "Listen Sie die Orte auf, in die Sie wirklich fahren. Wer dort wohnt, erkennt sofort, dass Sie zuständig sind."],
        ["Google-Unternehmensprofil verbinden", "Tragen Sie dort Ihre Website ein und achten Sie darauf, dass Name, Adresse und Telefonnummer überall gleich sind."],
        ["Zufriedene Kunden um eine Bewertung bitten", "Am besten direkt nach der Abnahme und immer nur echte Kunden."],
      ],
    },
    legal: {
      title: "Worauf Handwerksbetriebe rechtlich achten.",
      items: [
        ["Impressum", "Neben Name, Anschrift und Kontakt kommen je nach Beruf weitere Angaben dazu, etwa die gesetzliche Berufsbezeichnung (§ 5 DDG). Bei zulassungspflichtigen Handwerken wird empfohlen, auch die zuständige Handwerkskammer zu nennen."],
        ["Fotos von Aufträgen", "Fragen Sie Ihre Kunden, bevor Sie Bilder aus Wohnungen oder von Häusern zeigen. Für Fotos von Mitarbeitenden brauchen Sie in der Regel deren Einwilligung."],
        ["Titel und Siegel", "Meisterbetrieb, Innung oder Herstellerzertifikat nur nennen, wenn es aktuell auf Ihren Betrieb zutrifft."],
      ],
    },
    costTitle: "Was kostet eine Website für Handwerker?",
    checklist: ["Leistungen in Stichworten", "Orte, in denen Sie arbeiten", "Telefonnummer, E-Mail und Bürozeiten", "Drei bis sechs eigene Fotos von Aufträgen", "Logo, falls vorhanden", "Angaben für das Impressum"],
    faq: [
      ["Ich habe kaum Zeit. Geht das trotzdem?", "Ja. Die Beschreibung dauert ein paar Minuten. Mit dem Paket „Wir gestalten für Sie“ übernehmen wir die Gestaltung auf Basis Ihres Entwurfs."],
      ["Kann ich ein Anfrageformular oder einen Angebotsrechner haben?", "Ein einfaches Kontaktformular ist in beiden Paketen enthalten; die Nachrichten kommen per E-Mail bei Ihnen an. Ein Angebotsrechner, Formulare mit Datenbank oder eine Online-Buchung gehören zu unserem Website-Service."],
      ["Reicht nicht mein Google-Eintrag?", "Der Eintrag ist wichtig, zeigt aber nur wenig: Name, Telefon, Bewertungen, ein paar Bilder. Auf Ihrer Website erklären Sie Ihre Leistungen, zeigen Referenzen und bestimmen selbst, was dort steht. Am besten verbinden Sie beides."],
      ["Ich habe schon eine Website. Lohnt sich eine neue?", "Prüfen Sie sie auf dem Smartphone: Sind Leistungen, Orte und Telefonnummer sofort zu sehen und noch aktuell? Falls nicht, können Sie im Website-Studio die Adresse Ihrer Seite angeben und mit deren Inhalten einen neuen Entwurf beginnen."],
    ],
  },
  {
    key: "physio",
    slug: "website-fuer-physiotherapeuten",
    name: "Physiotherapeuten",
    title: "Website für Physiotherapie-Praxis: Kosten, Inhalte, Beispiel",
    description: "Was auf die Website einer Physiotherapie-Praxis gehört, was sie kostet und worauf Sie rechtlich achten. Mit Beispiel. Entwurf kostenlos, online ab 39,90 €.",
    h1: "Website für Ihre Physiotherapie-Praxis: sachlich, freundlich, schnell online.",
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
    needsTitle: "Das gehört auf die Website einer Physiotherapie-Praxis.",
    example: {
      image: "assets/branchen/beispiel-physiotherapie.webp",
      width: 980,
      height: 580,
      alt: "Startseite einer Physiotherapie-Praxis: Überschrift „In Bewegung kommen – ruhig und gut begleitet“, Knöpfe „Termin anfragen“ und „Leistungen ansehen“, daneben ein heller Übungsraum",
      caption: "Erster Entwurf aus dem Website-Studio. Die Praxis ist erfunden, das Bild ein Platzhalter für Ihre eigenen Fotos.",
    },
    local: {
      title: "Damit Patienten aus Ihrer Nähe Sie finden.",
      intro: "Gesucht wird meist nach Physiotherapie und Ort oder Stadtteil. Eine Website ist dafür die Grundlage, aber keine Garantie für einen Platz ganz oben.",
      items: [
        ["Ort und Stadtteil in die Überschrift", "„Physiotherapie in Berlin-Mitte“ sagt mehr als „Herzlich willkommen in unserer Praxis“."],
        ["Behandlungen beim Namen nennen", "Viele suchen nach dem, was auf dem Rezept steht: Krankengymnastik, manuelle Therapie, manuelle Lymphdrainage. Schreiben Sie die Begriffe aus."],
        ["Google-Unternehmensprofil verbinden", "Tragen Sie dort Ihre Website ein und halten Sie Name, Adresse, Telefonnummer und Sprechzeiten überall gleich."],
        ["Freie Termine und Wartezeit ansprechen", "Ein ehrlicher Satz dazu, wie schnell Neupatienten einen Termin bekommen, spart Ihnen viele Anrufe."],
      ],
    },
    legal: {
      title: "Worauf Praxen rechtlich achten.",
      items: [
        ["Keine Heilversprechen", "Das Heilmittelwerbegesetz verbietet irreführende Werbung, etwa den Eindruck, ein Behandlungserfolg sei sicher. Beschreiben Sie, was Sie tun, nicht was garantiert dabei herauskommt."],
        ["Impressum", "Physiotherapeut ist eine geschützte Berufsbezeichnung. Bei solchen Berufen gehören weitere Angaben ins Impressum, etwa die gesetzliche Berufsbezeichnung und der Staat, der sie verliehen hat (§ 5 DDG)."],
        ["Gesundheitsdaten", "Diagnosen, Befunde und Rezepte sind besonders geschützte Daten. Bitten Sie auf der Seite und im Kontaktformular nur um einen Terminwunsch, nicht um medizinische Angaben."],
        ["Fotos", "Zeigen Sie Patientinnen, Patienten und Ihr Team nur mit deren Einwilligung. Räume und Geräte sind eine gute Alternative."],
      ],
    },
    costTitle: "Was kostet eine Website für eine Physiotherapie-Praxis?",
    checklist: ["Leistungen und Schwerpunkte", "Kassen, Privat, Selbstzahler", "Sprechzeiten und Telefonnummer", "Hinweise zu Aufzug, Eingang und Parkplätzen", "Eigene Fotos von Praxis und Team", "Angaben für das Impressum"],
    faq: [
      ["Was gilt für Werbung einer Praxis?", "Für Gesundheitsleistungen gilt das Heilmittelwerbegesetz (HWG). Ihre Seite beschreibt die Leistungen deshalb sachlich und ohne Heilversprechen. Die Texte prüfen Sie vor der Veröffentlichung."],
      ["Kann ich eine Stellenanzeige ergänzen?", "Ja. Im Studio genügt ein Satz wie „Füge eine Stellenanzeige für Physiotherapeut (m/w/d) hinzu“, und die KI ergänzt den Abschnitt."],
      ["Können Patienten online einen Termin buchen?", "Wenn Sie schon ein Buchungssystem nutzen, verlinken wir es mit einem deutlichen Button. Ein eigenes Buchungssystem ist in den Paketen nicht enthalten; das übernimmt unser Website-Service."],
      ["Reicht eine einzelne Seite für eine Praxis?", "Für viele Praxen ja: Leistungen, Sprechzeiten, Team und Anfahrt passen gut auf eine Seite, und auf dem Smartphone scrollt man ohnehin lieber, als Menüs zu öffnen. Mehrere Seiten oder Sprachen übernimmt unser Website-Service."],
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
  { name: "Selbst gestalten", price: "39,90 €", cents: "39.90", text: "Sie gestalten Ihre Website im Studio fertig, wir veröffentlichen sie.", items: ["Statische einseitige Website mit einfachem Kontaktformular", "Website-Studio freigeschaltet", "Veröffentlichung durch NARLI DIGITAL", "1 Jahr Hosting inklusive"] },
  { name: "Wir gestalten für Sie", price: "89,90 €", cents: "89.90", text: "Sie schicken uns Ihren Entwurf, wir gestalten die Website fertig.", items: ["Statische einseitige Website mit einfachem Kontaktformular", "Gestaltung durch NARLI DIGITAL auf Basis Ihres Entwurfs", "Veröffentlichung durch NARLI DIGITAL", "1 Jahr Hosting inklusive"] },
];

// What the customer pays in total, for the sectors with a costTitle. Renewal price: AGB, "Hosting".
const costs = [
  ["Entwurf im Website-Studio", "0 €", "Drei KI-Schritte, ohne Anmeldung"],
  ["Paket „Selbst gestalten“", "39,90 € einmalig", "Mit Veröffentlichung und 12 Monaten Hosting"],
  ["Paket „Wir gestalten für Sie“", "89,90 € einmalig", "Mit Gestaltung, Veröffentlichung und 12 Monaten Hosting"],
  ["Hosting ab dem zweiten Jahr", "49,90 € für 12 Monate", "Nur wenn Sie verlängern, nicht automatisch"],
  ["Domain", "nicht enthalten", "Sie nutzen eine vorhandene; eine neue richten wir auf Anfrage gegen Aufpreis ein"],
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
  <link rel="stylesheet" href="styles.css?v=20261228-1">
  <link rel="stylesheet" href="enhancements.css?v=20260724-landing-1">
  <link rel="stylesheet" href="redesign.css">
  <link rel="stylesheet" href="landing-pages.css?v=20261228-1">
  <link rel="stylesheet" href="webservice.css?v=20261223-1">
  <link rel="stylesheet" href="cookie-consent.css?v=20261228-1">
  <link rel="stylesheet" href="light-theme.css?v=20261126-1">
  <link rel="stylesheet" href="support-chat.css?v=20261130-1">
  <link rel="stylesheet" href="branchen.css?v=2">
  <script src="branchen.js?v=2" defer></script>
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

// The optional sections. They return "" for sectors without the data.
const cards = (items) => items.map(([title, text]) => `<article class="sector-point"><h3>${escapeHtml(title)}</h3><p>${escapeHtml(text)}</p></article>`).join("\n          ");

const pointSection = (id, kicker, data, note = "") => (data ? `
    <section class="section section-light" id="${id}">
      <div class="container">
        <div class="section-heading compact">
          <span class="section-kicker">${kicker}</span>
          <h2>${escapeHtml(data.title)}</h2>${data.intro ? `
          <p>${escapeHtml(data.intro)}</p>` : ""}
        </div>
        <div class="sector-points">
          ${cards(data.items)}
        </div>${note ? `
        <p class="sector-hub-note">${note}</p>` : ""}
      </div>
    </section>
` : "");

const exampleFigure = (example) => (example ? `
        <figure class="sector-example">
          <img src="${example.image}" width="${example.width}" height="${example.height}" loading="lazy" alt="${escapeHtml(example.alt)}">
          <figcaption>${escapeHtml(example.caption)}</figcaption>
        </figure>` : "");

const checklist = (items) => (items ? `
        <div class="sector-checklist">
          <h3>Das sollten Sie bereithalten</h3>
          <ul class="check-list">${list(items)}</ul>
        </div>` : "");

const costTable = `
        <div class="sector-costs">
          <table>
            <caption>Alle Preise sind Endpreise inkl. 19 % USt.</caption>
            <thead><tr><th scope="col">Was</th><th scope="col">Preis</th><th scope="col">Gut zu wissen</th></tr></thead>
            <tbody>
              ${costs.map(([what, price, note]) => `<tr><th scope="row">${escapeHtml(what)}</th><td>${escapeHtml(price)}</td><td>${escapeHtml(note)}</td></tr>`).join("\n              ")}
            </tbody>
          </table>
        </div>`;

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
          <h2>${escapeHtml(sector.needsTitle ?? "Das gehört auf Ihre Website.")}</h2>
          <p>Diese Punkte entscheiden, ob jemand anruft, bucht oder weitersucht.</p>
        </div>
        <div class="deliverable-grid">
          ${sector.needs.map(([title, text], index) => `<article class="deliverable-card"><span class="deliverable-number">${String(index + 1).padStart(2, "0")}</span><h3>${escapeHtml(title)}</h3><p>${escapeHtml(text)}</p></article>`).join("\n          ")}
        </div>
      </div>
    </section>
${pointSection("gewerke", "Nach Gewerk", sector.trades)}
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
        </figure>${exampleFigure(sector.example)}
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
        </ol>${checklist(sector.checklist)}
      </div>
    </section>

    <section class="section section-dark" id="preise">
      <div class="container">
        <div class="section-heading compact">
          <span class="section-kicker">Preise</span>
          <h2>${escapeHtml(sector.costTitle ?? "Einmal zahlen, ein Jahr Hosting inklusive.")}</h2>
          <p>Ausprobieren ist kostenlos. Bezahlt wird erst, wenn Ihre Website online gehen soll. Die Domain ist nicht enthalten.</p>
        </div>
        <div class="integration-grid sector-plans">
          ${plans.map((plan) => `<article class="integration-card"><span class="model-tag">${plan.price} einmalig</span><h3>${plan.name}</h3><p>${plan.text}</p><ul class="check-list">${list(plan.items)}</ul></article>`).join("\n          ")}
          <article class="integration-card"><span class="model-tag">Angebot nach Gespräch</span><h3>Mehr als eine Seite?</h3><p>Mehrere Seiten, Online-Buchung, Shop oder eigene E-Mail-Adressen: Das übernimmt unser Website-Service.</p><p><a href="/website-erstellen-lassen">Zum Website-Service</a></p></article>
        </div>${sector.costTitle ? costTable : ""}
      </div>
    </section>
${pointSection("gefunden-werden", "Bei Google gefunden werden", sector.local)}${pointSection("recht", "Rechtliches", sector.legal, "Das ist eine Orientierung und keine Rechtsberatung. Im Zweifel hilft Ihre Kammer, Ihr Berufsverband oder eine Rechtsberatung.")}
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
