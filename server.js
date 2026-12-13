"use strict";
require("dotenv").config();
const http = require("node:http");
const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const nodemailer = require("nodemailer");

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || "0.0.0.0";
const MAX_BODY_BYTES = 16 * 1024;
const ORDERS_FILE = process.env.SHOPORA_ORDERS_FILE || path.join(__dirname, "data", "orders.jsonl");
const SUBSCRIBERS_FILE = path.join(__dirname, "data", "subscribers.jsonl");
const UPLOADS_DIR = path.join(__dirname, "uploads");
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
const UPLOAD_PATH_PATTERN = /^\/uploads\/([a-f0-9-]{36})\.(jpg|png|webp)$/;
const UPLOAD_TYPES = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp"
};
const UPLOAD_CONTENT_TYPES = { jpg: "image/jpeg", png: "image/png", webp: "image/webp" };
const SUPABASE_PROJECT_ID = "zpcjudbztnspdtpsebfk";
const SUPABASE_URL = (process.env.SUPABASE_URL || `https://${SUPABASE_PROJECT_ID}.supabase.co`).replace(/\/+$/, "");
const SUPABASE_ANON_KEY = (process.env.SUPABASE_ANON_KEY || "").trim();
const SMTP_HOST = process.env.SMTP_HOST;
const SMTP_PORT = Number(process.env.SMTP_PORT || 465);
const SMTP_SECURE = (process.env.SMTP_SECURE || (SMTP_PORT === 465 ? "true" : "false")).toLowerCase() === "true";
const SMTP_USER = process.env.SMTP_USER;
const SMTP_PASS = process.env.SMTP_PASS ? process.env.SMTP_PASS.replace(/\s/g, "") : "";
const ORDER_EMAIL_TO = process.env.ORDER_EMAIL_TO || "naruto.kuuunnnn@gmail.com";

if (SMTP_HOST && SMTP_USER && SMTP_PASS && (!Number.isInteger(SMTP_PORT) || SMTP_PORT < 1 || SMTP_PORT > 65535)) {
  throw new Error("SMTP_PORT must be a whole number between 1 and 65535.");
}

const mailer = SMTP_HOST && SMTP_USER && SMTP_PASS
  ? nodemailer.createTransport({
      host: SMTP_HOST,
      port: SMTP_PORT,
      secure: SMTP_SECURE,
      auth: { user: SMTP_USER, pass: SMTP_PASS }
    })
  : null;

const PRODUCTS = new Map([
  ["kundan-set", { name: "Floral kundan necklace set", price: 899 }],
  ["pearl-drops", { name: "Pearl drop earrings", price: 249 }],
  ["dainty-chain", { name: "Dainty gold-plated chain", price: 399 }],
  ["crystal-ring", { name: "Classic crystal ring", price: 299 }],
  ["charm-bracelet", { name: "Layered charm bracelet", price: 349 }],
  ["ruby-choker-set", { name: "Festive ruby-tone choker set", price: 1199 }],
  ["gold-hoops", { name: "Everyday gold hoops", price: 199 }],
  ["gold-anklet-pair", { name: "Minimal gold anklet pair", price: 279 }]
]);

const STATIC_ASSETS = new Map([
  ["/styles.css", { file: "styles.css", contentType: "text/css; charset=utf-8" }],
  ["/admin.css", { file: "admin.css", contentType: "text/css; charset=utf-8" }],
  ["/app.js", { file: "app.js", contentType: "text/javascript; charset=utf-8" }],
  ["/hero-particles.js", { file: "hero-particles.js", contentType: "text/javascript; charset=utf-8" }],
  ["/admin.js", { file: "admin.js", contentType: "text/javascript; charset=utf-8" }],
  ["/supabase-client.js", { file: "supabase-client.js", contentType: "text/javascript; charset=utf-8" }]
]);

