# Firestore Security Specification (`jwelforyou`)

## 1. Data Invariants
1. **Product Integrity**: Only verified administrators can create, update, or delete `/products/{productId}` records. Inactive products cannot be listed or read by non-admin users.
2. **PII & Role Isolation**: User profiles (`/users/{userId}`) contain PII (`email`, `name`) and are readable only by the profile owner or an admin. Self-registration forces `role == 'customer'` and `status == 'active'`; users cannot escalate `role` or un-suspend themselves.
3. **Trusted Admin Grants**: Admin privileges come exclusively from the verified bootstrap email (`bhavnasarile007@gmail.com`) or an existing `/admins/{uid}` document. Tokens without `email_verified == true` are rejected.
4. **Order Ownership & Immutability**: Orders (`/orders/{orderId}`) must bind `userId == request.auth.uid`, `status == 'placed'`, `stockDeducted == false`, and server timestamps (`request.time`). Customers cannot mutate order totals, customer addresses after creation, or status beyond cancelling a `placed` order.
5. **Order Line-Item Master Gate**: `/orders/{orderId}/items/{itemId}` enforces relational sync (`get` / `getAfter`) with its parent order so only the order owner or an admin can read items, and only the order owner can create them atomically.
6. **Settings & Subscribers**: Store settings (`/settings/{settingId}`) are readable by ID for storefront configuration and writable only by admins. Newsletter subscribers (`/subscribers/{subscriberId}`) cannot be listed by non-admins.

## 2. The "Dirty Dozen" Attack Payloads
1. **Shadow Update on Product**: `{ name: "Ring", ..., isFeaturedHack: true }` — rejected by `hasOnly(...)`.
2. **Unverified Admin Email Spoof**: Token with `email: "bhavnasarile007@gmail.com"` and `email_verified: false` — rejected by `isVerifiedUser()`.
3. **Self-Role Escalation on Registration**: `POST /users/{uid}` with `{ role: "admin", status: "active" }` by non-admin — rejected by `role == 'customer'`.
4. **Profile Update Role Tampering**: `PATCH /users/{uid}` changing `role` from `"customer"` to `"admin"` — rejected by `affectedKeys().hasOnly(['name', 'photoURL', 'updatedAt'])` and `incoming().role == existing().role`.
5. **Other User PII Scraping**: `LIST /users` or `GET /users/{otherUid}` by a customer — rejected by `isAdmin()` / `request.auth.uid == userId`.
6. **Order Identity Spoofing**: `CREATE /orders/{id}` with `userId: "victim-uid"` — rejected by `incoming().userId == request.auth.uid`.
7. **Order Status Shortcutting**: `CREATE /orders/{id}` with `status: "delivered"` or `stockDeducted: true` — rejected by `incoming().status == 'placed'` and `incoming().stockDeducted == false`.
8. **Post-Confirmation Customer Tampering**: `UPDATE /orders/{id}` by owner changing `total: 1` or cancelling after `status == 'shipped'` — rejected by `existing().status == 'placed'` and `affectedKeys().hasOnly(['status', 'updatedAt'])`.
9. **Resource Poisoning / Oversized ID**: `CREATE /products/<1500-char-id>` — rejected by `isValidId()` (`<= 128` chars, `^[a-zA-Z0-9_-]+$`).
10. **Client Timestamp Forgery**: `CREATE /orders/{id}` with backdated `createdAt` — rejected by `incoming().createdAt == request.time`.
11. **Orphaned Order Item Injection**: `CREATE /orders/nonexistent/items/i1` — rejected by parent order `exists` / `getAfter` Master Gate.
12. **Suspended Account Order Bypass**: `CREATE /orders/{id}` when `/users/{uid}.status == 'suspended'` — rejected by `isActiveUser()`.
