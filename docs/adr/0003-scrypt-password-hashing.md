---
status: accepted
---

# Password hashing with scrypt from node:crypto

Passwords are hashed with the asynchronous `scrypt` from Node's built-in `node:crypto`, with a random 16-byte salt per password, and compared with `timingSafeEqual`. The production parameters are fixed in code at `N=2^17, r=8, p=1` (the OWASP minimum for scrypt), with `maxmem` raised to fit them; they are not configurable through environment variables. Only tests pass lighter parameters, through the app's dependencies. Each hash is stored as `scrypt$N$r$p$salt$hash`, so the parameters can be raised later and old hashes still verify. We chose scrypt because it is memory-hard and needs no new dependency; Argon2id is the stronger current recommendation, but it would add a second native module next to `better-sqlite3` (see ADR 0001).

Before hashing, passwords are normalized to Unicode NFKC, both when a password is set and at login, so the same password typed on different systems produces the same hash.

## Considered Options

- **Argon2id (`argon2` package)**: preferred by OWASP, but a native module with its own prebuilt-binary and toolchain concerns.
- **bcrypt (`bcrypt` / `bcryptjs`)**: silently ignores input after 72 bytes, which conflicts with the 128-character password limit.

## Consequences

- One hash uses about 128 MB of memory. Many concurrent login attempts can exhaust memory, and login attempts are not rate-limited yet; both are known limitations of the authentication feature.
- Moving to Argon2id later means verifying old scrypt hashes and rehashing on the next successful login.
