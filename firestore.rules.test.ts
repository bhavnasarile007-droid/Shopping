// Verification specification for Firestore security rules (Dirty Dozen invariants)
// Run in Firebase Emulator Suite when configured with @firebase/rules-unit-testing.

export const DIRTY_DOZEN_CASES = [
  {
    name: "1. Shadow update on product rejected",
    collection: "products",
    operation: "create",
    expected: "PERMISSION_DENIED"
  },
  {
    name: "2. Unverified admin email spoof rejected",
    collection: "products",
    operation: "create",
    auth: { uid: "spoof", email: "bhavnasarile007@gmail.com", email_verified: false },
    expected: "PERMISSION_DENIED"
  },
  {
    name: "3. Self-role escalation on user profile create rejected",
    collection: "users",
    operation: "create",
    payload: { role: "admin", status: "active" },
    expected: "PERMISSION_DENIED"
  },
  {
    name: "4. Customer role/status update on own profile rejected",
    collection: "users",
    operation: "update",
    payload: { role: "admin" },
    expected: "PERMISSION_DENIED"
  },
  {
    name: "5. Customer listing all users (PII scrape) rejected",
    collection: "users",
    operation: "list",
    expected: "PERMISSION_DENIED"
  },
  {
    name: "6. Order userId spoofing rejected",
    collection: "orders",
    operation: "create",
    payload: { userId: "other-user" },
    expected: "PERMISSION_DENIED"
  },
  {
    name: "7. Order status shortcutting on create rejected",
    collection: "orders",
    operation: "create",
    payload: { status: "delivered", stockDeducted: true },
    expected: "PERMISSION_DENIED"
  },
  {
    name: "8. Customer modifying order total or shipped status rejected",
    collection: "orders",
    operation: "update",
    payload: { total: 1 },
    expected: "PERMISSION_DENIED"
  },
  {
    name: "9. Oversized document ID rejected by isValidId",
    collection: "products",
    operation: "create",
    docIdLength: 200,
    expected: "PERMISSION_DENIED"
  },
  {
    name: "10. Forged client timestamp rejected by request.time check",
    collection: "orders",
    operation: "create",
    payload: { createdAt: "2020-01-01T00:00:00Z" },
    expected: "PERMISSION_DENIED"
  },
  {
    name: "11. Orphaned order item without parent order rejected",
    collection: "orders/missing-order/items",
    operation: "create",
    expected: "PERMISSION_DENIED"
  },
  {
    name: "12. Suspended user placing an order rejected",
    collection: "orders",
    operation: "create",
    userStatus: "suspended",
    expected: "PERMISSION_DENIED"
  }
];
