# Security Specification: Control Pickers Firestore Rules

## 1. Data Invariants
1. Every document lives strictly under `/users/{userId}/...` and is readable/writable **only** by the verified authenticated owner (`request.auth != null && request.auth.token.email_verified == true && request.auth.uid == userId`).
2. Default catch-all denies all reads and writes (`match /{document=**} { allow read, write: if false; }`).
3. Every document ID (`userId`, `orderSyncId`, `dateIso`, `bonusSyncId`) must match `^[a-zA-Z0-9_\-]+$` and be at most 128 chars.
4. `settings` subcollection only permits the single document `tariff_config`.
5. `daily_notes/{dateIso}` and `manual_holidays/{dateIso}` require `incoming().dateIso == dateIso` on create and `incoming().dateIso == existing().dateIso` on update.
6. `orders`, `bonuses`, `wallet_movements`, and `received_payments` require `createdAt == request.time` on create and `incoming().createdAt == existing().createdAt` (immutable) on update.
7. `wallet_movements` enforces `amountClp >= 1` for `INGRESO`/`RETIRO`, signed `int` for `AJUSTE`, optional `linkedPaymentSyncId` (1..128), `0 <= discountClp, netAmountClp <= amountClp` when `type == 'RETIRO'`, and optional withdrawal tracking fields (`withdrawalStatus` in `['EN_CAMINO', 'RECIBIDO']`, `receivedAmountClp >= 0`, signed `receivedDifferenceClp`, `receivedAtMillis >= 0`, signed `deliveryDurationMillis`).
8. `received_payments` enforces `amountClp >= 1`, `yyyy-MM-dd` `dateIso`, and `note` <= 300 chars.
9. All mutations require `updatedAt == request.time` and enforce exact allowed field keys (`keys().hasAll(...) && keys().hasOnly(...)` on create; `affectedKeys().hasOnly(...)` on update).

## 2. Dirty Dozen Payloads (Must All Return PERMISSION_DENIED)
1. **Cross-user read/write**: User `uid_A` attempts to read or write `/users/uid_B/orders/ord-1`.
2. **Unverified email write**: Authenticated user with `email_verified: false` attempts to create `/users/uid_A/orders/ord-1`.
3. **ID poisoning**: Creating `/users/uid_A/orders/bad$id..` or 200-character ID.
4. **Shadow/ghost field injection**: Creating an order with an extra field `isAdmin: true` or `shadowRole: "super"`.
5. **Client timestamp forgery**: Creating an order with `createdAt` or `updatedAt` set to a past timestamp instead of `request.time`.
6. **Immutable `createdAt` overwrite**: Updating an order while modifying `createdAt`.
7. **Invalid SKU bounds**: Creating an order with `skuCount: 0` or `skuCount: 100001`.
8. **Invalid shift enum**: Creating an order with `shift: "NIGHT"`.
9. **Oversized note payload**: Creating a daily note with `note` > 2000 characters.
10. **Mismatched `dateIso` in daily_notes**: Creating `/users/uid_A/daily_notes/2026-11-29` with `dateIso: "2026-11-28"`.
11. **Arbitrary settings document**: Writing `/users/uid_A/settings/billing_override` instead of `tariff_config`.
12. **Invalid paymentPeriodType / retentionPercent**: Updating `tariff_config` with `retentionPercent: 150` or `paymentPeriodType: "DAILY"`.
