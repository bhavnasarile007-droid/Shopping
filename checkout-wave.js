export function prepareCheckoutWave(button) {
  let warmed = false;
  const warm = () => {
    if (warmed) return;
    warmed = true;
    const warmupWave = window.DistortionWave?.warmupWave;
    if (typeof warmupWave === "function") warmupWave();
  };

  button.addEventListener("pointerenter", warm, { once: true });
  button.addEventListener("focus", warm, { once: true });
  if (typeof window.requestIdleCallback === "function") window.requestIdleCallback(warm);
  else window.setTimeout(warm, 0);
}

function startCheckoutWave(target, button, clickEvent, update, distortionWave) {
  const canPromoteCanvas = target.closest("dialog")?.open && typeof MutationObserver === "function";
  const observer = canPromoteCanvas ? new MutationObserver(promoteCanvas) : null;
  if (observer) observer.observe(document.body, { childList: true });

  const transition = distortionWave(target, update, { source: button, focus: clickEvent });
  if (observer) {
    if (promoteCanvas()) observer.disconnect();
    else transition.finished.then(() => observer.disconnect(), () => observer.disconnect());
  }
  return transition;

  function promoteCanvas() {
    const canvas = [...document.querySelectorAll('canvas[data-dw-ignore][aria-hidden="true"]')].pop();
    if (!canvas || typeof canvas.showPopover !== "function") return false;

    try {
      canvas.setAttribute("popover", "manual");
      Object.assign(canvas.style, {
        margin: "0",
        border: "0",
        padding: "0",
        background: "transparent",
        maxWidth: "none",
        maxHeight: "none",
        overflow: "visible"
      });
      if (!canvas.matches(":popover-open")) canvas.showPopover();
      return true;
    } catch (error) {
      console.warn("Could not place the checkout wave above its dialog:", error);
      return false;
    }
  }
}

export function transitionCheckoutWave(card, button, clickEvent, update) {
  const distortionWave = window.DistortionWave?.distortionWave;
  if (typeof distortionWave !== "function") {
    update();
    return null;
  }

  const dprDescriptor = Object.getOwnPropertyDescriptor(window, "devicePixelRatio");
  if (!dprDescriptor?.configurable) {
    return startCheckoutWave(card, button, clickEvent, update, distortionWave);
  }

  const devicePixelRatio = window.devicePixelRatio || 1;
  try {
    // The library reads DPR synchronously when capturing, so clamp only for this call.
    Object.defineProperty(window, "devicePixelRatio", {
      configurable: true,
      enumerable: dprDescriptor.enumerable,
      get: () => Math.min(devicePixelRatio, 1.5)
    });
  } catch {
    return startCheckoutWave(card, button, clickEvent, update, distortionWave);
  }
  try {
    return startCheckoutWave(card, button, clickEvent, update, distortionWave);
  } finally {
    Object.defineProperty(window, "devicePixelRatio", dprDescriptor);
  }
}
