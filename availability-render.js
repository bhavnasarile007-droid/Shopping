// Draws the "Coming soon" / "Maintenance" page. Used by availability.html (what customers see while the store
// is closed) and by the admin console's live desktop and phone previews, so both always look the same.
// Every value is checked again here (the database already cleans them): text is set with textContent only,
// colours must be #rrggbb, and pictures and links must be https.

export const MODES = {
  coming_soon: {
    label: "Coming soon",
    eyebrow: "Coming soon",
    headline: "Something beautiful is on its way",
    message: "We're putting the finishing touches to our new collection. Leave your email and be the first to know when the doors open."
  },
  maintenance: {
    label: "Maintenance",
    eyebrow: "Back shortly",
    headline: "We're polishing things up",
    message: "Our store is closed for a short while for updates. Your bag and account are safe, and we'll be back very soon."
  }
};

export const DEFAULT_CONTENT = Object.freeze({
  headline: "",
  message: "",
  logoUrl: "",
  imageUrl: "",
  imageLayout: "background",
  overlay: 55,
  backgroundColor: "#f7fbfe",
  textColor: "#282432",
  accentColor: "#438fc4",
  social: Object.freeze({ instagram: "", facebook: "", youtube: "", pinterest: "", x: "", whatsapp: "" }),
  contactEmail: "",
  contactPhone: "",
  subscribeEnabled: false,
  subscribeText: ""
});

export const SOCIAL_NETWORKS = [
  ["instagram", "Instagram"],
  ["facebook", "Facebook"],
  ["youtube", "YouTube"],
  ["pinterest", "Pinterest"],
  ["x", "X (Twitter)"],
  ["whatsapp", "WhatsApp"]
];

const HEX = /^#[0-9a-f]{6}$/i;
const HTTPS_URL = /^https:\/\/[A-Za-z0-9.-]+\.[A-Za-z]{2,}(:[0-9]{2,5})?(\/[A-Za-z0-9/_.~%+=&?,@!:-]*)?$/;
const EMAIL = /^[^\s@<>"']{1,64}@[A-Za-z0-9.-]+\.[A-Za-z]{2,63}$/;
const PHONE = /^\+?[0-9][0-9 ()-]{5,19}$/;
const INVISIBLE = /[\u0000-\u001F\u007F-\u009F\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]/g;

function text(value, max) {
  return String(value ?? "").normalize("NFKC").replace(INVISIBLE, "").replace(/[<>]/g, "").replace(/\s+/g, " ").trim().slice(0, max);
}
export function safeHttpsUrl(value, max = 600) {
  const v = String(value ?? "").trim();
  return v.length <= max && HTTPS_URL.test(v) ? v : "";
}
export function safeColor(value, fallback) {
  const v = String(value ?? "").trim().toLowerCase();
  return HEX.test(v) ? v : fallback;
}

/** The page content with every value checked and every gap filled with its default. */
export function cleanContent(raw = {}) {
  const c = raw && typeof raw === "object" ? raw : {};
  const s = c.social && typeof c.social === "object" ? c.social : {};
  const overlay = Number.parseInt(c.overlay, 10);
  const email = text(c.contactEmail, 254).toLowerCase();
  const phone = text(c.contactPhone, 20);
  return {
    headline: text(c.headline, 90),
    message: text(c.message, 400),
    logoUrl: safeHttpsUrl(c.logoUrl),
    imageUrl: safeHttpsUrl(c.imageUrl),
    imageLayout: c.imageLayout === "artwork" ? "artwork" : "background",
    overlay: Number.isFinite(overlay) ? Math.min(90, Math.max(0, overlay)) : DEFAULT_CONTENT.overlay,
    backgroundColor: safeColor(c.backgroundColor, DEFAULT_CONTENT.backgroundColor),
    textColor: safeColor(c.textColor, DEFAULT_CONTENT.textColor),
    accentColor: safeColor(c.accentColor, DEFAULT_CONTENT.accentColor),
    social: Object.fromEntries(SOCIAL_NETWORKS.map(([key]) => [key, safeHttpsUrl(s[key], 300)])),
    contactEmail: EMAIL.test(email) ? email : "",
    contactPhone: PHONE.test(phone) ? phone : "",
    subscribeEnabled: c.subscribeEnabled === true,
    subscribeText: text(c.subscribeText, 120)
  };
}

/** True when a #rrggbb colour is dark, so light text and a white logo read best on it. */
export function isDark(hex) {
  const v = safeColor(hex, "#ffffff");
  const [r, g, b] = [1, 3, 5].map(i => Number.parseInt(v.slice(i, i + 2), 16) / 255)
    .map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 0.35;
}

const istFormat = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata", weekday: "long", day: "numeric", month: "long", hour: "numeric", minute: "2-digit"
});
export function formatReopening(iso) {
  const ms = Date.parse(iso || "");
  return Number.isNaN(ms) ? "" : `${istFormat.format(new Date(ms))} IST`;
}

