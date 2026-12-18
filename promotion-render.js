// Builds the HTML of one promotional campaign (popup, bar, banner, slide-in or full-screen offer).
// Shared by the storefront (promotions.js) and the admin editor's live preview (admin-promotions.js),
// so what admins preview is exactly what visitors see.
//
// Safety: every piece of text is set with textContent (never innerHTML); colours must be #rrggbb;
// images must be https; buttons lead only to places on this store. The database enforces the same rules
// (promotion_clean() in supabase/migrations/20261218000000_promotional_campaigns.sql); this is a second check.

export const FORMATS = {
  modal: { label: "Centered popup", overlay: true },
  bar: { label: "Announcement bar", overlay: false },
  banner: { label: "Homepage banner", overlay: false },
  slide_in: { label: "Corner slide-in", overlay: true },
  fullscreen: { label: "Full-screen offer", overlay: true }
};

export const CATEGORIES = ["Necklaces", "Earrings", "Rings", "Bracelets", "Sets", "Anklets"];
export const INFO_PAGES = { about: "About", shipping: "Shipping & COD", returns: "Returns & Exchange", favourites: "Favourites" };

const COLOR = /^#[0-9a-f]{6}$/i;
const IMAGE_URL = /^https:\/\/[A-Za-z0-9.-]+\.[A-Za-z]{2,}(:[0-9]{2,5})?(\/[A-Za-z0-9/_.~%+=&?,-]*)?$/;
const PATH_DEST = /^path:\/[A-Za-z0-9/_.~%-]*(\?[A-Za-z0-9=&_.~%+-]*)?(#[A-Za-z0-9_-]*)?$/;

const FONTS = {
  serif: 'Georgia, "Times New Roman", serif',
  sans: 'Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif',
  elegant: 'Didot, "Bodoni 72", "Bodoni MT", "Playfair Display", Georgia, serif',
  modern: '"Avenir Next", Avenir, "Segoe UI", "Helvetica Neue", Inter, sans-serif'
};

const pick = (value, allowed, fallback) => (allowed.includes(value) ? value : fallback);
const color = (value, fallback) => (COLOR.test(String(value || "")) ? String(value).toLowerCase() : fallback);
const int = (value, min, max, fallback) => {
  const n = Number(value);
  return Number.isInteger(n) && n >= min && n <= max ? n : fallback;
};
const text = (value, max) => String(value ?? "").replace(/[<>]/g, "").slice(0, max);

/** A safe https image URL, or "". */
export function safeImageUrl(value) {
  const url = String(value || "").trim();
  return url.length <= 600 && IMAGE_URL.test(url) ? url : "";
}

/** A destination from the whitelist, or "" (= the button only closes the campaign). */
export function safeDestination(value) {
  const v = String(value || "").trim();
  if (v === "home" || v === "apply-coupon") return v;
  if (/^collection:(Necklaces|Earrings|Rings|Bracelets|Sets|Anklets)$/.test(v)) return v;
  if (/^product:[a-zA-Z0-9_-]{1,128}$/.test(v)) return v;
  if (/^page:(about|shipping|returns|favourites)$/.test(v)) return v;
  if (v.length <= 205 && PATH_DEST.test(v) && !v.startsWith("path://")) return v;
  return "";
}

/** The address a destination opens (relative to the storefront), or "" when it isn't a link. */
export function destinationHref(dest) {
  const d = safeDestination(dest);
  if (!d || d === "apply-coupon") return "";
  if (d === "home") return "./";
  if (d.startsWith("collection:")) return `./?category=${encodeURIComponent(d.slice(11))}#featured`;
  if (d.startsWith("product:")) return `./?product=${encodeURIComponent(d.slice(8))}`;
  if (d.startsWith("page:")) return `./#${d.slice(5)}`;
  return d.slice(5); // path:/...
}

/** Plain-language description of a destination, for the admin console. */
export function describeDestination(dest) {
  const d = safeDestination(dest);
  if (!d) return "Closes the campaign";
  if (d === "home") return "Home page";
  if (d === "apply-coupon") return "Applies the promo code to the bag";
  if (d.startsWith("collection:")) return `${d.slice(11)} collection`;
  if (d.startsWith("product:")) return `Product "${d.slice(8)}"`;
  if (d.startsWith("page:")) return `${INFO_PAGES[d.slice(5)] || d.slice(5)} page`;
  return d.slice(5);
}

/** Fills in every setting with a safe value, so rendering never depends on what was stored. */
export function normaliseCampaign(raw) {
  const c = raw && typeof raw === "object" ? raw : {};
  const content = c.content || {};
  const design = c.design || {};
  const format = pick(c.format, Object.keys(FORMATS), "modal");
  const overlay = FORMATS[format].overlay;
  const positions = {
    modal: ["center", "bottom"],
    slide_in: ["bottom-right", "bottom-left", "top-right", "top-left"],
    bar: ["top", "bottom"]
  }[format] || ["center"];
  const anim = ["fade", "slide-up", "slide-down", "slide-side", "zoom", "none"];
  const coupon = c.coupon && typeof c.coupon === "object" && /^[A-Z0-9-]{4,32}$/.test(String(c.coupon.code || ""))
    ? { code: String(c.coupon.code), terms: text(c.coupon.terms, 160) }
    : null;
  return {
    id: String(c.id || "preview"),
    format,
    overlay,
    preview: Boolean(c.preview),
    coupon,
    content: {
      headline: text(content.headline, 90),
      subheading: text(content.subheading, 140),
      description: text(content.description, 400),
      discountText: text(content.discountText, 40),
      imageUrl: safeImageUrl(content.imageUrl),
      imageAlt: text(content.imageAlt, 140),
      primaryText: text(content.primaryText, 32),
      primaryLink: safeDestination(content.primaryLink),
      secondaryText: text(content.secondaryText, 32),
      secondaryLink: safeDestination(content.secondaryLink),
      showCoupon: Boolean(content.showCoupon),
      showClose: overlay ? true : content.showClose !== false
    },
    design: {
      theme: pick(design.theme, ["fixed", "auto"], "fixed"),
      bgColor: color(design.bgColor, "#ffffff"),
      bgColor2: color(design.bgColor2, ""),
      gradientAngle: int(design.gradientAngle, 0, 360, 135),
      textColor: color(design.textColor, "#282432"),
      accentColor: color(design.accentColor, "#438fc4"),
      buttonBg: color(design.buttonBg, "#282432"),
      buttonText: color(design.buttonText, "#ffffff"),
      buttonStyle: pick(design.buttonStyle, ["solid", "outline", "pill", "underline"], "solid"),
      font: pick(design.font, Object.keys(FONTS), "serif"),
      headlineSize: int(design.headlineSize, 14, 60, 30),
      bodySize: int(design.bodySize, 12, 22, 15),
      textAlign: pick(design.textAlign, ["center", "left"], "center"),
      radius: int(design.radius, 0, 40, 18),
      width: int(design.width, 280, 1100, 520),
      position: pick(design.position, positions, positions[0]),
      imagePlacement: pick(design.imagePlacement, ["top", "left", "right", "background", "none"], "top"),
      animationIn: pick(design.animationIn, anim, "fade"),
      animationOut: pick(design.animationOut, anim, "fade"),
      backdropOpacity: int(design.backdropOpacity, 0, 90, 55)
    }
  };
}

function el(doc, tag, className, content) {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (content) node.textContent = content;
  return node;
}

/**
 * Builds a campaign's element. Returns { root, card, focusTarget, closeButtons, actionButtons, copyButton }.
 * Nothing is attached to the page and no listeners are added: the caller wires up behaviour.
 *   options.doc   document to build in (the admin preview uses an iframe's document)
 *   options.uid   unique suffix for ids (headline id for aria-labelledby)
 */
export function renderPromotion(raw, { doc = document, uid = "" } = {}) {
  const c = normaliseCampaign(raw);
  const { content: k, design: d } = c;
  const id = `promo-${(uid || c.id).replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 40)}`;

  const tag = c.format === "modal" || c.format === "fullscreen" ? "dialog"
    : c.format === "banner" ? "section"
      : c.format === "bar" ? "div" : "aside";
  const root = el(doc, tag, [
    "promo",
    `promo--${c.format}`,
    `pos-${d.position}`,
    `theme-${d.theme}`,
    `anim-in-${d.animationIn}`,
    `anim-out-${d.animationOut}`
  ].join(" "));
  root.dataset.promoId = c.id;
  if (tag === "dialog") {
    root.setAttribute("aria-labelledby", `${id}-h`);
  } else if (c.format === "slide_in") {
    root.setAttribute("role", "dialog");
    root.setAttribute("aria-modal", "false");
    root.setAttribute("aria-labelledby", `${id}-h`);
  } else if (c.format === "bar") {
    root.setAttribute("role", "region");
    root.setAttribute("aria-label", "Store announcement");
  } else {
    root.setAttribute("aria-labelledby", `${id}-h`);
  }

  const vars = {
    "--pc-bg": d.bgColor,
    "--pc-bg2": d.bgColor2 || d.bgColor,
    "--pc-angle": `${d.gradientAngle}deg`,
    "--pc-text": d.textColor,
    "--pc-accent": d.accentColor,
    "--pc-btn-bg": d.buttonBg,
    "--pc-btn-text": d.buttonText,
    "--pc-font": FONTS[d.font],
    "--pc-h-size": `${d.headlineSize}px`,
    "--pc-body-size": `${d.bodySize}px`,
    "--pc-radius": `${d.radius}px`,
    "--pc-width": `${d.width}px`,
    "--pc-backdrop": String(d.backdropOpacity / 100)
  };
  for (const [name, value] of Object.entries(vars)) root.style.setProperty(name, value);

  const closeButtons = [];
  const actionButtons = [];

  if (c.format === "modal" || c.format === "fullscreen") {
    const backdrop = el(doc, "div", "promo-backdrop");
    backdrop.dataset.promoDismiss = "backdrop";
    root.append(backdrop);
  }

  const card = el(doc, "div", [
    "promo-card",
    `img-${k.imageUrl ? d.imagePlacement : "none"}`,
    `btn-${d.buttonStyle}`,
    `align-${d.textAlign}`,
    d.bgColor2 ? "has-gradient" : ""
  ].filter(Boolean).join(" "));
  root.append(card);

  if (c.preview) {
    const ribbon = el(doc, "p", "promo-preview-ribbon", "Preview · only you can see this");
    card.append(ribbon);
  }

  if (k.showClose) {
    const close = el(doc, "button", "promo-close");
    close.type = "button";
    close.setAttribute("aria-label", "Close offer");
    close.textContent = "×";
    close.dataset.promoDismiss = "close";
    closeButtons.push(close);
    card.append(close);
  }

  if (k.imageUrl && d.imagePlacement !== "none" && c.format !== "bar") {
    const media = el(doc, "figure", "promo-media");
    const img = el(doc, "img");
    img.decoding = "async";
    img.alt = k.imageAlt;
    img.src = k.imageUrl;
    media.append(img);
    card.append(media);
  }

  const body = el(doc, "div", "promo-body");
  card.append(body);
  if (k.discountText) body.append(el(doc, "p", "promo-discount", k.discountText));
  const headline = el(doc, c.format === "bar" ? "p" : "h2", "promo-headline", k.headline || "Your headline");
  headline.id = `${id}-h`;
  body.append(headline);
  if (k.subheading) body.append(el(doc, "p", "promo-sub", k.subheading));
  if (k.description && c.format !== "bar") body.append(el(doc, "p", "promo-desc", k.description));

  let copyButton = null;
  if (k.showCoupon && c.coupon) {
    const box = el(doc, "div", "promo-coupon");
    box.append(el(doc, "span", "promo-coupon-label", "Use code"));
    const code = el(doc, "code", "promo-coupon-code", c.coupon.code);
    box.append(code);
    copyButton = el(doc, "button", "promo-copy", "Copy");
    copyButton.type = "button";
    copyButton.setAttribute("aria-label", `Copy code ${c.coupon.code}`);
    copyButton.dataset.promoCopy = c.coupon.code;
    box.append(copyButton);
    body.append(box);
    if (c.coupon.terms && c.format !== "bar") body.append(el(doc, "p", "promo-terms", c.coupon.terms));
  }

  const actions = el(doc, "div", "promo-actions");
  const addAction = (label, dest, kind) => {
    if (!label) return null;
    const needsCoupon = dest === "apply-coupon";
    if (needsCoupon && !c.coupon) return null;
    const href = destinationHref(dest);
    const node = el(doc, href ? "a" : "button", `promo-btn promo-btn--${kind}`, label);
    if (href) node.href = href;
    else node.type = "button";
    node.dataset.promoAction = kind;
    node.dataset.promoDest = dest;
    actionButtons.push(node);
    actions.append(node);
    return node;
  };
  const primary = addAction(k.primaryText, k.primaryLink, "primary");
  addAction(k.secondaryText, k.secondaryLink, "secondary");
  if (actions.childElementCount) body.append(actions);

  return {
    root,
    card,
    campaign: c,
    focusTarget: primary || copyButton || closeButtons[0] || null,
    closeButtons,
    actionButtons,
    copyButton
  };
}

/** Plays the exit animation (if any, and motion is allowed), then resolves. */
export function animateOut(root, { reducedMotion = false } = {}) {
  return new Promise(resolve => {
    if (reducedMotion || root.classList.contains("anim-out-none")) return resolve();
    root.classList.add("is-leaving");
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      resolve();
    };
    root.addEventListener("animationend", finish, { once: true });
    setTimeout(finish, 450);
  });
}
