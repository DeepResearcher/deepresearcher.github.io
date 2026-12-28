// "Verträge hier kündigen" (/kuendigen) and "Vertrag widerrufen" (/widerrufen): sends the notice to
// /api/website-studio/cancel (workers/contact-form/src/studio-shop.js), then shows the receipt with date and time,
// which can be printed or saved; the same receipt goes to the given e-mail address.
const form = document.getElementById("notice-form");
const message = document.getElementById("notice-msg");
const result = document.getElementById("notice-result");
const type = form?.dataset.notice === "widerruf" ? "widerruf" : "kuendigung";
const fields = form?.elements;

// Today in the visitor's time zone, as a date field writes it (2026-12-28).
const today = () => new Date().toLocaleDateString("sv-SE");

function show(text) {
  message.hidden = !text;
  message.textContent = text;
}

function sync() {
  const reason = form.querySelector("[data-reason]");
  if (reason) reason.hidden = fields.kind.value !== "ausserordentlich";
  const date = form.querySelector("[data-date]");
  if (date) date.hidden = fields["when-choice"].value !== "date";
}

const errors = {
  name: "Bitte geben Sie Ihren Namen an.",
  email: "Bitte geben Sie eine gültige E-Mail-Adresse an.",
  contract: "Bitte wählen Sie den Vertrag.",
  reason: "Bitte nennen Sie den Grund der außerordentlichen Kündigung.",
  date: "Bitte wählen Sie das Datum.",
  past: "Bitte wählen Sie ein Datum ab heute oder „Zum nächstmöglichen Zeitpunkt“.",
  rate: "Zu viele Versuche in kurzer Zeit. Bitte warten Sie ein paar Minuten oder schreiben Sie an info@narli-digital.de.",
};
const failed = "Das hat nicht geklappt. Bitte versuchen Sie es noch einmal oder schreiben Sie an info@narli-digital.de.";

function body() {
  const notice = {
    type,
    name: fields.name.value.trim(),
    email: fields.email.value.trim(),
    contract: fields.contract.value,
    reference: fields.reference.value.trim(),
  };
  if (type === "kuendigung") {
    notice.kind = fields.kind.value;
    notice.reason = fields.reason.value.trim();
    notice.when = fields["when-choice"].value === "date" ? fields.when.value : "next";
  } else {
    notice.ordered = fields.ordered.value;
  }
  return notice;
}

function check(notice) {
  if (notice.name.length < 2) return "name";
  if (!fields.email.checkValidity() || !notice.email) return "email";
  if (notice.kind === "ausserordentlich" && notice.reason.length < 3) return "reason";
  if (type === "kuendigung" && fields["when-choice"].value === "date" && !notice.when) return "date";
  if (type === "kuendigung" && fields["when-choice"].value === "date" && notice.when < today()) return "past";
  return "";
}

function receipt(notice, answer) {
  const noun = type === "widerruf" ? "Ihr Widerruf" : "Ihre Kündigung";
  document.getElementById("notice-result-title").textContent = `${noun} ist eingegangen`;
  document.getElementById("notice-result-text").textContent = answer.confirmed
    ? `Eine Bestätigung haben wir an ${notice.email} gesendet. Sie können diese Seite zusätzlich drucken oder als PDF speichern.`
    : "Bitte drucken Sie diese Seite oder speichern Sie sie als PDF. Eine Bestätigung per E-Mail senden wir Ihnen zusätzlich, sobald wir Ihre Angaben bearbeitet haben.";
  const date = (value) => value.split("-").reverse().join(".");
  const facts = [
    ["Eingegangen am", `${answer.received} Uhr`],
    ["Name", notice.name],
    ["E-Mail", notice.email],
    ["Vertrag", notice.contract],
    ...(notice.reference ? [["Vertragsnummer oder Projekt-Link", notice.reference]] : []),
    ...(type === "kuendigung"
      ? [
        ["Art", notice.kind === "ausserordentlich" ? `Außerordentliche Kündigung (Grund: ${notice.reason})` : "Ordentliche Kündigung"],
        ["Zeitpunkt", notice.when === "next" ? "Zum nächstmöglichen Zeitpunkt" : `Zum ${date(notice.when)}`],
      ]
      : notice.ordered ? [["Bestellt am", date(notice.ordered)]] : []),
  ];
  document.getElementById("notice-result-facts").replaceChildren(...facts.flatMap(([term, value]) => {
    const dt = document.createElement("dt");
    dt.textContent = term;
    const dd = document.createElement("dd");
    dd.textContent = value;
    return [dt, dd];
  }));
  form.hidden = true;
  result.hidden = false;
  result.focus();
}

if (form) {
  if (fields.when) fields.when.min = today();
  form.addEventListener("change", sync);
  sync();
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const notice = body();
    const problem = check(notice);
    if (problem) return show(errors[problem]);
    show("");
    const button = form.querySelector("[type=submit]");
    const label = button.textContent;
    button.disabled = true;
    button.textContent = "Wird gesendet …";
    try {
      const response = await fetch("/api/website-studio/cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(notice),
      });
      const answer = await response.json().catch(() => ({}));
      if (response.ok && answer.ok) receipt(notice, answer);
      else show(errors[answer.error] || failed);
    } catch {
      show(failed);
    }
    button.disabled = false;
    button.textContent = label;
  });
}
for (const button of document.querySelectorAll("[data-print]")) button.addEventListener("click", () => window.print());
