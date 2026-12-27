# 01: Employee sign-in, current Employee and protection by default

Status: done

**Spec:** `.scratch/employee-auth/spec.md`

**Blocked by:** None (can start immediately)

## What to build

An operator can create the first Admin with a minimal `admin:create` script, sign in through the API, and see who they are signed in as. Every route except `GET /health` and `POST /auth/login` requires a valid Session. After this ticket the whole path works with real HTTP requests: create an Admin, sign in, call `GET /auth/me`.

## Scope

- **Schema.** Employee and Session tables with a generated, committed migration, as described in the spec's Schema section.
- **Password hashing module.** NFKC normalization, asynchronous scrypt with a random 16-byte salt and a 32-byte key, the `scrypt$N$r$p$salt$hash` format, verification with parameters read from the stored hash, `timingSafeEqual`, the fixed production parameters (`N=2^17, r=8, p=1`, `maxmem` 256 MB) and the dummy verification for unknown emails.
- **Employees module.** The single create function (validation and normalization of email, name, password and Role; `email_taken` from the unique index) and lookup by email.
- **Sessions module.** Create a Session (32 random bytes, base64url token, only the SHA-256 hash stored), resolve a token to its Employee, delete a Session found expired during resolution. Expiry is seven days after creation and is never extended.
- **Authentication middleware.** Reads the cookie, resolves the Session, attaches the Employee (id, email, name, Role) to the request, reads the Role from the database on every request, answers `401 {"error":"unauthorized"}` without a valid Session.
- **Mount order.** Public routes first (`GET /health`, `POST /auth/login` with its own JSON parser), then the authentication middleware, then every other route. Remove the app-wide JSON parser. Unknown paths answer `401` without a Session and `404` with one.
- **`POST /auth/login`.** Body validation (non-empty strings, no other fields, `400 validation_error`), email trim and lower-case, NFKC password, the 1024-character limit, `401 invalid_credentials` for unknown email and wrong password alike, dummy verification for unknown emails, `204` with the cookie on success. Malformed JSON answers `400 validation_error` through an error handler.
- **`GET /auth/me`.** `200` with the Employee representation `{id, email, name, role, createdAt}`, `createdAt` as ISO 8601 UTC.
- **Cookie settings.** One place builds the name and attributes: `__Host-session` with `Secure` when `secure` is on, `session` without `Secure` when it is off; `HttpOnly`, `SameSite=Strict`, `Path=/`, no `Domain`, `Expires` equal to the Session's expiry.
- **Config.** `SESSION_COOKIE_SECURE` (`true` or `false`, default `true`, other values are a startup error). `.env.example` sets it to `false` with a comment that this is for local HTTP only.
- **App factory.** `createApp` receives a clock, the cookie `secure` setting and optional hashing parameters; without hashing parameters it uses the production constants.
- **Validation dependency.** Add `zod`. Check the installed version and its official docs before using its API.
- **Minimal `admin:create`.** `npm run admin:create -- --email <email> --name <name>` reads the password from the first line of standard input and creates an Employee with the Admin Role through the create function, so all validation applies. On success it prints the id and email and exits with `0`; on any failure it prints the error and exits with `1`. It never takes the password from arguments or the environment and never prints it. If standard input is a terminal, it exits with `1` and tells the operator to pipe the password, because hidden terminal input arrives in ticket 03. Password reading takes its input and output streams as parameters.
- **README.** Document `SESSION_COOKIE_SECURE`, `POST /auth/login`, `GET /auth/me`, protection by default and the minimal `admin:create` usage.

Not in this ticket: logout and Session replacement (02), the finished CLI (03), `POST /employees` and the Role guard (04).

## Acceptance criteria

Criteria without a label are checked through the API. Labels mark the others: **Code review** is checked by reading the code or the test setup; **Internal test** is checked by an automated test outside the HTTP API (a module, the database or the config); **CLI test** is checked by running the CLI as a separate process; **Checks** are the project's commands.

