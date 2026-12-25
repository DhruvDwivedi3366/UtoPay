# Security Specification — U2Pay Wallet

## Data Invariants
1. A `UserWallet` document at `/users/{userId}` can only be read or updated by the verified Google account owner (`request.auth.uid == userId && request.auth.token.email_verified == true`).
2. Every newly created wallet starts strictly at `balance: 0` with `createdAt == request.time` and immutable `uid`, `email`, and `handle`.
3. Every receipt under `/users/{userId}/receipts/{receiptId}` belongs strictly to the parent wallet owner (`ownerId == userId == request.auth.uid`) and cannot be deleted. Only `Pending` receipts may transition once to `Completed` or `Failed`.
4. Every payment request under `/users/{userId}/requests/{requestId}` starts as `pending`, cannot change `amount`/`ownerId`/`direction`, and cannot be updated once `paid` or `declined`.
5. No user can list `/users` globally (PII protection) or read another user's receipts/requests.
6. `/phoneDirectory/{phoneKey}` allows exact `get` lookups by verified users only (`allow list: if false`) and restricts writes strictly to the matching `uid == request.auth.uid`.
7. `/users/{userId}/security/pin` stores only a salted PBKDF2-HMAC-SHA256 hash (`pinSalt` + `pinHash`) readable and writable strictly by `isOwner(userId)` (`allow list, delete: if false`).

## Dirty Dozen Adversarial Payloads
1. **Unverified email spoof**: `users/uid1` write where `request.auth.token.email_verified == false` -> DENIED.
2. **Non-zero initial balance**: `users/uid1` create with `{ balance: 50000 }` -> DENIED.
3. **Cross-user wallet read**: `users/uid2` get by `uid1` -> DENIED.
4. **Global user listing**: `list /users` -> DENIED.
5. **Shadow ghost field**: `users/uid1` create with `{ ..., isAdmin: true }` -> DENIED by `hasOnly`.
6. **Client-forged timestamp**: `users/uid1` create with `createdAt: 2020-01-01` -> DENIED (`!= request.time`).
7. **Negative balance**: `users/uid1` update with `{ balance: -100 }` -> DENIED.
8. **ID poisoning**: `users/uid1/receipts/<1.5KB string>` -> DENIED by `isValidId`.
9. **Receipt amount tampering**: update `receipt.amount` on existing receipt -> DENIED.
10. **Terminal receipt flip**: update `Completed` receipt back to `Pending` -> DENIED.
11. **Request double-transition**: update `paid` payment request back to `pending` -> DENIED.
12. **Blanket receipt delete**: `delete users/uid1/receipts/rcpt1` -> DENIED.
