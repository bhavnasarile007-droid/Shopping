// The site's header and footer, the same on every page.
//
// Each page puts <script src="/site-chrome.js" data-part="header"></script> where the header goes and
// data-part="footer" where the footer goes. This is a plain (not deferred) script, so the markup is written
// in while the page is still loading: no flash, and the page's own scripts find the elements as usual.
//
// The shop page (index.html, <body data-shop>) gets buttons that app.js wires up (search as you type,
// categories, account dialog, bag). Every other page gets links to the shop that do the same thing there.
(() => {
  const script = document.currentScript;
  const part = script?.dataset.part;
  const shop = document.body.hasAttribute("data-shop");
  const here = location.pathname.replace(/\.html$/, "").replace(/\/+$/, "") || "/";

  // On the shop page, links stay on the page (#hash routes); elsewhere they go to the shop.
  const toShop = hash => (shop ? `#${hash}` : `/#${hash}`);
  const current = path => (here === path ? ' aria-current="page"' : "");

  const ICONS = {
    search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><circle cx="10.8" cy="10.8" r="6.8"></circle><path d="m16 16 4.5 4.5"></path></svg>',
    moon: '<svg class="icon-moon" viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true"><path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z"></path></svg>',
    sun: '<svg class="icon-sun" viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true"><circle cx="12" cy="12" r="4"></circle><path d="M12 2.5v2M12 19.5v2M4.6 4.6 6 6M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4 6 18M18 6l1.4-1.4"></path></svg>',
    heart: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10Z"></path></svg>',
    user: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true"><circle cx="12" cy="8" r="3.5"></circle><path d="M5 20c.5-3.6 3.2-5.5 7-5.5s6.5 1.9 7 5.5"></path></svg>',
    bag: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true"><path d="M5 8h14l-1 12H6L5 8Z"></path><path d="M9 9V6a3 3 0 0 1 6 0v3"></path></svg>',
    instagram: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><rect x="3.5" y="3.5" width="17" height="17" rx="5"/><circle cx="12" cy="12" r="4"/><circle cx="17.2" cy="6.8" r=".6" fill="currentColor"/></svg>',
    facebook: '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden="true"><path d="M14.5 8.5h2V5h-2.6C11.4 5 10 6.6 10 9v2H7.5v3.4H10V21h3.5v-6.6h2.6l.4-3.4h-3V9.3c0-.5.4-.8 1-.8Z"/></svg>'
  };

  const esc = value => String(value).replace(/[&<>"']/g, ch => `&#${ch.charCodeAt(0)};`);

  // The categories in the shop menu. They're chosen in the admin console; the shop page (app.js) remembers
  // the latest list in this browser ("ss-categories"), so every page's menu matches it without waiting for
  // the database. Until a list has been remembered, the six the shop started with are shown.
  const STARTING_CATEGORIES = [
    ["Necklaces", "Necklaces"], ["Earrings", "Earrings"], ["Rings", "Rings"],
    ["Bracelets", "Bracelets"], ["Sets", "Jewellery sets"], ["Anklets", "Anklets"]
  ];
  function menuCategories() {
    try {
      const saved = JSON.parse(localStorage.getItem("ss-categories") || "null");
      if (Array.isArray(saved)) {
        return saved
          .filter(c => c && /^[A-Za-z0-9_-]{1,40}$/.test(c.slug) && typeof c.name === "string" && c.name.trim())
          .slice(0, 60)
          .map(c => [c.slug, c.name.slice(0, 40)]);
      }
    } catch { /* storage unavailable or damaged: use the starting list */ }
    return STARTING_CATEGORIES;
  }

  /** A button on the shop page (app.js handles it), a link to the shop everywhere else. */
  function control(attrs, href, inner) {
    return shop
      ? `<button type="button" ${attrs}>${inner}</button>`
      : `<a ${attrs} href="${href}">${inner}</a>`;
  }

  function header() {
    const categories = [["All", "All jewellery"], ...menuCategories()].map(([key, label]) => shop
      ? `<button type="button"${key === "All" ? ' class="active" aria-pressed="true"' : ' aria-pressed="false"'} data-category="${esc(key)}">${esc(label)}</button>`
      : `<a href="${key === "All" ? "/#featured" : `/?category=${encodeURIComponent(key)}#featured`}" data-category="${esc(key)}">${esc(label)}</a>`).join("\n      ");
    return `
  <div class="top-note" id="topNoteBanner">A little sparkle for you — <strong>free delivery on every order</strong></div>

  <header>
    <div class="header-main">
      <a class="brand" href="${shop ? "#" : "/"}" aria-label="ShinningStones home"><img class="brand-logo" src="/logo.png" width="640" height="473" alt="ShinningStones"></a>
      <form class="search" action="/" method="get" role="search">
        ${ICONS.search}
        <input id="searchInput" name="q" type="search" placeholder="Search necklaces, earrings, rings..." aria-label="Search jewellery">
      </form>
      <div class="header-actions">
        <button class="action theme-toggle" type="button" aria-label="Switch to dark mode" aria-pressed="false" title="Dark mode">
          ${ICONS.moon}
          ${ICONS.sun}
        </button>
        <a class="action" id="favouritesLink" href="${toShop("favourites")}" aria-label="Your favourites, 0 saved">
          ${ICONS.heart}
          <span class="label">Favourites</span><span class="cart-count" id="favouritesCount">0</span>
        </a>
        ${control('class="action" id="profileButton" aria-label="Your account"', "/?account=open",
          `${ICONS.user}
          <span class="label">Account</span>`)}
        ${control('class="action" id="cartButton" aria-label="Shopping bag"', "/?bag=open",
          `${ICONS.bag}
          <span class="label">Bag</span><span class="cart-count" id="cartCount">0</span>`)}
      </div>
    </div>
    <nav class="category-nav" aria-label="Jewellery categories">
      ${categories}
    </nav>
  </header>
`;
  }

  function footer() {
    return `
  <footer>
    <div class="footer-inner">
      <a class="footer-brand" href="${shop ? "#" : "/"}" aria-label="ShinningStones home"><img class="footer-logo" src="/logo.png" width="640" height="473" alt="ShinningStones"></a>
      <span>Little details, lots of sparkle. © <span id="year">${new Date().getFullYear()}</span> ShinningStones</span>
      <div class="footer-links">
        <a href="${toShop("featured")}">Collections</a>
        <a href="${toShop("shipping")}">Shipping &amp; COD</a>
        <a href="${toShop("returns")}">Returns</a>
        <a href="${toShop("about")}">About</a>
        <a href="/privacy"${current("/privacy")}>Privacy</a>
        <a href="/terms"${current("/terms")}>Terms</a>
      </div>
      <div class="footer-social" aria-label="ShinningStones on social media">
        <a href="https://www.instagram.com/shinning_stones_store/" target="_blank" rel="me noopener" aria-label="ShinningStones on Instagram" title="Instagram">${ICONS.instagram}</a>
        <a href="https://www.facebook.com/share/1Dq7gwWCbM/" target="_blank" rel="me noopener" aria-label="ShinningStones on Facebook" title="Facebook">${ICONS.facebook}</a>
      </div>
    </div>
  </footer>
`;
  }

  // Off the shop page, show the bag and favourites counts saved in this browser (app.js does it on the shop).
  function showSavedCounts() {
    let bag = 0;
    let favourites = 0;
    try {
      const cart = JSON.parse(localStorage.getItem("jwellforyou:cart") || "{}");
      for (const qty of Object.values(cart && typeof cart === "object" ? cart : {})) {
        const n = Number(qty);
        if (Number.isInteger(n) && n > 0 && n <= 10) bag += n;
      }
      const saved = JSON.parse(localStorage.getItem("jwellforyou:favourites") || "[]");
      favourites = Array.isArray(saved) ? saved.length : 0;
    } catch { /* storage unavailable or damaged: show 0 */ }
    document.getElementById("cartCount").textContent = bag;
    document.getElementById("favouritesCount").textContent = favourites;
    document.getElementById("favouritesLink").setAttribute("aria-label", `Your favourites, ${favourites} saved`);
  }

  if (part === "header") {
    script.insertAdjacentHTML("beforebegin", header());
    // The store's announcement (admin console), as last seen on the shop page.
    try {
      const note = localStorage.getItem("ss-announcement");
      if (note) document.getElementById("topNoteBanner").textContent = note.slice(0, 300);
    } catch { /* storage unavailable: keep the standard line */ }
    if (!shop) {
      showSavedCounts();
      window.addEventListener("storage", event => {
        if (event.key === "jwellforyou:cart" || event.key === "jwellforyou:favourites") showSavedCounts();
      });
    }
  } else if (part === "footer") {
    script.insertAdjacentHTML("beforebegin", footer());
  }
  script.remove();
})();
