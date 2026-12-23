// Light / dark theme switch with a circular "spread" reveal from the toggle button.
// The initial theme is set by a tiny inline script in <head> (to avoid a flash of the wrong theme);
// this file wires up the toggle buttons and keeps following the system setting until the user picks one.
(() => {
  const STORAGE_KEY = "jfy-theme";
  const THEME_COLORS = { light: "#eaf6ff", dark: "#0e141b" };
  const root = document.documentElement;
  const systemDark = window.matchMedia("(prefers-color-scheme: dark)");
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

  const current = () => (root.dataset.theme === "dark" ? "dark" : "light");

  function storedTheme() {
    try { return localStorage.getItem(STORAGE_KEY); } catch { return null; }
  }

  function apply(theme) {
    root.dataset.theme = theme;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", THEME_COLORS[theme]);
    for (const btn of document.querySelectorAll(".theme-toggle")) {
      const toDark = theme !== "dark";
      btn.setAttribute("aria-pressed", String(theme === "dark"));
      btn.setAttribute("aria-label", toDark ? "Switch to dark mode" : "Switch to light mode");
      btn.title = toDark ? "Dark mode" : "Light mode";
    }
  }

  function switchTheme(next, originEl) {
    if (next === current()) return;
    try { localStorage.setItem(STORAGE_KEY, next); } catch { /* private mode: still switch */ }

    if (!document.startViewTransition || reducedMotion.matches) {
      apply(next);
      return;
    }

    // Circle grows from the centre of the button until it covers the farthest corner.
    const rect = originEl?.getBoundingClientRect();
    const x = rect ? rect.left + rect.width / 2 : window.innerWidth / 2;
    const y = rect ? rect.top + rect.height / 2 : 0;
    const radius = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));

    root.classList.add("theme-transitioning");
    const transition = document.startViewTransition(() => apply(next));
    transition.ready.then(() => {
      root.animate(
        { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${radius}px at ${x}px ${y}px)`] },
        { duration: 650, easing: "cubic-bezier(.65, 0, .35, 1)", pseudoElement: "::view-transition-new(root)" }
      );
    }).catch(() => {});
    transition.finished.finally(() => root.classList.remove("theme-transitioning"));
  }

  apply(current());

  document.addEventListener("click", event => {
    const btn = event.target.closest(".theme-toggle");
    if (!btn) return;
    switchTheme(current() === "dark" ? "light" : "dark", btn);
  });

  // Follow the OS setting live, unless the user has chosen a theme themselves.
  systemDark.addEventListener("change", e => {
    if (!storedTheme()) apply(e.matches ? "dark" : "light");
  });
})();
