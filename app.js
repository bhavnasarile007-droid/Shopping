    const products = [
      { id: "kundan-set", name: "Floral kundan necklace set", category: "Sets", price: 899, oldPrice: 1799, rating: "4.8", badge: "Bestseller", image: "photo-1617038220319-276d3cfab638" },
      { id: "pearl-drops", name: "Pearl drop earrings", category: "Earrings", price: 249, oldPrice: 499, rating: "4.7", badge: "Just in", image: "photo-1535632066927-ab7c9ab60908" },
      { id: "dainty-chain", name: "Dainty gold-plated chain", category: "Necklaces", price: 399, oldPrice: 799, rating: "4.6", badge: "Top rated", image: "photo-1599643478518-a784e5dc4c8f" },
      { id: "crystal-ring", name: "Classic crystal ring", category: "Rings", price: 299, oldPrice: 599, rating: "4.9", badge: "Loved", image: "photo-1605100804763-247f67b3557e" },
      { id: "charm-bracelet", name: "Layered charm bracelet", category: "Bracelets", price: 349, oldPrice: 699, rating: "4.5", badge: "Great value", image: "photo-1611591437281-460bfbe1220a" },
      { id: "ruby-choker-set", name: "Festive ruby-tone choker set", category: "Sets", price: 1199, oldPrice: 2399, rating: "4.8", badge: "New", image: "photo-1611652022419-a9419f74343d" },
      { id: "gold-hoops", name: "Everyday gold hoops", category: "Earrings", price: 199, oldPrice: 399, rating: "4.6", badge: "Bestseller", image: "photo-1630019852942-f89202989a59" },
      { id: "gold-anklet-pair", name: "Minimal gold anklet pair", category: "Anklets", price: 279, oldPrice: 549, rating: "4.7", badge: "Just in", image: "photo-1611652022419-a9419f74343d" }
    ];

    const grid = document.getElementById("productGrid");
    const searchInput = document.getElementById("searchInput");
    const cartCount = document.getElementById("cartCount");
    const toast = document.getElementById("toast");
    const cartDialog = document.getElementById("cartDialog");
    const cartLines = document.getElementById("cartLines");
    const cartTotal = document.getElementById("cartTotal");
    const checkoutForm = document.getElementById("checkoutForm");
    const checkoutMessage = document.getElementById("checkoutMessage");
    const placeOrderButton = document.getElementById("placeOrderButton");
    const accountDialog = document.getElementById("accountDialog");
    const accountForm = document.getElementById("accountForm");
    const accountError = document.getElementById("accountError");
    const accountName = document.getElementById("accountName");
    const accountEmail = document.getElementById("accountEmail");
    const accountPassword = document.getElementById("accountPassword");
    const accountTitle = document.getElementById("accountTitle");
    const accountSubtitle = document.getElementById("accountSubtitle");
    const accountSubmit = document.getElementById("accountSubmit");
    const authPane = document.getElementById("authPane");
    const signedInPanel = document.getElementById("signedInPanel");
    const nameField = document.getElementById("nameField");
    const signInTab = document.getElementById("signInTab");
    const signUpTab = document.getElementById("signUpTab");
    const profileButton = document.getElementById("profileButton");
    const accountStorageKey = "shopora-demo-accounts";
    let accountMode = "signin";
    let currentUser = null;
    let activeCategory = "All";
    const cartItems = new Map();
    let toastTimer;

    function showToast(message) {
      toast.textContent = message;
      toast.classList.add("show");
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => toast.classList.remove("show"), 2400);
    }

    function updateAccountButton() {
      const label = profileButton.querySelector(".label");
      label.textContent = currentUser ? `Hi, ${currentUser.name}` : "Account";
      profileButton.setAttribute("aria-label", currentUser ? `Your account, signed in as ${currentUser.name}` : "Your account");
    }

    function setAccountMode(mode) {
      accountMode = mode;
      const signingUp = mode === "signup";
      signInTab.setAttribute("aria-selected", String(!signingUp));
      signUpTab.setAttribute("aria-selected", String(signingUp));
      nameField.hidden = !signingUp;
      accountName.required = signingUp;
      accountPassword.autocomplete = signingUp ? "new-password" : "current-password";
      accountTitle.textContent = signingUp ? "Join jwelforyou" : "Welcome back";
      accountSubtitle.textContent = signingUp ? "Create an account to keep your lovely finds close." : "Sign in to your jwelforyou account.";
      accountSubmit.textContent = signingUp ? "Create account" : "Sign in";
      accountError.textContent = "";
    }

    function openAccountDialog() {
      accountError.textContent = "";
      accountForm.reset();
      authPane.hidden = Boolean(currentUser);
      signedInPanel.hidden = !currentUser;
      if (currentUser) {
        accountTitle.textContent = `Hello, ${currentUser.name}`;
        accountSubtitle.textContent = "You’re signed in on this browser.";
        document.getElementById("signedInMessage").textContent = `Signed in as ${currentUser.email}.`;
      } else {
        setAccountMode("signin");
      }
      accountDialog.showModal();
      if (!currentUser) accountEmail.focus();
    }

    function readLocalAccounts() {
      const saved = localStorage.getItem(accountStorageKey);
      if (!saved) return [];
      const accounts = JSON.parse(saved);
      if (!Array.isArray(accounts)) throw new Error("Saved account data is invalid. Clear this site's local storage and try again.");
      return accounts;
    }

    function createSalt() {
      const bytes = crypto.getRandomValues(new Uint8Array(16));
      return Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
    }

    async function hashPassword(password, saltHex) {
      const saltBytes = new Uint8Array(saltHex.match(/.{2}/g).map(byte => parseInt(byte, 16)));
      const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
      const result = await crypto.subtle.deriveBits(
        { name: "PBKDF2", salt: saltBytes, iterations: 120000, hash: "SHA-256" },
        key,
        256
      );
      return Array.from(new Uint8Array(result), byte => byte.toString(16).padStart(2, "0")).join("");
    }

    function persistSignedInUser(user) {
      localStorage.setItem("shopora-demo-session-email", user.email);
      localStorage.setItem("shopora-demo-session-name", user.name);
      currentUser = user;
      updateAccountButton();
    }

    function restoreSignedInUser() {
      const email = localStorage.getItem("shopora-demo-session-email");
      const name = localStorage.getItem("shopora-demo-session-name");
      if (email && name) currentUser = { email, name };
      updateAccountButton();
    }

    function formatPrice(amount) {
      return new Intl.NumberFormat("en-IN", {
        style: "currency",
        currency: "INR",
        maximumFractionDigits: 0
      }).format(amount);
    }

    function updateCartCount() {
      const count = Array.from(cartItems.values()).reduce((total, quantity) => total + quantity, 0);
      cartCount.textContent = count;
      return count;
    }

    function renderCart() {
      const entries = Array.from(cartItems.entries());
      const subtotal = entries.reduce((total, [id, quantity]) => {
        const product = products.find(item => item.id === id);
        return total + product.price * quantity;
      }, 0);

      cartTotal.textContent = formatPrice(subtotal);
      checkoutForm.hidden = entries.length === 0;
      if (!entries.length) {
        cartLines.innerHTML = '<div class="cart-empty">Your bag is empty. Add a jewellery piece to get started.</div>';
        return;
      }

      cartLines.innerHTML = entries.map(([id, quantity]) => {
        const product = products.find(item => item.id === id);
        return `
          <div class="cart-line">
            <div>
              <div class="cart-line-name">${product.name}</div>
              <div class="cart-line-price">${formatPrice(product.price)} each · ${formatPrice(product.price * quantity)} total</div>
            </div>
            <div class="cart-line-actions">
              <div class="quantity-control">
                <button type="button" data-quantity-id="${id}" data-quantity-change="-1" aria-label="Decrease ${product.name} quantity">−</button>
                <span>${quantity}</span>
                <button type="button" data-quantity-id="${id}" data-quantity-change="1" aria-label="Increase ${product.name} quantity">+</button>
              </div>
              <button class="remove-item" type="button" data-remove-id="${id}" aria-label="Remove ${product.name}">Remove</button>
            </div>
          </div>`;
      }).join("");
    }

    function renderProducts() {
      const query = searchInput.value.trim().toLowerCase();
      const visibleProducts = products.filter(product => {
        const categoryMatch = activeCategory === "All" || product.category === activeCategory;
        const searchMatch = `${product.name} ${product.category}`.toLowerCase().includes(query);
        return categoryMatch && searchMatch;
      });

      if (!visibleProducts.length) {
        grid.innerHTML = '<div class="empty-state">No finds just yet. Try another search or browse all categories.</div>';
        return;
      }

      grid.innerHTML = visibleProducts.map((product, index) => `
        <article class="product-card">
          <div class="product-image">
            <img src="https://images.unsplash.com/${product.image}?auto=format&fit=crop&w=700&q=80" alt="${product.name}" loading="lazy">
            <span class="badge">${product.badge}</span>
            <button class="wish" aria-label="Save ${product.name}" data-wish="${index}">♡</button>
          </div>
          <div class="product-info">
            <div class="product-title" title="${product.name}">${product.name}</div>
            <div class="product-meta"><span class="price">₹${product.price}</span><span class="old-price">₹${product.oldPrice}</span><span class="discount">${Math.round((1 - product.price / product.oldPrice) * 100)}% off</span></div>
            <span class="delivery">Free delivery</span><span class="rating">★ ${product.rating}</span>
            <button class="add-to-bag" data-bag="${product.id}">Add to bag</button>
          </div>
        </article>`).join("");
    }

    function selectCategory(category) {
      activeCategory = category;
      document.querySelectorAll(".category-nav button").forEach(button => {
        button.classList.toggle("active", button.dataset.category === category);
      });
      renderProducts();
      document.getElementById("featuredTitle").textContent = category === "All" ? "Today’s jewellery picks" : `${category} for you`;
      document.getElementById("featured").scrollIntoView({ behavior: "smooth", block: "start" });
    }

    document.querySelector(".category-nav").addEventListener("click", event => {
      const button = event.target.closest("[data-category]");
      if (button) selectCategory(button.dataset.category);
    });

    document.querySelector(".category-grid").addEventListener("click", event => {
      const button = event.target.closest("[data-category]");
      if (button) selectCategory(button.dataset.category);
    });

    document.querySelectorAll("[data-show-all]").forEach(button => {
      button.addEventListener("click", () => selectCategory("All"));
    });

    searchInput.addEventListener("input", renderProducts);

    grid.addEventListener("click", event => {
      const wishButton = event.target.closest("[data-wish]");
      if (wishButton) {
        const liked = wishButton.classList.toggle("liked");
        wishButton.textContent = liked ? "♥" : "♡";
        showToast(liked ? "Saved to your favourites" : "Removed from your favourites");
        return;
      }

      const bagButton = event.target.closest("[data-bag]");
      if (bagButton) {
        const product = products.find(item => item.id === bagButton.dataset.bag);
        const quantity = cartItems.get(product.id) || 0;
        if (quantity >= 10) {
          showToast("You can order up to 10 of each item");
          return;
        }
        cartItems.set(product.id, quantity + 1);
        updateCartCount();
        showToast(`${product.name} added to your bag`);
      }
    });

    document.getElementById("shopNow").addEventListener("click", () => {
      document.getElementById("featured").scrollIntoView({ behavior: "smooth" });
    });

    document.getElementById("cartButton").addEventListener("click", () => {
      checkoutMessage.textContent = "";
      renderCart();
      cartDialog.showModal();
    });
    document.getElementById("closeCart").addEventListener("click", () => cartDialog.close());

    cartLines.addEventListener("click", event => {
      const removeButton = event.target.closest("[data-remove-id]");
      if (removeButton) {
        cartItems.delete(removeButton.dataset.removeId);
      } else {
        const quantityButton = event.target.closest("[data-quantity-id]");
        if (!quantityButton) return;
        const id = quantityButton.dataset.quantityId;
        const nextQuantity = (cartItems.get(id) || 0) + Number(quantityButton.dataset.quantityChange);
        if (nextQuantity <= 0) cartItems.delete(id);
        else if (nextQuantity <= 10) cartItems.set(id, nextQuantity);
        else {
          showToast("You can order up to 10 of each item");
          return;
        }
      }
      updateCartCount();
      renderCart();
    });

    checkoutForm.addEventListener("submit", async event => {
      event.preventDefault();
      checkoutMessage.textContent = "";
      if (!checkoutForm.reportValidity()) return;

      placeOrderButton.disabled = true;
      const formData = new FormData(checkoutForm);
      const order = {
        customer: {
          name: formData.get("name"),
          phone: formData.get("phone"),
          address: formData.get("address"),
          city: formData.get("city"),
          state: formData.get("state"),
          pincode: formData.get("pincode")
        },
        items: Array.from(cartItems, ([id, quantity]) => ({ id, quantity })),
        paymentMethod: "cod"
      };

      try {
        const response = await fetch("/api/orders", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(order)
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || `Server returned ${response.status}`);

        cartItems.clear();
        updateCartCount();
        renderCart();
        checkoutForm.reset();
        cartDialog.close();
        const emailNotice = result.emailSent
          ? " Store email notification sent."
          : " Order saved, but the store email could not be sent.";
        showToast(`Order placed! ${result.orderId} · Pay ${formatPrice(result.total)} by cash on delivery.${emailNotice}`);
      } catch (error) {
        checkoutMessage.textContent = error instanceof TypeError
          ? "Could not reach the order server. Start it with node server.js and open http://localhost:3000."
          : `Order not placed: ${error instanceof Error ? error.message : "Unexpected server error"}`;
      } finally {
        placeOrderButton.disabled = false;
      }
    });

    profileButton.addEventListener("click", openAccountDialog);
    document.getElementById("closeAccount").addEventListener("click", () => accountDialog.close());
    accountDialog.addEventListener("click", event => {
      if (event.target === accountDialog) accountDialog.close();
    });
    signInTab.addEventListener("click", () => setAccountMode("signin"));
    signUpTab.addEventListener("click", () => setAccountMode("signup"));

    accountForm.addEventListener("submit", async event => {
      event.preventDefault();
      accountError.textContent = "";
      accountSubmit.disabled = true;

      try {
        const email = accountEmail.value.trim().toLowerCase();
        const password = accountPassword.value;
        const accounts = readLocalAccounts();

        if (accountMode === "signup") {
          const name = accountName.value.trim();
          if (accounts.some(account => account.email === email)) {
            accountError.textContent = "An account with this email already exists. Sign in instead.";
            return;
          }
          const salt = createSalt();
          const passwordHash = await hashPassword(password, salt);
          const newAccount = { name, email, salt, passwordHash };
          localStorage.setItem(accountStorageKey, JSON.stringify([...accounts, newAccount]));
          persistSignedInUser({ name, email });
        } else {
          const account = accounts.find(savedAccount => savedAccount.email === email);
          if (!account) {
            accountError.textContent = "No account found for this email. Create an account first.";
            return;
          }
          const passwordHash = await hashPassword(password, account.salt);
          if (passwordHash !== account.passwordHash) {
            accountError.textContent = "That password doesn’t match this account. Try again.";
            return;
          }
          persistSignedInUser({ name: account.name, email: account.email });
        }

        accountDialog.close();
        accountForm.reset();
        showToast(`You’re signed in${currentUser.name ? `, ${currentUser.name}` : ""}!`);
      } catch (error) {
        accountError.textContent = error instanceof Error
          ? `Couldn’t complete sign in: ${error.message}`
          : "Couldn’t complete sign in. Check browser storage and try again.";
      } finally {
        accountSubmit.disabled = false;
      }
    });

    document.getElementById("signOutButton").addEventListener("click", () => {
      try {
        localStorage.removeItem("shopora-demo-session-email");
        localStorage.removeItem("shopora-demo-session-name");
        currentUser = null;
        updateAccountButton();
        accountDialog.close();
        showToast("You’ve signed out");
      } catch (error) {
        accountError.textContent = error instanceof Error
          ? `Couldn’t sign out: ${error.message}`
          : "Couldn’t sign out. Try again.";
      }
    });

    document.getElementById("subscribeForm").addEventListener("submit", event => {
      event.preventDefault();
      showToast("You’re on the list — lovely things are on their way!");
      event.currentTarget.reset();
    });

    document.getElementById("year").textContent = new Date().getFullYear();
    try {
      restoreSignedInUser();
    } catch (error) {
      showToast(error instanceof Error ? `Account state unavailable: ${error.message}` : "Account state unavailable");
      updateAccountButton();
    }
    renderProducts();
