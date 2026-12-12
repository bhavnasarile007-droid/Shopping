import { initializeApp, getApps, getApp } from "https://www.gstatic.com/firebasejs/11.4.0/firebase-app.js";
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut
} from "https://www.gstatic.com/firebasejs/11.4.0/firebase-auth.js";
import {
  getFirestore,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  setDoc,
  addDoc,
  updateDoc,
  deleteDoc,
  collection,
  query,
  where,
  orderBy,
  limit,
  writeBatch,
  serverTimestamp,
  increment
} from "https://www.gstatic.com/firebasejs/11.4.0/firebase-firestore.js";

export const BOOTSTRAP_ADMIN_EMAIL = "bhavnasarile007@gmail.com";

export const DEFAULT_SETTINGS = {
  announcementText: "A little sparkle for you — free delivery on your first jewellery order",
  codEnabled: true,
  freeDeliveryNote: "Free delivery",
  lowStockThreshold: 5,
  supportEmail: "naruto.kuuunnnn@gmail.com"
};

export const DEFAULT_PRODUCTS = [
  {
    id: "kundan-set",
    sku: "JWL-KND-001",
    name: "Floral kundan necklace set",
    category: "Sets",
    price: 899,
    oldPrice: 1799,
    rating: "4.8",
    badge: "Bestseller",
    image: "photo-1617038220319-276d3cfab638",
    stock: 18,
    active: true
  },
  {
    id: "pearl-drops",
    sku: "JWL-PRL-002",
    name: "Pearl drop earrings",
    category: "Earrings",
    price: 249,
    oldPrice: 499,
    rating: "4.7",
    badge: "Just in",
    image: "photo-1535632066927-ab7c9ab60908",
    stock: 24,
    active: true
  },
  {
    id: "dainty-chain",
    sku: "JWL-CHN-003",
    name: "Dainty gold-plated chain",
    category: "Necklaces",
    price: 399,
    oldPrice: 799,
    rating: "4.6",
    badge: "Top rated",
    image: "photo-1599643478518-a784e5dc4c8f",
    stock: 15,
    active: true
  },
  {
    id: "crystal-ring",
    sku: "JWL-RNG-004",
    name: "Classic crystal ring",
    category: "Rings",
    price: 299,
    oldPrice: 599,
    rating: "4.9",
    badge: "Loved",
    image: "photo-1605100804763-247f67b3557e",
    stock: 4,
    active: true
  },
  {
    id: "charm-bracelet",
    sku: "JWL-BRC-005",
    name: "Layered charm bracelet",
    category: "Bracelets",
    price: 349,
    oldPrice: 699,
    rating: "4.5",
    badge: "Great value",
    image: "photo-1611591437281-460bfbe1220a",
    stock: 19,
    active: true
  },
  {
    id: "ruby-choker-set",
    sku: "JWL-RBY-006",
    name: "Festive ruby-tone choker set",
    category: "Sets",
    price: 1199,
    oldPrice: 2399,
    rating: "4.8",
    badge: "New",
    image: "photo-1611652022419-a9419f74343d",
    stock: 3,
    active: true
  },
  {
    id: "gold-hoops",
    sku: "JWL-HPS-007",
    name: "Everyday gold hoops",
    category: "Earrings",
    price: 199,
    oldPrice: 399,
    rating: "4.6",
    badge: "Bestseller",
    image: "photo-1630019852942-f89202989a59",
    stock: 32,
    active: true
  },
  {
    id: "gold-anklet-pair",
    sku: "JWL-ANK-008",
    name: "Minimal gold anklet pair",
    category: "Anklets",
    price: 279,
    oldPrice: 549,
    rating: "4.7",
    badge: "Just in",
    image: "photo-1611652022419-a9419f74343d",
    stock: 11,
    active: true
  }
];

export const OperationType = Object.freeze({
  CREATE: "create",
  UPDATE: "update",
  DELETE: "delete",
  LIST: "list",
  GET: "get",
  WRITE: "write"
});

