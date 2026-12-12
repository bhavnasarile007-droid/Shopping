# jwelforyou

## Run locally

Install Node.js 20.6 or newer. In PowerShell, install the mailer, create your local settings file, and start the server:

```powershell
npm.cmd install
Copy-Item .env.example .env
npm.cmd start
```

Before starting the server, edit `.env` and replace `SMTP_PASS` with a Gmail App Password. Enable 2-Step Verification on the sending Gmail account, then create an App Password in Google Account security settings. Never share the App Password in chat or commit `.env`. The recipient is set to `naruto.kuuunnnn@gmail.com`.

Then open `http://localhost:3000`. Keep the server running while placing orders. Opening `index.html` directly as a file will not connect to the order API.

The page markup is in `index.html`; its styling and browser interactions are kept in `styles.css` and `app.js`.

## Checkout

Customers can add jewellery to the bag, enter a delivery name, Indian mobile number, street address, city, state, and PIN code, then place an order using Cash on Delivery. The server validates product IDs, quantities, delivery details, and the COD payment method. Prices are calculated on the server rather than trusted from the browser.

Orders are appended to `data/orders.jsonl` on the server machine and emailed to the configured recipient with the order ID, customer name, phone, full delivery address, products, quantities, prices, total, and payment method. Each order contains personal delivery information; keep the file and email private. Orders are still saved if email delivery fails, and the server logs the notification error.

The server binds to `127.0.0.1` by default, so it is only available on the same computer. Letting customers order over the internet requires deployment to a secured host with HTTPS and protected, durable order storage. This small demo backend is not configured for production hosting.
Hello 
