// Help chat: a bubble at the bottom right of every page (German and English).
// The visitor writes, gives an e-mail address, and sees our answer here and by e-mail.
// Server: workers/contact-form (src/support-routes.js). The browser keeps the conversation's id
// and key in localStorage ("narli-support"); the answer e-mail links back with #hilfe=<id>.<key>.
(() => {
  "use strict";
  if (window.__ndSupportChat) return;
  window.__ndSupportChat = true;

  const STORE = "narli-support";
  const POLL_OPEN = 4000;
  const POLL_CLOSED = 60000;
  const lang = (document.documentElement.lang || "de").toLowerCase().startsWith("en") ? "en" : "de";

  const COPY = {
    de: {
      label: "Fragen? Schreiben Sie uns",
      open: "Chat öffnen",
      close: "Chat schließen",
      team: "NARLI DIGITAL",
      replyTime: "Antwort meist innerhalb weniger Stunden",
      welcome: "Hallo! Wie können wir Ihnen helfen? Schreiben Sie uns kurz, worum es geht.",
      topics: [
        ["Website erstellen lassen", "Ich interessiere mich für eine Website: "],
        ["KI-Produkt", "Ich habe eine Idee für ein KI-Produkt: "],
        ["EU-Projekt", "Es geht um ein EU-Projekt: "],
        ["Etwas anderes", ""],
      ],
      placeholder: "Ihre Nachricht …",
      send: "Senden",
      sending: "Wird gesendet …",
      askEmail: "Danke! An welche E-Mail-Adresse dürfen wir antworten? Unsere Antwort sehen Sie auch hier im Chat.",
      emailLabel: "Ihre E-Mail-Adresse",
      emailPlaceholder: "name@beispiel.de",
      change: "Nachricht ändern",
      privacy: "Wir speichern Ihre Nachricht und E-Mail-Adresse, um Ihnen zu antworten, und löschen sie 6 Monate nach der letzten Nachricht.",
      privacyLink: "Datenschutz",
      waiting: "Danke für Ihre Nachricht! Wir antworten hier im Chat und per E-Mail an {email}.",
      you: "Sie",
      error: "Das hat nicht geklappt. Bitte versuchen Sie es noch einmal oder schreiben Sie an info@narli-digital.de.",
      invalidEmail: "Bitte prüfen Sie die E-Mail-Adresse.",
      tooShort: "Bitte schreiben Sie etwas mehr.",
      tooMany: "Sie haben viele Nachrichten geschickt. Bitte schreiben Sie uns an info@narli-digital.de.",
      closed: "Dieses Gespräch ist beendet.",
      newChat: "Neues Gespräch",
      newAnswer: "Neue Antwort",
    },
    en: {
      label: "Questions? Chat with us",
      open: "Open chat",
      close: "Close chat",
      team: "NARLI DIGITAL",
      replyTime: "Usually replies within a few hours",
      welcome: "Hello! How can we help? Tell us briefly what it is about.",
      topics: [
        ["Website", "I am interested in a website: "],
        ["AI product", "I have an idea for an AI product: "],
        ["EU project", "It is about an EU project: "],
        ["Something else", ""],
      ],
      placeholder: "Your message …",
      send: "Send",
      sending: "Sending …",
      askEmail: "Thank you! Which e-mail address may we reply to? You will also see our answer here in the chat.",
      emailLabel: "Your e-mail address",
      emailPlaceholder: "name@example.com",
      change: "Change message",
      privacy: "We store your message and e-mail address to reply to you and delete them 6 months after the last message.",
      privacyLink: "Privacy policy",
      waiting: "Thank you for your message! We will answer here in the chat and by e-mail to {email}.",
      you: "You",
      error: "That did not work. Please try again or write to info@narli-digital.de.",
      invalidEmail: "Please check the e-mail address.",
      tooShort: "Please write a little more.",
      tooMany: "You have sent many messages. Please write to info@narli-digital.de.",
      closed: "This conversation has ended.",
      newChat: "New conversation",
      newAnswer: "New answer",
    },
  }[lang];

  const ICON_CHAT = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v8a2.5 2.5 0 0 1-2.5 2.5H10l-4.2 3.6c-.5.4-1.3.1-1.3-.6V16A2.5 2.5 0 0 1 4 13.5z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M8 8.5h8M8 11.5h5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
  const ICON_CLOSE = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
  const ICON_SEND = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M4 12l16-8-6 16-2.5-6.5z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>';

  // ---------- storage ----------
  const load = () => {
    try { return JSON.parse(localStorage.getItem(STORE) || "null"); } catch { return null; }
  };
  const save = (value) => {
    try { value ? localStorage.setItem(STORE, JSON.stringify(value)) : localStorage.removeItem(STORE); } catch { /* private mode */ }
  };

  let saved = load(); // { id, key, seen }
  let thread = null;
  let pendingText = "";
  let phase = "compose"; // compose | email | chat
  let openedAt = 0;
  let isOpen = false;
  let busy = false;
  let timer = 0;
  let lastKey = "";
  let opener = null;

  // ---------- elements ----------
  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  };

  const bubble = el("button", "nd-chat-bubble");
  bubble.type = "button";
  bubble.hidden = document.body.hasAttribute("data-chat-inline");
  bubble.setAttribute("aria-expanded", "false");
  bubble.setAttribute("aria-controls", "nd-chat-panel");
  bubble.setAttribute("aria-label", COPY.open);
  const bubbleIcon = el("span", "nd-chat-bubble-icon");
  bubbleIcon.innerHTML = ICON_CHAT;
  const bubbleLabel = el("span", "nd-chat-bubble-label", COPY.label);
  const dot = el("span", "nd-chat-dot");
  dot.hidden = true;
  dot.setAttribute("aria-label", COPY.newAnswer);
  bubble.append(bubbleIcon, bubbleLabel, dot);

  const panel = el("section", "nd-chat-panel");
  panel.id = "nd-chat-panel";
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", `${COPY.team}: ${COPY.label}`);
  panel.hidden = true;

  const head = el("header", "nd-chat-head");
  const mark = el("img", "nd-chat-mark");
  mark.src = "/assets/brand-mark.svg";
  mark.alt = "";
  mark.width = 40;
  mark.height = 28;
  const headText = el("div", "nd-chat-head-text");
  headText.append(el("strong", "", COPY.team), el("span", "nd-chat-online", COPY.replyTime));
  const closeButton = el("button", "nd-chat-close");
  closeButton.type = "button";
  closeButton.setAttribute("aria-label", COPY.close);
  closeButton.innerHTML = ICON_CLOSE;
  head.append(mark, headText, closeButton);

  const body = el("div", "nd-chat-body");
  body.setAttribute("aria-live", "polite");
  const foot = el("div", "nd-chat-foot");
  panel.append(head, body, foot);

  // ---------- rendering ----------
  const time = (iso) => {
    try { return new Date(iso).toLocaleTimeString(lang === "en" ? "en-GB" : "de-DE", { hour: "2-digit", minute: "2-digit" }); } catch { return ""; }
  };
  const msg = (from, text, at) => {
    const item = el("div", `nd-chat-msg nd-chat-msg-${from}`);
    item.append(el("p", "", text));
    if (at) item.append(el("span", "nd-chat-time", `${from === "customer" ? `${COPY.you} · ` : ""}${time(at)}`));
    return item;
  };
  const note = (text, className = "") => el("p", `nd-chat-note ${className}`.trim(), text);

  let errorLine = null;
  const showError = (text) => {
    if (!errorLine) errorLine = el("p", "nd-chat-error");
    errorLine.textContent = text;
    errorLine.setAttribute("role", "alert");
    foot.prepend(errorLine);
  };
  const clearError = () => errorLine?.remove();

  function renderBody() {
    const nodes = [msg("team", COPY.welcome)];
    if (!thread) {
      if (phase === "compose") {
        const topics = el("div", "nd-chat-topics");
        for (const [label, starter] of COPY.topics) {
          const button = el("button", "nd-chat-topic", label);
          button.type = "button";
          button.addEventListener("click", () => {
            const box = foot.querySelector("textarea");
            if (!box) return;
            let rest = box.value;
            for (const [, known] of COPY.topics) if (known && rest.startsWith(known)) rest = rest.slice(known.length);
            box.value = starter + rest;
            box.focus();
            box.setSelectionRange(box.value.length, box.value.length);
          });
          topics.append(button);
        }
        nodes.push(topics);
      } else {
        nodes.push(msg("customer", pendingText), msg("team", COPY.askEmail));
      }
    } else {
      for (const m of thread.messages) nodes.push(msg(m.from, m.text, m.at));
      const last = thread.messages[thread.messages.length - 1];
      if (thread.status === "closed") nodes.push(note(COPY.closed));
      else if (last && last.from === "customer" && !thread.messages.some((m) => m.from === "team")) {
        nodes.push(note(COPY.waiting.replace("{email}", thread.email)));
      }
    }
    body.replaceChildren(...nodes);
    body.scrollTop = body.scrollHeight;
  }

  function privacyLine() {
    const line = el("p", "nd-chat-privacy", `${COPY.privacy} `);
    const link = el("a", "", COPY.privacyLink);
    link.href = "/datenschutz.html#hilfe-chat";
    line.append(link);
    return line;
  }

  function composeForm() {
    const form = el("form", "nd-chat-form");
    form.noValidate = true;
    const box = el("textarea");
    box.rows = 2;
    box.maxLength = 2000;
    box.placeholder = COPY.placeholder;
    box.setAttribute("aria-label", COPY.placeholder);
    box.value = phase === "compose" ? pendingText : "";
    const button = el("button", "nd-chat-send");
    button.type = "submit";
    button.setAttribute("aria-label", COPY.send);
    button.innerHTML = ICON_SEND;
    box.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        form.requestSubmit();
      }
    });
    form.append(box, button);
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const text = box.value.trim();
      if (text.length < 2) return showError(COPY.tooShort);
      clearError();
      if (!thread) {
        pendingText = text;
        phase = "email";
        render();
        foot.querySelector("input[type=email]")?.focus();
      } else {
        sendMore(text, box, button);
      }
    });
    return form;
  }

  function emailForm() {
    const form = el("form", "nd-chat-form nd-chat-email");
    form.noValidate = true;
    const input = el("input");
    input.type = "email";
    input.autocomplete = "email";
    input.required = true;
    input.maxLength = 200;
    input.placeholder = COPY.emailPlaceholder;
    input.setAttribute("aria-label", COPY.emailLabel);
    // Hidden from people; bots fill it in.
    const trap = el("input", "nd-chat-trap");
    trap.type = "text";
    trap.name = "website";
    trap.tabIndex = -1;
    trap.autocomplete = "off";
    trap.setAttribute("aria-hidden", "true");
    const button = el("button", "nd-chat-send nd-chat-send-text", COPY.send);
    button.type = "submit";
    form.append(input, trap, button);
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const email = input.value.trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return showError(COPY.invalidEmail);
      clearError();
      start(email, trap.value, button);
    });
    const change = el("button", "nd-chat-link", COPY.change);
    change.type = "button";
    change.addEventListener("click", () => {
      phase = "compose";
      render();
      foot.querySelector("textarea")?.focus();
    });
    const wrap = el("div");
    wrap.append(form, change);
    return wrap;
  }

  function closedFoot() {
    const button = el("button", "nd-chat-new", COPY.newChat);
    button.type = "button";
    button.addEventListener("click", () => {
      saved = null;
      save(null);
      thread = null;
      pendingText = "";
      phase = "compose";
      render();
      foot.querySelector("textarea")?.focus();
    });
    return button;
  }

  function render() {
    renderBody();
    const parts = [];
    if (thread && thread.status === "closed") parts.push(closedFoot());
    else if (!thread && phase === "email") parts.push(emailForm(), privacyLine());
    else parts.push(composeForm());
    if (!thread && phase === "compose") parts.push(privacyLine());
    foot.replaceChildren(...parts);
    updateDot();
  }

  // ---------- server ----------
  async function request(path, options = {}) {
    const headers = { "Content-Type": "application/json" };
    if (saved?.key) headers["x-support-token"] = saved.key;
    const response = await fetch(path, { ...options, headers, credentials: "omit", cache: "no-store" });
    const data = await response.json().catch(() => ({}));
    return { status: response.status, data };
  }

  const teamCount = (t) => (t ? t.messages.filter((m) => m.from === "team").length : 0);

  function updateDot() {
    const unread = Boolean(thread && saved && teamCount(thread) > (saved.seen || 0));
    if (isOpen && thread && saved) {
      saved.seen = teamCount(thread);
      save(saved);
      dot.hidden = true;
      return;
    }
    dot.hidden = !unread;
  }

  function setThread(next) {
    const key = JSON.stringify([next.status, next.messages.length]);
    thread = next;
    if (key !== lastKey) {
      lastKey = key;
      const box = foot.querySelector("textarea");
      const draft = box ? box.value : "";
      render();
      const again = foot.querySelector("textarea");
      if (again && draft) again.value = draft;
    } else {
      updateDot();
    }
  }

  async function refresh() {
    if (!saved?.id || !saved?.key) return;
    try {
      const { status, data } = await request(`/api/support/${encodeURIComponent(saved.id)}`);
      if (status === 404) {
        saved = null;
        save(null);
        thread = null;
        lastKey = "";
        render();
        return;
      }
      if (data.thread) setThread(data.thread);
    } catch { /* offline: next round */ }
  }

  function schedule() {
    clearTimeout(timer);
    if (!saved?.id) return;
    timer = setTimeout(async () => {
      if (!document.hidden) await refresh();
      schedule();
    }, isOpen ? POLL_OPEN : POLL_CLOSED);
  }

  async function start(email, trap, button) {
    if (busy) return;
    busy = true;
    button.disabled = true;
    button.textContent = COPY.sending;
    try {
      const { status, data } = await request("/api/support", {
        method: "POST",
        body: JSON.stringify({ email, text: pendingText, lang, page: location.pathname, elapsed: Date.now() - openedAt, website: trap }),
      });
      if (status === 201 && data.thread && data.key) {
        saved = { id: data.thread.id, key: data.key, seen: 0 };
        save(saved);
        pendingText = "";
        phase = "chat";
        lastKey = "";
        setThread(data.thread);
        schedule();
      } else {
        showError(status === 429 ? COPY.tooMany : data.error === "email" ? COPY.invalidEmail : COPY.error);
      }
    } catch {
      showError(COPY.error);
    }
    busy = false;
    button.disabled = false;
    button.textContent = COPY.send;
  }

  async function sendMore(text, box, button) {
    if (busy) return;
    busy = true;
    button.disabled = true;
    try {
      const { status, data } = await request(`/api/support/${encodeURIComponent(saved.id)}`, { method: "POST", body: JSON.stringify({ text }) });
      if (data.thread) {
        if (status === 200) box.value = "";
        lastKey = "";
        setThread(data.thread);
      }
      if (status === 429) showError(COPY.tooMany);
      else if (status !== 200 && status !== 409) showError(COPY.error);
    } catch {
      showError(COPY.error);
    }
    busy = false;
    button.disabled = false;
    foot.querySelector("textarea")?.focus();
  }

  // ---------- open and close ----------
  const phone = () => window.matchMedia("(max-width: 600px)").matches;

  function openChat(trigger = bubble) {
    if (isOpen) return;
    opener = trigger;
    isOpen = true;
    if (!openedAt) openedAt = Date.now();
    panel.hidden = false;
    bubble.setAttribute("aria-expanded", "true");
    bubble.setAttribute("aria-label", COPY.close);
    bubbleIcon.innerHTML = ICON_CLOSE;
    document.documentElement.classList.toggle("nd-chat-lock", phone());
    render();
    (foot.querySelector("textarea, input[type=email]") || closeButton).focus();
    refresh();
    schedule();
  }

  function closeChat() {
    if (!isOpen) return;
    isOpen = false;
    panel.hidden = true;
    bubble.setAttribute("aria-expanded", "false");
    bubble.setAttribute("aria-label", COPY.open);
    bubbleIcon.innerHTML = ICON_CHAT;
    document.documentElement.classList.remove("nd-chat-lock");
    const focusTarget = opener === bubble && bubble.hidden ? document.querySelector("[data-open-chat]") : opener;
    focusTarget?.focus();
    document.dispatchEvent(new CustomEvent("nd:chat-closed", { detail: { opener } }));
    schedule();
  }

  bubble.addEventListener("click", () => (isOpen ? closeChat() : openChat()));
  closeButton.addEventListener("click", closeChat);
  panel.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeChat();
  });
  document.addEventListener("click", (event) => {
    const trigger = event.target.closest?.("[data-open-chat]");
    if (trigger) {
      event.preventDefault();
      openChat(trigger);
    }
  });

  // The answer e-mail links to #hilfe=<id>.<key>.
  function fromHash() {
    const match = location.hash.match(/^#hilfe=([0-9a-z]{6,10}-[0-9a-f]{12})\.([0-9a-f]{48})$/);
    if (!match) return false;
    saved = { id: match[1], key: match[2], seen: saved?.id === match[1] ? saved.seen || 0 : 0 };
    save(saved);
    thread = null;
    lastKey = "";
    history.replaceState(null, "", location.pathname + location.search);
    return true;
  }

  // Not while the cookie question is open: on phones they would cover each other.
  function syncWithCookieBanner() {
    const banner = document.querySelector(".cookie-banner");
    const visible = Boolean(banner && banner.offsetParent !== null && !banner.hidden);
    document.documentElement.classList.toggle("nd-chat-wait", visible);
    return visible;
  }

  function init() {
    document.body.append(bubble, panel);
    const linked = fromHash();
    if (syncWithCookieBanner()) {
      const watch = setInterval(() => {
        if (!syncWithCookieBanner()) clearInterval(watch);
      }, 700);
    }
    window.addEventListener("hashchange", () => {
      if (fromHash()) {
        if (isOpen) { refresh(); render(); } else openChat();
      }
    });
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden && saved?.id) refresh();
    });
    if (linked) openChat();
    else if (saved?.id) refresh().then(schedule);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