const cfgResponse = await fetch("/firebase-applet-config.json", { cache: "no-store" });
if (!cfgResponse.ok) {
  throw new Error("Could not load Firebase configuration.");
}
export const firebaseConfig = await cfgResponse.json();

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: "select_account" });

export function handleFirestoreError(error, operationType, path) {
  const errInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid ?? null,
      email: auth.currentUser?.email ?? null,
      emailVerified: auth.currentUser?.emailVerified ?? null,
      isAnonymous: auth.currentUser?.isAnonymous ?? null,
      tenantId: auth.currentUser?.tenantId ?? null,
      providerInfo: (auth.currentUser?.providerData || []).map(provider => ({
        providerId: provider.providerId ?? null,
        email: provider.email ?? null
      }))
    },
    operationType,
    path
  };
  console.error("Firestore Error: ", JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, "test", "connection"));
  } catch (error) {
    if (error instanceof Error && error.message.includes("the client is offline")) {
      console.error("Please check your Firebase configuration.");
    }
  }
}
if (typeof window !== "undefined") {
  testConnection();
}

export function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function resolveProductImageUrl(imageValue) {
  const raw = String(imageValue ?? "").trim();
  if (!raw) return "";
  if (/^photo-[a-zA-Z0-9-]+$/.test(raw)) {
    return `https://images.unsplash.com/${raw}?auto=format&fit=crop&w=700&q=80`;
  }
  try {
    const parsed = new URL(raw, window.location.origin);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.href;
    }
  } catch {
    return "";
  }
  return "";
}

export function formatInr(amount) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0
  }).format(Number(amount) || 0);
}

export function formatDateTime(value) {
  if (!value) return "—";
  const date = typeof value?.toDate === "function" ? value.toDate() : new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  }).format(date);
}

export async function signInWithGoogle() {
  return signInWithPopup(auth, googleProvider);
}

export async function logOutUser() {
  return signOut(auth);
}

export async function syncUserProfile(user) {
  if (!user) return { profile: null, isAdmin: false };
  const userRef = doc(db, "users", user.uid);
  const adminRef = doc(db, "admins", user.uid);
  const isBootstrap = Boolean(user.emailVerified && user.email === BOOTSTRAP_ADMIN_EMAIL);

  let profileSnap;
  try {
    profileSnap = await getDoc(userRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `users/${user.uid}`);
  }

  let hasAdminDoc = false;
  try {
    const adminSnap = await getDoc(adminRef);
    hasAdminDoc = adminSnap.exists();
  } catch {
    hasAdminDoc = false;
  }

  const isAdmin = Boolean(user.emailVerified && (isBootstrap || hasAdminDoc));
  const safeName = (user.displayName || user.email?.split("@")[0] || "Customer").trim().slice(0, 80);
  const safeEmail = (user.email || "").trim().slice(0, 254);
  const safePhoto = (user.photoURL || "").trim().slice(0, 500);

  if (!profileSnap.exists()) {
    const payload = {
      uid: user.uid,
      name: safeName,
      email: safeEmail,
      photoURL: safePhoto,
      role: isAdmin ? "admin" : "customer",
      status: "active",
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    };
    try {
      await setDoc(userRef, payload);
      profileSnap = await getDoc(userRef);
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, `users/${user.uid}`);
    }
  } else {
    const existing = profileSnap.data();
    const needsSync =
      (safeName && existing.name !== safeName) ||
      (safePhoto && existing.photoURL !== safePhoto);
    if (needsSync) {
      try {
        await updateDoc(userRef, {
          name: safeName || existing.name,
          photoURL: safePhoto || existing.photoURL,
          updatedAt: serverTimestamp()
        });
        profileSnap = await getDoc(userRef);
      } catch {
        // Ignore non-critical profile refresh errors
      }
    }
  }

  return {
    profile: profileSnap.exists() ? { id: profileSnap.id, ...profileSnap.data() } : null,
    isAdmin
  };
}

export {
  onAuthStateChanged,
  doc,
  getDoc,
  getDocs,
  setDoc,
  addDoc,
  updateDoc,
  deleteDoc,
  collection,
  query,
  where,
  orderBy,
  limit,
  writeBatch,
  serverTimestamp,
  increment
};
