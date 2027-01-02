const dismissedKey = "sternes:pwa-install-dismissed";
let installPrompt;

window.addEventListener("beforeinstallprompt", event => {
  event.preventDefault();
  if (localStorage.getItem(dismissedKey) === "true") return;

  installPrompt = event;

  const prompt = document.createElement("aside");
  prompt.setAttribute("aria-label", "Install Sternes");
  Object.assign(prompt.style, {
    position: "fixed",
    right: "1rem",
    bottom: "1rem",
    zIndex: "10000",
    display: "flex",
    alignItems: "center",
    gap: "0.5rem",
    padding: "0.5rem",
    borderRadius: "0.5rem",
    background: "#966fd6",
    boxShadow: "0 2px 12px #0003"
  });

  const installButton = document.createElement("button");
  installButton.type = "button";
  installButton.textContent = "Install Sternes app";
  Object.assign(installButton.style, {
    padding: "0.625rem 0.875rem",
    border: "0",
    borderRadius: "0.375rem",
    background: "#fff8eb",
    color: "#333333",
    font: "inherit",
    cursor: "pointer"
  });
  installButton.addEventListener("click", async () => {
    installPrompt.prompt();
    await installPrompt.userChoice;
    installPrompt = null;
    prompt.remove();
  });

  const dismissButton = document.createElement("button");
  dismissButton.type = "button";
  dismissButton.textContent = "×";
  dismissButton.setAttribute("aria-label", "Dismiss install prompt");
  Object.assign(dismissButton.style, {
    padding: "0 0.5rem",
    border: "0",
    background: "transparent",
    color: "#333333",
    fontSize: "1.25rem",
    cursor: "pointer"
  });
  dismissButton.addEventListener("click", () => {
    localStorage.setItem(dismissedKey, "true");
    installPrompt = null;
    prompt.remove();
  });

  prompt.append(installButton, dismissButton);
  document.body.append(prompt);
});