- [x] `GET /health` answers `200` without a Session.
- [x] Without a Session, `GET /auth/me` and any unknown path answer `401 {"error":"unauthorized"}`; with a valid Session an unknown path answers `404`.
- [x] A correct login answers `204` and sets the cookie with the expected name and attributes, checked in both `secure` modes.
- [x] Email case and surrounding spaces are ignored at login.
- [x] A password typed in another Unicode normalization form (NFC vs NFD) signs in.
- [x] An unknown email and a wrong password both answer `401 {"error":"invalid_credentials"}`.
- [x] A password longer than 1024 characters answers `401 invalid_credentials`.
- [x] Invalid login bodies (missing fields, empty strings, non-strings, extra fields, non-JSON body) answer `400` with `validation_error` and `details`.
- [x] A malformed JSON login body answers `400 validation_error`.
- [x] `GET /auth/me` answers `200` with `{id, email, name, role, createdAt}` and no password data.
- [x] A Session works just before seven days after login and answers `401` at seven days (using the clock); use does not extend it; the expired Session row is deleted when it is presented (**Internal test:** the test reads the Session table).
- [x] Two logins of the same Employee give two Sessions that both work.
- [x] **Internal test** (setup in the database, result through the API): The Role is read from the database on every request: after a test changes an Employee's Role directly in the test database, `GET /auth/me` with the same Session shows the new Role. No endpoint for changing a Role is added.
- [x] **Internal test:** `GET /auth/me` changes no business data; its only write is deleting an expired Session it resolves.
- [x] **Internal test:** The cookie `Expires` equals the Session's expiry time.
- [x] **Internal test:** `loadConfig` defaults `SESSION_COOKIE_SECURE` to `true`, accepts `true` and `false`, and rejects other values.
- [x] **Internal test:** The production hashing parameters test passes: the stored hash starts with `scrypt$131072$8$1$` and equals an independent `node:crypto` scrypt computation over the NFKC-normalized password with the salt from the stored value. The test does not call the password hashing module for the expected value.
- [x] **Code review:** Tests that hash with production parameters run sequentially, never in parallel with each other. Production parameters are not lowered.
- [x] **CLI test** (checked by hand in this ticket, see the manual check below; ticket 03 added the CLI process tests): The minimal `admin:create` creates an Admin from a piped password, prints the id and email, and exits with `0`; it exits with `1` on invalid input or a taken email, and when standard input is a terminal. Ticket 03 later replaced the terminal refusal with hidden input and a confirmation, as planned.
- [x] **Checks:** `npm test` and `npm run typecheck` pass.
- [x] **Code review:** README and `.env.example` are updated.

The dummy verification for unknown emails is checked in code review. Do not add response-time tests.

## Testing seams

From the spec's Testing seams list:

1. HTTP through `createApp`: login, `/auth/me`, protection by default, error bodies, cookies. To check that the Role is read on every request, the test changes the Role directly in the test database and then calls `GET /auth/me` with the same Session.
2. App dependencies: clock (Session expiry), light hashing parameters (tests only), cookie `secure` setting (both modes).
3. The Employees module's create function: seeding Employees.
4. `loginAs(role)` test helper: introduced here.
5. CLI password reading with injected streams: standard-input mode returns the first line without its line ending.
6. `Set-Cookie` parsing: cookie name and attributes.
7. `loadConfig(env)`: `SESSION_COOKIE_SECURE`.

Seam 8 (CLI as a separate process) belongs to ticket 03.

## Manual check through the API

Run every command from the repo root. The scenario uses a fresh temporary directory for its database and cookie files, so the working database (`DATABASE_URL` from `.env`, or `./data/inventory.db`) is never touched. Variables exported in the shell take precedence over `.env`.

### Setup

Terminal 1:

1. `shasum -a 256 data/inventory.db 2>/dev/null || echo "no working database"` and note the output.
2. `export CHECK_DIR="$(mktemp -d)" && echo "$CHECK_DIR"`
3. `export DATABASE_URL="$CHECK_DIR/manual-check.db" SESSION_COOKIE_SECURE=false`
4. `npm run db:migrate`
   Expected: the migrations apply; `ls "$CHECK_DIR"` then shows `manual-check.db`.