const HTML_PAGES = new Map([
  ["/", "index.html"],
  ["/index.html", "index.html"],
  ["/admin", "admin.html"],
  ["/admin/", "admin.html"],
  ["/admin.html", "admin.html"]
]);

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function sendJson(response, status, value) {
  const body = JSON.stringify(value);
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer"
  });
  response.end(body);
}

async function sendHtmlFile(response, status, filename) {
  const safePath = path.resolve(__dirname, filename);
  if (!safePath.startsWith(__dirname + path.sep)) {
    throw new HttpError(403, "Forbidden");
  }
  const page = await fs.readFile(safePath);
  response.writeHead(status, {
    "Content-Type": "text/html; charset=utf-8",
    "Content-Length": page.length,
    "Cache-Control": "no-cache",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer"
  });
  response.end(page);
}

async function readJsonBody(request) {
  let size = 0;
  const chunks = [];

  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      throw new HttpError(413, "Request payload is too large.");
    }
    chunks.push(chunk);
  }

  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(400, "Request body must be valid JSON.");
  }
}

function readText(value, label, minLength, maxLength) {
  if (typeof value !== "string") {
    throw new HttpError(400, `${label} is required.`);
  }

  const text = value.trim().replace(/\s+/g, " ");
  if (text.length < minLength || text.length > maxLength) {
    throw new HttpError(400, `${label} must be between ${minLength} and ${maxLength} characters.`);
  }
  return text;
}

function createOrder(payload) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new HttpError(400, "Order details are required.");
  }
  if (payload.paymentMethod !== "cod") {
    throw new HttpError(400, "Only Cash on Delivery is available.");
  }

  const customerInput = payload.customer;
  if (!customerInput || typeof customerInput !== "object" || Array.isArray(customerInput)) {
    throw new HttpError(400, "Delivery details are required.");
  }

  const customer = {
    name: readText(customerInput.name, "Name", 2, 80),
    phone: readText(customerInput.phone, "Phone number", 10, 16),
    address: readText(customerInput.address, "Address", 10, 300),
    city: readText(customerInput.city, "City", 2, 60),
    state: readText(customerInput.state, "State", 2, 60),
    pincode: readText(customerInput.pincode, "PIN code", 6, 6)
  };

  let phoneDigits = customer.phone.replace(/\D/g, "");
  if (phoneDigits.length === 12 && phoneDigits.startsWith("91")) {
    phoneDigits = phoneDigits.slice(2);
  }
  if (!/^[6-9]\d{9}$/.test(phoneDigits)) {
    throw new HttpError(400, "Enter a valid 10-digit Indian mobile number.");
  }
  if (!/^\d{6}$/.test(customer.pincode)) {
    throw new HttpError(400, "Enter a valid 6-digit PIN code.");
  }
  customer.phone = `+91${phoneDigits}`;

  if (!Array.isArray(payload.items) || payload.items.length < 1 || payload.items.length > 20) {
    throw new HttpError(400, "Choose at least one product to order.");
  }

  const resolvedItems = new Map();
  for (const item of payload.items) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new HttpError(400, "An order item is invalid.");
    }
    if (typeof item.id !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(item.id)) {
      throw new HttpError(400, "An order item ID is invalid.");
    }
    if (!Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 10) {
      throw new HttpError(400, "Each product quantity must be between 1 and 10.");
    }

    const staticProduct = PRODUCTS.get(item.id);
    let name;
    let unitPrice;
    if (staticProduct) {
      name = staticProduct.name;
      unitPrice = staticProduct.price;
    } else if (
      typeof item.name === "string" &&
      item.name.trim().length >= 1 &&
      item.name.trim().length <= 80 &&
      typeof item.unitPrice === "number" &&
      Number.isFinite(item.unitPrice) &&
      item.unitPrice > 0 &&
      item.unitPrice <= 1000000
    ) {
      name = item.name.trim();
      unitPrice = item.unitPrice;
    } else {
      throw new HttpError(400, "An order contains an unknown product.");
    }

    const existing = resolvedItems.get(item.id);
    const nextQty = (existing ? existing.quantity : 0) + item.quantity;
    if (nextQty > 10) {
      throw new HttpError(400, "You can order up to 10 of each product.");
    }
    resolvedItems.set(item.id, { id: item.id, name, unitPrice, quantity: nextQty });
  }

  const items = Array.from(resolvedItems.values());
  const total = items.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0);
  const orderId = typeof payload.orderId === "string" && /^[a-zA-Z0-9_-]{4,128}$/.test(payload.orderId)
    ? payload.orderId
    : randomUUID();
  const orderNumber = typeof payload.orderNumber === "string" && /^[a-zA-Z0-9_-]{4,40}$/.test(payload.orderNumber)
    ? payload.orderNumber
    : orderId;

  return {
    orderId,
    orderNumber,
    createdAt: new Date().toISOString(),
    status: "placed",
    paymentMethod: "Cash on Delivery",
    customer,
    items,
    total
  };
}

