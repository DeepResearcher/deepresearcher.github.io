// Sample descriptions per sector for the Website-Studio. A sector page (/website-fuer-…, built by
// tools/build-branchen-pages.mjs) links to /website-studio?branche=<key>; the studio then puts this text in the
// input field so the visitor only has to change name, place and offer. The businesses are made up.
// Shared by website-studio.mjs (browser) and the page generator (Node), so the page shows the same text.
export const SECTOR_IDEAS = {
  friseur: {
    label: "Friseursalon",
    forLabel: "einen Friseursalon",
    text: "Wir sind der Salon Haarwerk in Potsdam: Damen- und Herrenhaarschnitte, Farbe, Strähnen und Hochsteckfrisuren. Termine telefonisch oder über unseren Online-Termin-Link. Öffnungszeiten: Di–Fr 9.00–18.00 Uhr, Sa 9.00–14.00 Uhr. Modern, hell und freundlich.",
  },
  handwerk: {
    label: "Handwerksbetrieb",
    forLabel: "einen Handwerksbetrieb",
    text: "Elektro Krause in Cottbus: Elektroinstallation, Wallboxen und Photovoltaik für Privat- und Gewerbekunden. Kostenlose Erstberatung vor Ort, Notdienst nach Absprache. Klar und modern, gern in Blau.",
  },
  physio: {
    label: "Physiotherapie-Praxis",
    forLabel: "eine Physiotherapie-Praxis",
    text: "Physiotherapie Bewegt in Berlin-Mitte: Krankengymnastik, manuelle Therapie, Lymphdrainage und Rückentraining. Alle Kassen und Privat. Öffnungszeiten: Mo–Fr 8.00–19.00 Uhr. Ruhig, freundlich und sachlich.",
  },
  gastro: {
    label: "Café oder Restaurant",
    forLabel: "ein Café oder Restaurant",
    text: "Café Lindenblatt in Frankfurt (Oder): Frühstück, hausgemachte Kuchen und ein wechselnder Mittagstisch. Speisekarte, Öffnungszeiten Di–So 8.00–18.00 Uhr und Tischreservierung per Telefon. Gemütlich, warm und hell.",
  },
  kosmetik: {
    label: "Kosmetikstudio",
    forLabel: "ein Kosmetikstudio",
    text: "Kosmetikstudio Hautnah in Brandenburg an der Havel: Gesichtsbehandlungen, Wimpern und Augenbrauen, Maniküre. Mit Preisliste und Terminvereinbarung per Telefon oder WhatsApp. Elegant und ruhig, gern in Rosé.",
  },
  yoga: {
    label: "Yoga- oder Fitnessstudio",
    forLabel: "ein Yoga- oder Fitnessstudio",
    text: "Yogastudio Atemraum in Leipzig mit Hatha-Yoga, Rückenyoga und Meditation. Kursplan, Preise für Einzelstunde und Zehnerkarte, kostenlose Probestunde. Ruhig und elegant.",
  },
};