5. `read -rs PW` and type `correct horse battery staple`, then Enter. The password does not appear on screen or in shell history.
6. `printf '%s\n' "$PW" | npm run admin:create -- --email admin@shop.test --name "Anna Admin"`
   Expected: the id and `admin@shop.test` are printed; `echo $?` prints `0`.

Terminal 2:

7. `export DATABASE_URL="<CHECK_DIR printed in step 2>/manual-check.db" SESSION_COOKIE_SECURE=false`
8. `npm run dev`
   Expected: the server listens on port 3000.

Terminal 1:

9. `echo "$DATABASE_URL"`
   Expected: a path inside `$CHECK_DIR`, not the working database.
10. Wait until the server in terminal 2 is listening.
11. `curl -i http://localhost:3000/health`
    Expected: `200`, `{"status":"ok"}`.
12. `curl -i http://localhost:3000/auth/me`
    Expected: `401`, `{"error":"unauthorized"}`.
13. `curl -i http://localhost:3000/no-such-route`
    Expected: `401`, `{"error":"unauthorized"}`.
14. `curl -i -X POST http://localhost:3000/auth/login -H 'Content-Type: application/json' -d '{"email":"admin@shop.test","password":"wrong password here"}'`
    Expected: `401`, `{"error":"invalid_credentials"}`, no `Set-Cookie`.
15. `curl -i -X POST http://localhost:3000/auth/login -H 'Content-Type: application/json' -d '{"email":"nobody@shop.test","password":"wrong password here"}'`
    Expected: `401`, the same body `{"error":"invalid_credentials"}`.
16. `curl -i -X POST http://localhost:3000/auth/login -H 'Content-Type: application/json' -d '{"email":"admin@shop.test"'`
    Expected: `400`, `"error":"validation_error"`.
17. `curl -i -c "$CHECK_DIR/jar.txt" -X POST http://localhost:3000/auth/login -H 'Content-Type: application/json' -d '{"email":"  Admin@Shop.TEST ","password":"correct horse battery staple"}'`
    Expected: `204`; a `Set-Cookie` header for `session` with `Path=/`, `Expires` seven days from now, `HttpOnly` and `SameSite=Strict`, without `Secure` and without `Domain` (attribute order may differ).
18. `curl -i -b "$CHECK_DIR/jar.txt" http://localhost:3000/auth/me`
    Expected: `200`, `{"id":1,"email":"admin@shop.test","name":"Anna Admin","role":"admin","createdAt":"<ISO 8601 UTC>"}`, no password data.
19. `curl -i -b "$CHECK_DIR/jar.txt" http://localhost:3000/no-such-route`
    Expected: `404`.
20. `printf '%s\n' "$PW" | npm run admin:create -- --email admin@shop.test --name "Anna Admin"`
    Expected: an error that the email is taken; `echo $?` prints `1`.
21. `npm run admin:create -- --email other@shop.test --name "Other"` with no pipe, in a terminal.
    Expected: a message to pipe the password; exit code `1`; no prompt that echoes the password.
22. Terminal 2: stop the server with Ctrl+C and start it again with `SESSION_COOKIE_SECURE=true npm run dev`.
23. Terminal 1: `curl -i -X POST http://localhost:3000/auth/login -H 'Content-Type: application/json' -d '{"email":"admin@shop.test","password":"correct horse battery staple"}'`
    Expected: `204`; `Set-Cookie: __Host-session=...` with `Secure`, `HttpOnly`, `SameSite=Strict`, `Path=/`, no `Domain`.

### Teardown

24. Terminal 2: stop the server with Ctrl+C.
25. Terminal 1: `rm -rf "$CHECK_DIR"`. This removes the temporary database and every cookie file of this scenario.
26. Terminal 1: `unset PW CHECK_DIR DATABASE_URL SESSION_COOKIE_SECURE`
27. Terminal 1: `shasum -a 256 data/inventory.db 2>/dev/null || echo "no working database"`
    Expected: the same output as in step 1; the working database is unchanged.

Session expiry after seven days and the Role being read on every request are not checked by hand; the automated tests cover them.

## Implementation notes

- One production hash (`N=2^17, r=8, p=1`) took about 235 ms (six runs: 232–245 ms) on an Apple M5 Pro with Node.js 24.21.0, measured on 2026-12-27.