const SOCIAL_ICONS = {
  instagram: '<rect x="3.5" y="3.5" width="17" height="17" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.2" cy="6.8" r=".6" fill="currentColor"/>',
  facebook: '<path d="M14.5 8.5h2V5h-2.6C11.4 5 10 6.6 10 9v2H7.5v3.4H10V21h3.5v-6.6h2.6l.4-3.4h-3V9.3c0-.5.4-.8 1-.8Z"/>',
  youtube: '<rect x="2.5" y="5.5" width="19" height="13" rx="4"/><path d="m10 9.2 5 2.8-5 2.8Z" fill="currentColor"/>',
  pinterest: '<circle cx="12" cy="12" r="9"/><path d="M10.6 20.6 12.4 13m-1-1.6c-.4-1.9.6-3.9 2.6-3.9 1.7 0 2.6 1.2 2.6 2.8 0 2.4-1.3 4.3-3.1 4.3-1 0-1.7-.8-1.5-1.8"/>',
  x: '<path d="M4.5 4.5h4.2L19.5 19.5h-4.2ZM19.2 4.5l-5.8 6.4m-2.8 3.2-5.8 6.4"/>',
  whatsapp: '<path d="M4.5 19.5 5.6 16A8 8 0 1 1 8.2 18.6Z"/><path d="M9.3 8.6c.3 2.7 2.4 5 5.2 5.6l1-1.1-1.6-.9-.8.6c-1-.4-1.8-1.2-2.2-2.2l.6-.8-.9-1.6Z" fill="currentColor"/>'
};

function el(doc, tag, className, content) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (content != null) node.textContent = content;
  return node;
}

function svgIcon(doc, inner) {
  // Icons are fixed strings from this file, never admin input.
  const span = doc.createElement("span");
  span.className = "av-icon";
  span.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
  return span;
}

/**
 * Renders the page into `root` (an element of `doc`). `data` is what get_site_availability() returns:
 * { mode, reopensAt, showCountdown, serverTime, content }.
 * Options:
 *   preview      true in the admin console: the sign-up form and links don't do anything
 *   onSubscribe  async (email) => void; throw an Error with a friendly message to show it
 *   onCountdownEnd  called once when the countdown reaches zero
 * Returns { destroy() } to stop the countdown.
 */
