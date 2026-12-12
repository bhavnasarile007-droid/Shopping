"use strict";
require ("dotenv").config();
const http = require("node:http");
const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const nodemailer = require("nodemailer");

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || "127.0.0.1";
const MAX_BODY_BYTES = 16 * 1024;
const ORDERS_FILE = process.env.SHOPORA_ORDERS_FILE || path.join(__dirname, "data", "orders.jsonl");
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
  ["/app.js", { file: "app.js", contentType: "text/javascript; charset=utf-8" }]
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

async function readJsonBody(request) {
  let size = 0;
  const chunks = [];

  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      throw new HttpError(413, "Order details are too large.");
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

  const quantities = new Map();
  for (const item of payload.items) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      throw new HttpError(400, "An order item is invalid.");
    }
    const product = PRODUCTS.get(item.id);
    if (!product) {
      throw new HttpError(400, "An order contains an unknown product.");
    }
    if (!Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 10) {
      throw new HttpError(400, "Each product quantity must be between 1 and 10.");
    }

    const quantity = (quantities.get(item.id) || 0) + item.quantity;
    if (quantity > 10) {
      throw new HttpError(400, "You can order up to 10 of each product.");
    }
    quantities.set(item.id, quantity);
  }

  const items = Array.from(quantities, ([id, quantity]) => {
    const product = PRODUCTS.get(id);
    return { id, name: product.name, unitPrice: product.price, quantity };
  });
  const total = items.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0);

  return {
    orderId: randomUUID(),
    createdAt: new Date().toISOString(),
    status: "placed",
    paymentMethod: "Cash on Delivery",
    customer,
    items,
    total
  };
}

async function saveOrder(order) {
  await fs.mkdir(path.dirname(ORDERS_FILE), { recursive: true });
  await fs.appendFile(ORDERS_FILE, `${JSON.stringify(order)}\n`, {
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
    subject: `jwelforyou order ${order.orderId}`,
    text
  });
}

const server = http.createServer(async (request, response) => {
  const requestUrl = new URL(request.url, "http://localhost");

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
      await saveOrder(order);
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

  const asset = STATIC_ASSETS.get(requestUrl.pathname);
  if (asset && request.method === "GET") {
    try {
      const content = await fs.readFile(path.join(__dirname, asset.file));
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

  if ((requestUrl.pathname === "/" || requestUrl.pathname === "/index.html") && request.method === "GET") {
    try {
      const page = await fs.readFile(path.join(__dirname, "index.html"));
      response.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Length": page.length,
        "Cache-Control": "no-cache",
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer"
      });
      response.end(page);
    } catch (error) {
      console.error("Could not serve the storefront:", error);
      sendJson(response, 500, { error: "The storefront could not be loaded." });
    }
    return;
  }

  sendJson(response, 404, { error: "Not found." });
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
  });
}