async function readRawBody(request, maxBytes) {
  let size = 0;
  const chunks = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > maxBytes) {
      throw new HttpError(413, `Photos must be smaller than ${Math.round(maxBytes / 1024 / 1024)} MB.`);
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function sniffImageType(buffer) {
  if (buffer.length > 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "jpg";
  if (buffer.length > 8 && buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (buffer.length > 12 && buffer.toString("ascii", 0, 4) === "RIFF" && buffer.toString("ascii", 8, 12) === "WEBP") return "webp";
  return null;
}

/**
 * Confirms the request comes from a signed-in store administrator.
 * The Supabase access token is checked with Supabase Auth, and admin status comes from
 * the database's is_admin() function called with the caller's own token, so the same rules apply.
 */
async function requireAdmin(request) {
  const header = request.headers.authorization || "";
  const match = /^Bearer ([A-Za-z0-9._-]{20,4096})$/.exec(header);
  if (!match) throw new HttpError(401, "Sign in as an administrator to upload photos.");
  if (!SUPABASE_ANON_KEY) throw new HttpError(503, "The store server is missing SUPABASE_ANON_KEY in .env.");
  const accessToken = match[1];
  const headers = { apikey: SUPABASE_ANON_KEY, Authorization: `Bearer ${accessToken}` };

  const lookup = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers });
  if (!lookup.ok) throw new HttpError(401, "Your session has expired. Sign in again.");
  const account = await lookup.json();
  if (!account?.id || !account.email_confirmed_at) {
    throw new HttpError(403, "A verified administrator account is required.");
  }
  const check = await fetch(`${SUPABASE_URL}/rest/v1/rpc/is_admin`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: "{}"
  });
  if (!check.ok || (await check.json()) !== true) {
    throw new HttpError(403, "Only store administrators can upload photos.");
  }
  return account;
}

async function appendJsonLine(filePath, record) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.appendFile(filePath, `${JSON.stringify(record)}\n`, {
    encoding: "utf8",
    mode: 0o600,
    flag: "a"
  });
}

async function sendOrderNotification(order) {
  if (!mailer) {
    throw new Error("SMTP settings are missing. Configure the local .env file.");
  }

  const itemLines = order.items.map(item =>
    `- ${item.name}: ${item.quantity} x ₹${item.unitPrice} = ₹${item.quantity * item.unitPrice}`
  );
  const { customer } = order;
  const text = [
    "New jwelforyou Cash on Delivery order",
    "",
    `Order Number: ${order.orderNumber}`,
    `Order ID: ${order.orderId}`,
    `Placed: ${order.createdAt}`,
    `Status: ${order.status}`,
    `Payment: ${order.paymentMethod}`,
    "",
    "Customer and delivery details",
    `Name: ${customer.name}`,
    `Phone: ${customer.phone}`,
    `Address: ${customer.address}`,
    `City: ${customer.city}`,
    `State: ${customer.state}`,
    `PIN code: ${customer.pincode}`,
    "",
    "Items",
    ...itemLines,
    "",
    `Total: ₹${order.total}`
  ].join("\n");

  await mailer.sendMail({
    from: SMTP_USER,
    to: ORDER_EMAIL_TO,
    subject: `jwelforyou order ${order.orderNumber}`,
    text
  });
}

