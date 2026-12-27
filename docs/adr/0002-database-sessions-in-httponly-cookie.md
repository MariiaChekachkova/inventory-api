---
status: accepted
---

# Employee sessions stored in the database, token in an HttpOnly cookie

Employees authenticate with server-side sessions stored in the SQLite database, not with self-contained tokens such as JWT. After a successful login the server generates a random token, stores only its SHA-256 hash in a session row, and sends the token in an HttpOnly cookie. A session expires seven days after login and is never extended. Logout deletes the session row and clears the cookie. We chose this because one small shop runs a single API instance with one database, so a session lookup per request is cheap, and a database session can be revoked at once, which a JWT cannot without a denylist.

Every route requires a valid session unless it is mounted in the explicit public block before the authentication middleware (currently `GET /health` and `POST /auth/login`), so a new endpoint is protected by default.

## Considered Options

- **JWT in a cookie or `Authorization` header**: no database lookup per request, but logout and revocation need a denylist, and a stolen token stays valid until it expires.
- **Storing the raw token in the database**: simpler, but anyone who reads the database file could use every live session. Storing the hash prevents that.
- **Sliding expiration**: rejected; a fixed seven-day lifetime is simpler and limits how long a stolen cookie works.

## Consequences

- The cookie is the only credential, so CSRF protection relies on `SameSite=Strict`, the `__Host-` cookie prefix when `Secure` is on, and the rule that `GET` requests never change business data (deleting an expired session while resolving it is allowed). `SameSite=Strict` reduces cross-site request forgery but is not a complete defense: it treats sibling subdomains as the same site. An `Origin` check is deferred until the frontend's address is known.
- No request body is parsed before the authentication middleware and the role check, so an invalid body never turns a `401` or `403` into a `400`.
- `Secure` is on by default and is turned off only by setting `SESSION_COOKIE_SECURE=false`, for local development over HTTP.
- Expired session rows are deleted when they are presented and on each login; there is no background cleanup job.
- An Employee may hold several sessions at once (one per device); logout ends only the current one.