export function renderAvailability(root, data, { preview = false, onSubscribe, onCountdownEnd } = {}) {
  const doc = root.ownerDocument;
  const win = doc.defaultView || window;
  const mode = MODES[data?.mode] ? data.mode : "maintenance";
  const words = MODES[mode];
  const c = cleanContent(data?.content);
  const dark = isDark(c.backgroundColor);
  const hasImage = Boolean(c.imageUrl);
  const layout = hasImage ? c.imageLayout : "plain";
  const timers = [];

  root.replaceChildren();
  const page = el(doc, "div", `av av-${mode} av-layout-${layout}${dark ? " av-dark" : ""}${preview ? " av-preview" : ""}`);
  page.style.setProperty("--av-bg", c.backgroundColor);
  page.style.setProperty("--av-text", c.textColor);
  page.style.setProperty("--av-accent", c.accentColor);
  page.style.setProperty("--av-overlay", String(c.overlay / 100));

  if (layout === "background") {
    const backdrop = el(doc, "div", "av-backdrop");
    backdrop.setAttribute("aria-hidden", "true");
    const img = el(doc, "img", "av-backdrop-img");
    img.src = c.imageUrl;
    img.alt = "";
    img.decoding = "async";
    backdrop.append(img, el(doc, "div", "av-backdrop-shade"));
    page.append(backdrop);
  }

  const glow = el(doc, "div", "av-glow");
  glow.setAttribute("aria-hidden", "true");
  for (let i = 0; i < 14; i++) {
    const s = el(doc, "i", "av-spark");
    s.style.setProperty("--i", String(i));
    s.style.left = `${4 + ((i * 61) % 92)}%`;
    s.style.top = `${8 + ((i * 37) % 80)}%`;
    glow.append(s);
  }
  page.append(glow);

  const shell = el(doc, "div", "av-shell");
  const main = el(doc, "main", "av-card");
  main.id = "main";

  const logo = el(doc, "img", `av-logo${c.logoUrl ? "" : " av-logo-default"}`);
  logo.src = c.logoUrl || "logo.png";
  logo.alt = "ShinningStones";
  logo.width = 640;
  logo.height = 473;
  main.append(logo);

  main.append(el(doc, "p", "av-eyebrow", words.eyebrow));
  main.append(el(doc, "h1", "av-headline", c.headline || words.headline));
  const ornament = el(doc, "div", "av-ornament");
  ornament.setAttribute("aria-hidden", "true");
  ornament.append(el(doc, "span"), el(doc, "b"), el(doc, "span"));
  main.append(ornament);
  main.append(el(doc, "p", "av-message", c.message || words.message));

  // Expected reopening + optional countdown. Times are corrected for the visitor's clock using serverTime.
  const reopenMs = Date.parse(data?.reopensAt || "");
  const skew = Number.isNaN(Date.parse(data?.serverTime || "")) ? 0 : Date.parse(data.serverTime) - Date.now();
  if (!Number.isNaN(reopenMs) && reopenMs > Date.now() + skew) {
    if (data.showCountdown) {
      const timer = el(doc, "div", "av-countdown");
      timer.setAttribute("role", "timer");
      timer.setAttribute("aria-label", `Time until we ${mode === "coming_soon" ? "launch" : "reopen"}`);
      const units = [["d", "Days"], ["h", "Hours"], ["m", "Minutes"], ["s", "Seconds"]].map(([key, label]) => {
        const cell = el(doc, "div", "av-count");
        const num = el(doc, "span", "av-count-num", "00");
        cell.append(num, el(doc, "span", "av-count-label", label));
        timer.append(cell);
        return [key, num];
      });
      let ended = false;
      const tick = () => {
        const left = Math.max(0, reopenMs - (Date.now() + skew));
        const parts = {
          d: Math.floor(left / 86400000),
          h: Math.floor(left / 3600000) % 24,
          m: Math.floor(left / 60000) % 60,
          s: Math.floor(left / 1000) % 60
        };
        for (const [key, num] of units) {
          const value = String(parts[key]).padStart(2, "0");
          if (num.textContent !== value) num.textContent = value;
        }
        if (left === 0 && !ended) {
          ended = true;
          onCountdownEnd?.();
        }
      };
      tick();
      timers.push(win.setInterval(tick, 1000));
      main.append(timer);
    }
    main.append(el(doc, "p", "av-reopen", `${mode === "coming_soon" ? "Opening" : "Expected back"} ${formatReopening(data.reopensAt)}`));
  }

  if (c.subscribeEnabled) {
    const form = el(doc, "form", "av-subscribe");
    form.noValidate = true;
    const label = el(doc, "label", "av-subscribe-label", c.subscribeText || (mode === "coming_soon"
      ? "Be the first to know when we launch."
      : "Get an email when we're back."));
    label.htmlFor = "avEmail";
    const row = el(doc, "div", "av-subscribe-row");
    const input = el(doc, "input", "av-input");
    Object.assign(input, { type: "email", id: "avEmail", name: "email", placeholder: "Your email address", autocomplete: "email", maxLength: 254, required: true });
    const btn = el(doc, "button", "av-button", "Notify me");
    btn.type = "submit";
    row.append(input, btn);
    const status = el(doc, "p", "av-subscribe-status");
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");
    form.append(label, row, status);
    form.addEventListener("submit", async event => {
      event.preventDefault();
      if (preview || !onSubscribe) {
        status.textContent = preview ? "Preview: sign-ups are only saved on the real page." : "";
        return;
      }
      const email = input.value.trim().toLowerCase();
      if (!EMAIL.test(email)) {
        status.textContent = "Please enter a valid email address.";
        status.dataset.state = "error";
        input.focus();
        return;
      }
      btn.disabled = true;
      status.textContent = "Saving…";
      status.dataset.state = "";
      try {
        await onSubscribe(email);
        form.classList.add("av-done");
        status.textContent = "Thank you! We'll email you as soon as we're open.";
        status.dataset.state = "ok";
        input.value = "";
      } catch (error) {
        status.textContent = error?.message || "Couldn't save your email. Please try again.";
        status.dataset.state = "error";
      } finally {
        btn.disabled = false;
      }
    });
    main.append(form);
  }

  if (c.contactEmail || c.contactPhone) {
    const contact = el(doc, "p", "av-contact");
    contact.append(el(doc, "span", "av-contact-label", "Need help with an order? "));
    if (c.contactEmail) {
      const a = el(doc, "a", "", c.contactEmail);
      a.href = `mailto:${c.contactEmail}`;
      contact.append(a);
    }
    if (c.contactEmail && c.contactPhone) contact.append(el(doc, "span", "av-dot", " · "));
    if (c.contactPhone) {
      const a = el(doc, "a", "", c.contactPhone);
      a.href = `tel:${c.contactPhone.replace(/[^+0-9]/g, "")}`;
      contact.append(a);
    }
    main.append(contact);
  }

  const socials = SOCIAL_NETWORKS.filter(([key]) => c.social[key]);
  if (socials.length) {
    const nav = el(doc, "nav", "av-social");
    nav.setAttribute("aria-label", "ShinningStones on social media");
    for (const [key, label] of socials) {
      const a = el(doc, "a", "av-social-link");
      a.href = c.social[key];
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      a.setAttribute("aria-label", label);
      a.title = label;
      a.append(svgIcon(doc, SOCIAL_ICONS[key]));
      nav.append(a);
    }
    main.append(nav);
  }

  shell.append(main);
  if (layout === "artwork") {
    const figure = el(doc, "figure", "av-artwork");
    const img = el(doc, "img");
    img.src = c.imageUrl;
    img.alt = "";
    img.decoding = "async";
    figure.append(img);
    shell.append(figure);
  }
  page.append(shell);

  const footer = el(doc, "footer", "av-footer");
  footer.append(el(doc, "span", "", `© ${new Date().getFullYear()} ShinningStones`));
  for (const [href, label] of [["/privacy", "Privacy Policy"], ["/terms", "Terms of Service"]]) {
    const a = el(doc, "a", "", label);
    a.href = href;
    footer.append(a);
  }
  page.append(footer);

  if (preview) {
    page.addEventListener("click", event => {
      if (event.target.closest("a")) event.preventDefault();
    });
  }

  root.append(page);
  return {
    destroy() {
      timers.forEach(id => win.clearInterval(id));
    }
  };
}
