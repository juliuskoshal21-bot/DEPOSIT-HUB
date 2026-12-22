# Deposit Hub Security Specification

## 1. Data Invariants
1. **Deposit-Only Ledger**: No withdrawal collection, endpoint, or negative `amountKes` is permitted anywhere in the schema or rules.
2. **Server-Verified Settlement**: Deposits must be created with `status: "pending"` and `receiptIssued: false`. Transition to `status: "verified"` requires a non-empty `serverSignature` (>= 32 chars) and `gatewayReceiptNumber`.
3. **Immutable Financial History**: `deposits`, `auditLogs`, `refundRequests`, and `supportTickets` deny client `delete` operations. `auditLogs` also deny all `update` operations.
4. **Role & Privilege Isolation**: Users cannot set `role: "admin"` or mutate `status: "suspended"`. Only verified administrator email (`juliuskoshal21@gmail.com`) or UID present in `/admins/{uid}` satisfies `isAdmin()`.
5. **PII Isolation**: `/users/{userId}` restricts `get` to `isOwner(userId) || isAdmin()`, and `list` to `isAdmin()`. Encrypted TOTP secrets under `/users/{userId}/security/totp` are strictly owner-only.
6. **Mandatory Pre-Deposit Policy Acknowledgement**: Every deposit requires `policyAcknowledged == true`.
7. **Refund Scoping**: A `refundRequest` can only be created for an existing `depositId` owned by `request.auth.uid`.

## 2. Adversarial Test Scenarios (Expected: PERMISSION_DENIED)
1. **Self-Assigned Admin**: Creating `/users/{uid}` with `role: "admin"` as a non-admin email.
2. **Negative Deposit / Withdrawal Attempt**: Creating `/deposits/{id}` with `amountKes: -500`.
3. **Fake Verified Deposit on Create**: Creating `/deposits/{id}` directly with `status: "verified"`.
4. **Shadow Field Injection**: Updating `/deposits/{id}` with an unexpected `isWithdrawalApproved: true` field.
5. **Unverified Admin Spoof**: Calling `isAdmin()` check with `email: "juliuskoshal21@gmail.com"` and `email_verified: false`.
6. **Cross-User Deposit Read**: Reading another user's `/deposits/{id}` without `isAdmin()`.
7. **Cross-User PII Read**: Reading `/users/{otherUid}` or `/users/{otherUid}/security/totp`.
8. **Blanket List Query**: Listing `/deposits` without filtering by `userId == request.auth.uid` as a non-admin.
9. **Audit Log Tampering**: Updating or deleting an entry in `/auditLogs/{id}`.
10. **Orphaned Refund Request**: Creating `/refundRequests/{id}` referencing a nonexistent or another user's `depositId`.
11. **Ledger Deletion**: Attempting `delete` on `/deposits/{id}`.
12. **Amount Tampering After Creation**: Updating `amountKes` on an existing `/deposits/{id}`.