const server = http.createServer(async (request, response) => {
  const requestUrl = new URL(request.url, "http://localhost");

  if (requestUrl.pathname === "/supabase-config.json" && request.method === "GET") {
    // The anon key is public by design; row-level security in the database protects the data.
    sendJson(response, 200, { url: SUPABASE_URL, anonKey: SUPABASE_ANON_KEY });
    return;
  }

  if (requestUrl.pathname === "/api/health" && request.method === "GET") {
    sendJson(response, 200, { status: "ok" });
    return;
  }

  if (requestUrl.pathname === "/api/orders") {
    if (request.method !== "POST") {
      response.setHeader("Allow", "POST");
      sendJson(response, 405, { error: "Use POST to submit an order." });
      return;
    }

    try {
      const contentType = request.headers["content-type"] || "";
      if (!contentType.toLowerCase().startsWith("application/json")) {
        throw new HttpError(415, "Send order details as JSON.");
      }
      const order = createOrder(await readJsonBody(request));
      await appendJsonLine(ORDERS_FILE, order);
      let emailSent = false;
      try {
        await sendOrderNotification(order);
        emailSent = true;
        console.log(`Order notification emailed for ${order.orderId}.`);
      } catch (error) {
        const message = error instanceof Error ? error.message : "Unknown email error";
        console.error(`Email notification failed for ${order.orderId}: ${message}`);
      }
      sendJson(response, 201, {
        orderId: order.orderId,
        orderNumber: order.orderNumber,
        status: order.status,
        paymentMethod: "Cash on Delivery",
        total: order.total,
        emailSent
      });
    } catch (error) {
      if (error instanceof HttpError) {
        sendJson(response, error.status, { error: error.message });
      } else {
        console.error("Could not save an order:", error);
        sendJson(response, 500, { error: "The order could not be saved. Please try again." });
      }
    }
    return;
  }

  if (requestUrl.pathname === "/api/uploads") {
    if (request.method !== "POST") {
      response.setHeader("Allow", "POST");
      sendJson(response, 405, { error: "Use POST to upload a photo." });
      return;
    }
    try {
      const contentType = String(request.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
      if (!UPLOAD_TYPES[contentType]) {
        throw new HttpError(415, "Upload a JPG, PNG or WebP photo.");
      }
      const declaredLength = Number(request.headers["content-length"] || 0);
      if (declaredLength > MAX_UPLOAD_BYTES) {
        throw new HttpError(413, "Photos must be smaller than 5 MB.");
      }
      const account = await requireAdmin(request);
      const body = await readRawBody(request, MAX_UPLOAD_BYTES);
      const ext = sniffImageType(body);
      if (!ext) throw new HttpError(415, "That file is not a valid JPG, PNG or WebP photo.");

      const fileName = `${randomUUID()}.${ext}`;
      await fs.mkdir(UPLOADS_DIR, { recursive: true });
      await fs.writeFile(path.join(UPLOADS_DIR, fileName), body, { flag: "wx" });
      console.log(`Photo uploaded by ${account.email}: ${fileName} (${body.length} bytes)`);
      sendJson(response, 201, { url: `/uploads/${fileName}` });
    } catch (error) {
      if (error instanceof HttpError) {
        sendJson(response, error.status, { error: error.message });
      } else {
        console.error("Could not save upload:", error);
        sendJson(response, 500, { error: "The photo could not be saved. Please try again." });
      }
    }
    return;
  }

  const uploadMatch = UPLOAD_PATH_PATTERN.exec(requestUrl.pathname);
  if (uploadMatch && request.method === "GET") {
    try {
      const content = await fs.readFile(path.join(UPLOADS_DIR, `${uploadMatch[1]}.${uploadMatch[2]}`));
      response.writeHead(200, {
        "Content-Type": UPLOAD_CONTENT_TYPES[uploadMatch[2]],
        "Content-Length": content.length,
        "Cache-Control": "public, max-age=31536000, immutable",
        "X-Content-Type-Options": "nosniff"
      });
      response.end(content);
    } catch {
      sendJson(response, 404, { error: "Photo not found." });
    }
    return;
  }

  if (requestUrl.pathname === "/api/subscribers") {
    if (request.method !== "POST") {
      response.setHeader("Allow", "POST");
      sendJson(response, 405, { error: "Use POST to subscribe." });
      return;
    }

    try {
      const contentType = request.headers["content-type"] || "";
      if (!contentType.toLowerCase().startsWith("application/json")) {
        throw new HttpError(415, "Send subscriber details as JSON.");
      }
      const payload = await readJsonBody(request);
      const email = readText(payload?.email, "Email address", 3, 254).toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        throw new HttpError(400, "Enter a valid email address.");
      }
      await appendJsonLine(SUBSCRIBERS_FILE, {
        email,
        subscribedAt: new Date().toISOString()
      });
      sendJson(response, 201, { subscribed: true });
    } catch (error) {
      if (error instanceof HttpError) {
        sendJson(response, error.status, { error: error.message });
      } else {
        console.error("Could not save subscriber:", error);
        sendJson(response, 500, { error: "Could not save subscription." });
      }
    }
    return;
  }

  const asset = STATIC_ASSETS.get(requestUrl.pathname);
  if (asset && request.method === "GET") {
    try {
      const safePath = path.resolve(__dirname, asset.file);
      if (!safePath.startsWith(__dirname + path.sep)) {
        sendJson(response, 403, { error: "Forbidden." });
        return;
      }
      const content = await fs.readFile(safePath);
      response.writeHead(200, {
        "Content-Type": asset.contentType,
        "Content-Length": content.length,
        "Cache-Control": "no-cache",
        "X-Content-Type-Options": "nosniff"
      });
      response.end(content);
    } catch (error) {
      console.error(`Could not serve ${asset.file}:`, error);
      sendJson(response, 500, { error: "A storefront asset could not be loaded." });
    }
    return;
  }

  const pageFile = HTML_PAGES.get(requestUrl.pathname);
  if (pageFile && request.method === "GET") {
    try {
      await sendHtmlFile(response, 200, pageFile);
    } catch (error) {
      console.error(`Could not serve ${pageFile}:`, error);
      sendJson(response, 500, { error: "The page could not be loaded." });
    }
    return;
  }

  if (requestUrl.pathname.startsWith("/api/") || request.method !== "GET") {
    sendJson(response, 404, { error: "Not found." });
    return;
  }

  try {
    await sendHtmlFile(response, 404, "404.html");
  } catch (error) {
    console.error("Could not serve custom 404 page:", error);
    sendJson(response, 404, { error: "Page not found." });
  }
});

server.on("error", error => {
  console.error("Order server failed to start:", error);
  process.exitCode = 1;
});

if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) {
  console.error("PORT must be a whole number between 1 and 65535.");
  process.exitCode = 1;
} else {
  server.listen(PORT, HOST, () => {
    console.log(`jwelforyou is running at http://${HOST}:${PORT}`);
    console.log(`Orders are saved privately to ${ORDERS_FILE}`);
    if (!mailer) console.warn("Email is not configured; orders will be saved without sending notifications.");
    if (!SUPABASE_ANON_KEY) console.warn("SUPABASE_ANON_KEY is not set in .env; sign-in and the database will not work.");
  });
}
