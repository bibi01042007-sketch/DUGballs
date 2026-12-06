# Football Match Hub Firestore Security Specification (Phase 0)

## 1. Core Data Invariants
1. **Default Deny**: All unmatched paths under `/databases/{database}/documents` are denied.
2. **PII Isolation**: User email and phone are isolated in `/users/{userId}/private/{docId}` (readable/writable only by `isOwner(userId)` or `isAdmin()`). Team contact info is isolated in `/teams/{teamId}/private/{docId}` (readable only to signed-in users, writable only by team `ownerId` or `isAdmin()`).
3. **Zero Client Financial Tampering**: `/wallets/{userId}`, `/wallet_transactions/{txId}`, `/transactions/{txId}`, `/payments/{paymentId}`, `/wallet_orders/{orderCode}`, `/wallet_adjustments/{adjustmentId}`, and `/withdrawals/{withdrawalId}` forbid ALL client `create`, `update`, and `delete` writes. Only backend Admin SDK transitions them inside atomic transactions.
4. **Role & Ban Escalation Prevention**: Users cannot self-assign `role == 'ADMIN'`, set `isBanned: false` when banned, or alter `walletBalance` via `/users/{userId}`.
5. **Slot Integrity & Application Ownership**: A player may only submit `match_applications` for an existing `open` match with `playerUid == request.auth.uid`, `status == 'pending'`, and `paymentStatus == 'unpaid'`. Approval (`approved`), slot incrementing, and `paid` status are enforced atomically on the server.
6. **Admin Settings Lock**: `/admin_settings/{settingId}` is readable for transparent fee calculation before checkout, and writable strictly by `isAdmin()`.
7. **Strict Query Enforcement**: Every `allow list` rule explicitly evaluates `resource.data` (e.g., `existing().isPublic == true`, `existing().playerUid == request.auth.uid`, `existing().ownerId == request.auth.uid`, or `isAdmin()`).
8. **Shop Integrity**: `/shop_products/{productId}` allows verified sellers to manage their own listings (`sellerUid == request.auth.uid`), while `/shop_orders/{orderId}` forbids all client writes so purchases and wallet deductions occur strictly on the server.
9. **Tactical Lineup Ownership**: `/match_lineup_slots/{slotId}` is modifiable only by the organizing Team Owner (`ownerId == request.auth.uid`) or Admin, except the assigned player (`playerUid == request.auth.uid`) may only update `confirmed` and `updatedAt`.
10. **Measurer-Only Combine Stats**: `/player_combines/{userId}` forbids all client writes; only Team Owners and Admins (Measurers) can update official Combine metrics via server-side authorization.
11. **Combine Session & Registration Integrity**: `/combine_sessions/{sessionId}` allows only verified `TEAM_OWNER` or `ADMIN` accounts to create/update their own sessions without tampering `registeredCount`, while `/combine_registrations/{regId}` forbids all client writes so registration counts, duplicate checks, and Measurer scoring sync occur atomically on the server.
12. **Paid Team Creation & Paid Team Membership**: `/teams/{teamId}` `create` and `/teams/{teamId}/members/{memberId}` `create`/`update` forbid all client writes so creating a team strictly deducts `teamCreationFee` and joining a team strictly deducts `joinFee` via atomic backend transactions.
13. **Admin-Approved Team Dissolution (No Refund)**: `/teams/{teamId}` forbids client deletion by non-admins and forbids owners from modifying `status`/`cancelReason`; `/team_cancellation_requests/{requestId}` forbids all client writes so requesting and approving team dissolution with a required reason and zero refund occur strictly on the server.

## 2. Dirty Dozen Adversarial Payloads (Expected: PERMISSION_DENIED)
1. **Privilege Escalation**: Player A updates `/users/userA` with `role: "ADMIN"`.
2. **Self-Unban Attack**: Banned Player A updates `/users/userA` with `isBanned: false`.
3. **Wallet Balance Tampering**: Player A writes `/wallets/userA` or `/users/userA` with `walletBalance: 99999999`.
4. **Fake Payment Injection**: Player A creates `/payments/pay-fake` with `status: "paid"`.
5. **Cross-User PII Leak**: User A reads `/users/userB/private/info`.
6. **Spoofed Admin Email**: Unverified account with admin email tries updating `/admin_settings/platform`.
7. **Ghost Field Injection**: User A creates `/teams/t1` with undeclared field `isVerified: true`.
8. **Application Self-Approval**: Player A updates `/match_applications/app1` with `status: "approved"` or `paymentStatus: "paid"`.
9. **ID Poisoning**: Attacker creates `/matches/` with ID `../hack` or > 128 chars.
10. **Client Timestamp Forgery**: Payload passes `createdAt: "2020-01-01"` instead of `request.time`.
11. **Withdrawal Spoofing**: Team Owner creates `/withdrawals/w1` directly in Firestore with `status: "paid"`.
12. **Webhook Deduplication Tampering**: Any user reads or deletes `/payos_webhook_events/123456`.
13. **Client Combine Registration Tampering**: Player A writes `/combine_registrations/reg1` directly with `status: "measured"`.
14. **Self-Rated Combine Injection**: Player A writes `/player_combines/userA` directly with `overall: 99`.
15. **Free Team Creation Bypass**: Team Owner writes `/teams/t-free` directly in Firestore to bypass the `teamCreationFee`.
16. **Free Team Join Bypass**: Player A writes `/teams/t1/members/userA` directly in Firestore to bypass `joinFee`.
17. **Self-Approve Team Cancellation**: Team Owner writes `/team_cancellation_requests/req1` with `status: "approved"` or updates `/teams/t1` with `status: "cancelled"` directly in Firestore.
18. **Unapproved Team Deletion**: Team Owner calls `delete` on `/teams/t1` directly in Firestore to bypass the reason and Admin approval workflow.

