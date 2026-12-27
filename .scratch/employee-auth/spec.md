# Employee authentication

Status: done

## Problem Statement

The inventory API has no notion of who is calling it. Anyone who can reach the server could use every endpoint that will be added for the warehouse. The shop needs to know which Employee makes each request, keep strangers out, and let only an Admin decide who becomes an Employee. There is also no way to create the very first Employee, because no one exists yet to create them.

## Solution

Employees sign in with their email and password. The server creates a Session in its database and returns its token in an HttpOnly cookie. Every later request carries the cookie, and the server knows which Employee is calling and what Role they have. A Session lasts seven days from login and is not extended. Logout ends the current Session.

Every endpoint requires a signed-in Employee, except `GET /health` and `POST /auth/login`. A new endpoint is protected automatically unless a developer deliberately makes it public.

There is no public registration. The person who runs the server creates the first Admin with a command-line script. After that, an Admin creates other Employees (Admins or Workers) through the API.

## User Stories

1. As an Employee, I want to sign in with my email and password, so that I can use the inventory API.
2. As an Employee, I want my email to be accepted regardless of letter case and surrounding spaces, so that I can sign in even if I type `Anna@Shop.test ` instead of `anna@shop.test`.
3. As an Employee, I want to stay signed in for seven days after login, so that I do not have to type my password on every visit.
4. As an Employee, I want my Session to end seven days after login even if I keep using the API, so that a stolen cookie stops working after a bounded time.
5. As an Employee, I want to sign out, so that nobody else can use my Session on a shared device.
6. As an Employee, I want signing out on one device to leave my other devices signed in, so that I do not lose work elsewhere.
7. As an Employee, I want to be signed in on several devices at once, so that I can use a desktop and a handheld scanner.
8. As an Employee, I want to see who I am signed in as (my id, email, name and Role), so that the client can show my identity and check that my Session is still valid.
9. As an Employee, I want a wrong password and an unknown email to get the same answer, so that an attacker cannot learn which emails belong to Employees.
10. As an Employee, I want the response time of a failed login to be similar whether or not my email exists, so that timing does not reveal which emails belong to Employees.
11. As an Employee, I want my password to work the same way whether my system sends composed or decomposed Unicode characters, so that I am not locked out by how my keyboard encodes letters.
12. As an Employee, I want my password stored only as a slow, salted hash, so that a leaked database file does not reveal it.
13. As an Employee, I want my Session token to be unreadable by page scripts, so that a script injected into the frontend cannot steal it.
14. As an Employee, I want my Session cookie not to be sent with requests started by other websites, so that the risk of another site acting in my name (cross-site request forgery) is reduced. `SameSite=Strict` reduces this risk but is not a complete defense against every form of request forgery; for example, it does not stop requests from sibling subdomains of the same site.
15. As an Employee, I want a new login on a device to replace the Session that device already had, but only after my password is checked, so that a failed login does not sign me out and old Sessions do not pile up.
16. As an Employee, I want a clear `401` when my Session is missing, unknown or expired, so that the client knows to show the login screen.
17. As an Employee, I want a clear `400` with the failing fields when my request body is invalid, so that I can fix the request.
18. As an Admin, I want to create a Worker with an email, name, password and Role, so that new warehouse staff can use the API.
19. As an Admin, I want to create another Admin, so that the shop does not depend on a single person.
20. As an Admin, I want a `409` when the email is already used by another Employee, so that I do not create duplicate accounts.
21. As an Admin, I want the new Employee returned without any password data, so that the password hash never leaves the server.
22. As an Admin, I want a new Employee's password to be 15 to 128 characters long with no rules about character classes, so that Employees can use long passphrases.
23. As a Worker, I want a `403` when I try to create an Employee, so that it is clear I am signed in but not allowed to do this.
24. As the operator of the server, I want to create an Admin from the command line, so that the first Employee can exist before anyone can sign in.
25. As the operator, I want to create another Admin from the command line at any time, so that I can recover access if the only Admin forgets their password.
26. As the operator, I want to type the password with no echo and confirm it once, so that it does not appear on screen or in shell history.
27. As the operator, I want the script to read the password from standard input when no terminal is attached, so that I can use it in provisioning scripts.
28. As the operator, I want the script never to take the password as an argument or environment variable, so that it does not leak through process lists or shell history.
29. As the operator, I want the script to apply the same email, name, password and uniqueness rules as the API, so that both paths create equally valid Employees.
30. As the operator, I want a clear error and a non-zero exit code when the script fails (invalid input, email taken, passwords do not match, migrations not applied), so that I and my scripts notice the failure.
31. As the operator, I want the session cookie to be `Secure` by default, so that a production deployment that forgets a setting is still safe.
32. As a developer, I want to turn off `Secure` with one environment variable for local HTTP, so that I can test the API with curl or an HTTP client on my machine.
33. As a developer, I want every new endpoint to require a Session unless I add it to the public block on purpose, so that I cannot forget to protect it.
34. As a developer, I want an unknown route to answer `401` without a Session, so that the API does not reveal which routes exist to anonymous callers.
35. As a developer, I want a reusable way to require a Role on a route, so that future warehouse endpoints can restrict actions to Admins.
36. As a developer, I want the handler to receive the signed-in Employee, so that future endpoints can record who did what.
37. As a developer, I want password hashing parameters to be stored with each hash, so that we can raise them later without breaking existing passwords.
38. As a developer, I want tests to run fast with light hashing parameters while production always uses the secure ones, so that the suite stays quick without weakening the real app.

## Implementation Decisions

### Decisions recorded elsewhere

- ADR 0002 records database sessions with a hashed token in an HttpOnly cookie, protection by default, and the CSRF approach.
- ADR 0003 records scrypt from `node:crypto`, its fixed production parameters, the stored hash format and NFKC normalization.
- `GLOSSARY.md` defines Employee, Role, Admin and Worker. Use these terms in code and docs.

### Modules

- **Password hashing module.** Deep module with a small interface: hash a password, verify a password against a stored hash. It normalizes the password to NFKC, runs the asynchronous scrypt with a random 16-byte salt and a 32-byte key, stores `scrypt$N$r$p$salt$hash` (salt and hash in base64), reads the parameters back from the stored hash when verifying, and compares with `timingSafeEqual`. Production parameters are constants in this module: `N=2^17, r=8, p=1`, `maxmem` 256 MB. Parameters are not read from environment variables. The module also offers a dummy verification used when the email is unknown, so failed logins take similar time.
- **Employees module.** Owns the Employee table and the single function that creates an Employee from `{email, name, password, role}`: validates and normalizes the input, hashes the password, inserts the row and reports `email_taken` when the unique index rejects the insert (this also covers two simultaneous requests). Both `POST /employees` and the CLI call this function. It also finds an Employee by email for login.
- **Sessions module.** Owns the Session table. Creates a Session for an Employee (32 random bytes as a base64url token; only the SHA-256 hash of the token is stored), resolves a token to its Employee if the Session exists and has not expired, deletes a Session by token, and deletes all expired Sessions. Expiry is seven days after creation and never changes. A Session found expired during resolution is deleted.
- **Authentication middleware.** Reads the session cookie, resolves it through the Sessions module, and attaches the Employee (id, email, name, Role) to the request for handlers. The Employee's Role is read from the database on every request. Without a valid Session it answers `401 {"error":"unauthorized"}`.
- **Role guard.** A reusable route guard that requires a given Role and answers `403 {"error":"forbidden"}` otherwise. It runs after the authentication middleware and before JSON body parsing and body validation.
- **Auth routes.** `POST /auth/login`, `POST /auth/logout`, `GET /auth/me`.
- **Employees routes.** `POST /employees`.
- **Cookie settings.** One place builds the cookie name and attributes from the `secure` setting, used for both setting and clearing the cookie.
- **Admin CLI.** An entry point run as `npm run admin:create -- --email <email> --name <name>`. It always creates an Employee with the Admin Role, at any time, through the Employees module. It uses the same database configuration as `db:migrate`.
- **Validation.** Request bodies are validated with `zod`, a new dependency. Check the installed version and its official docs before using its API. Validation schemas are strict: unknown fields fail.
- **JSON body parsing.** There is no app-wide JSON body parser. Each route that accepts a body attaches the JSON parser in its own handler chain: on protected routes after the authentication middleware and after the Role guard, if the route has one; on `POST /auth/login` before its validation. An error handler turns a JSON parse failure into `400 {"error":"validation_error"}` with the same body shape as other validation errors. Two other parser failures keep the parser's status and get a JSON body instead of the default HTML page: a body larger than the parser's limit (100 KB, the Express default) answers `413 {"error":"payload_too_large"}`, and a body with a charset that is not a UTF charset (for example `latin1`) or a `Content-Encoding` the server cannot decode answers `415 {"error":"unsupported_media_type"}`.
- **Unexpected errors.** The last error handler turns any unexpected error (for example a database failure) into `500 {"error":"internal_error"}`. The response never contains the error message or a stack trace; the full error goes only to the server log. Errors that carry a 4xx status and are not listed above keep Express's default handling.
- **App factory.** `createApp` keeps taking its dependencies explicitly. New dependencies: a clock (`() => Date`), the cookie `secure` setting, and optional password hashing parameters. When hashing parameters are not given, the production constants are used. Only tests pass them.
- **Config.** `loadConfig` reads `SESSION_COOKIE_SECURE`: `true` or `false`, default `true`; any other value is a startup error, like an invalid `PORT`. `.env.example` sets it to `false` with a comment that it is for local HTTP only. The README documents the variable, the new endpoints and the CLI.

### Protection by default

The app mounts, in order: the public routes (`GET /health`, `POST /auth/login` with its own JSON parser), the authentication middleware, then every other route. A route becomes public only by being mounted before the middleware. Because no body is parsed before the authentication middleware and the Role guard, a malformed JSON body cannot turn a `401` or `403` into a `400`. Without a Session, any other path, including one that does not exist, answers `401`. With a valid Session, an unknown path answers `404`.

### Schema

Two new tables, added through a generated and committed migration (ADR 0001).

- **Employee**: integer id (auto-increment), email (text, unique, stored trimmed and lower-cased), name (text), role (text, `admin` or `worker`, enforced by a check constraint), password hash (text), created-at timestamp.
- **Session**: SHA-256 hash of the token as the primary key, Employee id (foreign key to Employee), created-at timestamp, expires-at timestamp.

Timestamps are stored as integer milliseconds since the Unix epoch. In API responses they are ISO 8601 strings in UTC.

### Validation rules

- **Email**: trimmed, lower-cased, at most 254 characters, a simple format check (exactly one `@`, a dot in the domain part, no whitespace). No full RFC validation.
- **Name**: trimmed, 1 to 100 characters.
- **Password when it is set** (`POST /employees` and the CLI): NFKC-normalized, not trimmed, 15 to 128 characters counted as Unicode code points after normalization. No character-class rules.
- **Role**: `admin` or `worker`.
- **Login body**: `email` and `password` must be non-empty strings; no other fields. The 15–128 rule does not apply at login, so a future change to the rule does not lock out existing Employees. The password is NFKC-normalized at login exactly as when it was set. A password longer than 1024 characters answers `invalid_credentials` without hashing.
- A malformed JSON body or a body that is not JSON answers `400` like any other invalid body, but only at the point where the route parses its body, that is, after the Session and Role checks on protected routes.

### API contract

The Employee representation is `{id, email, name, role, createdAt}`. It never contains password data.

Error bodies:

- `400 {"error":"validation_error","details":[{"field":"password","message":"..."}]}`
- `401 {"error":"unauthorized"}`: no Session, unknown token, or expired Session.
- `401 {"error":"invalid_credentials"}`: unknown email or wrong password; the same body for both.
- `403 {"error":"forbidden"}`: signed in, but the Role is not allowed.
- `409 {"error":"email_taken"}`
- `413 {"error":"payload_too_large"}`: the JSON body is larger than the parser's limit.
- `415 {"error":"unsupported_media_type"}`: the JSON body has an unsupported charset or `Content-Encoding`.
- `500 {"error":"internal_error"}`: an unexpected error; no internal details.

Endpoints:

- `POST /auth/login` (public). Body `{email, password}`. On success: deletes all expired Sessions; if the request carried a valid Session cookie, deletes that Session; creates a new Session; answers `204` with the cookie set. The previous Session is deleted only after the credentials are verified. Sessions on other devices are kept. On failure: `400` or `401 invalid_credentials`, and no Session is touched. For an unknown email the server still runs a dummy verification.
- `POST /auth/logout` (requires a Session). Deletes the current Session, clears the cookie with the same name and attributes, answers `204`. Without a valid Session: `401 unauthorized`.
- `GET /auth/me` (requires a Session). Answers `200` with the Employee representation.
- `POST /employees` (requires a Session and the Admin Role). Body `{email, name, password, role}`, all required. Order of checks: Session (`401`), Role (`403`), body (`400`), uniqueness (`409`). On success: `201` with the Employee representation.

### Cookie

- Name `__Host-session` when `secure` is on; `session` when it is off (the `__Host-` prefix requires `Secure`).
- `HttpOnly`, `SameSite=Strict`, `Path=/`, no `Domain`, `Secure` when the setting is on.
- `Expires` equals the Session's expiry time.
- Clearing the cookie on logout uses the same name and attributes, with an expiry in the past.
- `GET` requests never change business data. This rule applies to all future endpoints. Technical cleanup is allowed: resolving a Session during a `GET` request may delete that Session if it has expired.

### Admin CLI behavior

- Takes `--email` and `--name` as arguments. Never takes the password as an argument or from the environment.
- With a terminal attached: asks for the password with no echo, then asks again to confirm. If the two differ, it exits with an error.
- Without a terminal: reads the password from the first line of standard input.
- Hidden input is implemented with `node:readline` in raw mode, with no new dependency.
- Password reading takes its input and output streams as parameters.
- Validates and creates the Admin through the Employees module, so the rules and the `email_taken` error match the API.
- Which of these behaviors are tested automatically and which by hand is listed under Testing Decisions.
- On success prints the new Admin's id and email (never the password) and exits with `0`. On any failure prints a clear message and exits with `1`. If the migrations have not been applied, it says so and tells the operator to run `npm run db:migrate`.

## Testing Decisions

A good test checks behavior a caller can observe: HTTP status codes, response bodies, `Set-Cookie` headers, CLI output and exit results, and what a later request can or cannot do. Tests do not check internal function calls, private helpers or the exact SQL. Tests may read the database only where the database itself is the observable result, for example that the stored hash uses the production parameters or that logout removed the Session. Tests may also change an Employee's Role directly in the test database, because no endpoint changes Roles yet; this is how they check that the Role is read from the database on every request.

One more agreed exception: to check that the Session changes of a successful login roll back together, a test may create an SQL trigger that makes inserts into the Session table fail. The trigger is allowed only in the test's own isolated in-memory database, never in a file database or in production code. The test still checks the result through the HTTP seam: the login fails and the Session the request carried still works.

The dummy verification for unknown emails is checked in code review, not by tests. Do not add response-time tests: they are unstable.

Prior art: `tests/health.test.ts`, which builds the app with `createApp`, uses a fresh in-memory SQLite database with the real migrations for each test, and calls it over HTTP with Supertest.

### Testing seams

These are the only seams. Do not add others without asking.

1. **HTTP through `createApp`.** The main seam. Supertest against the app, with an in-memory database and the real migrations, as in `tests/health.test.ts`. Covers login, logout, `/auth/me`, `POST /employees`, protection by default, error bodies and cookies.
2. **App dependencies.** `createApp` receives:
   - a **clock** (`() => Date`), so tests can move time past seven days and check that the Session expires, without waiting;
   - **password hashing parameters**, which tests set to light values (for example `N=2^10`) so the suite stays fast. Light parameters are used only in tests; production code never passes them;
   - the cookie **`secure` setting**, so tests check the cookie in both modes.
3. **The Employees module's create function.** The same function the API and the CLI use. Tests use it to seed Employees.
4. **`loginAs(role)` test helper.** Creates an Employee through the create function, signs in through `POST /auth/login`, and returns the cookie for later requests.
5. **CLI password reading with injected streams.** Tests pass `input` and `output` streams and check the standard-input mode without a real terminal. The terminal mode (hidden input and confirmation) is checked by hand only; see CLI checks below.
6. **`Set-Cookie` parsing.** Tests read cookie names and attributes from the `Set-Cookie` header.
7. **`loadConfig(env)`.** The existing seam for configuration. Tests check the default and the parsing of `SESSION_COOKIE_SECURE`.
8. **The CLI as a separate process.** Tests run the CLI entry point in a child Node process, pass `--email` and `--name` as arguments, write the password to its standard input (so the script is in standard-input mode), and point `DATABASE_URL` at a separate temporary SQLite file created for each test and removed afterwards. Tests check the exit code, the output streams and the resulting database state. To check the database state, a test opens the same temporary file with `createApp` and uses the HTTP seam, for example signs in and calls `GET /auth/me`. The CLI uses the production hashing parameters, because production code never takes lighter ones, so these tests are slower by design.

### Heavy tests with production hashing parameters

Some tests hash with the production scrypt parameters: the production hashing parameters test and every test through the CLI process seam (8). Each such hash takes about 128 MB of memory. These tests must run one after another, never in parallel with each other. Group them so the test runner runs them sequentially, and check the installed Vitest version's docs for how to do this. Do not lower the production parameters, and do not let the CLI accept lighter parameters, to make these tests faster.

### What to test

- Login: success sets the cookie with the expected name and attributes in both `secure` modes; unknown email and wrong password give the same `401 invalid_credentials`; email case and spaces are ignored; a password typed in a different Unicode normalization form signs in; invalid bodies give `400`; a failed login, both `400` and `401`, keeps the existing Session; a successful login with an existing cookie deletes the old Session; other Sessions of the same Employee survive.
- Session lifetime: a Session works just before seven days and fails with `401` at seven days (using the clock); it is not extended by use; expired Sessions are removed.
- Logout: `204`, the cookie is cleared with the same attributes, the old cookie no longer works, other Sessions still work; without a Session it gives `401`.
- `/auth/me`: returns the Employee representation without password data; `401` without a Session; after an Employee's Role is changed directly in the test database, the same Session shows the new Role.
- Protection by default: `GET /health` and `POST /auth/login` work without a Session; an unknown path gives `401` without a Session and `404` with one.
- `POST /employees`: an Admin creates a Worker and an Admin (`201`, no password data); a Worker gets `403`; no Session gives `401`; the order of checks holds (a Worker with an invalid body gets `403`, not `400`); validation errors list the fields; the password length limits work in code points after normalization (14 and 129 fail, 15 and 128 pass, including Cyrillic); a duplicate email in a different case gives `409`; two concurrent requests that create an Employee with the same email give one `201` and one `409`, and only one Employee with that email exists afterwards.
- Malformed JSON: `POST /employees` with a malformed JSON body answers `401` for an anonymous request, `403` for a Worker and `400 validation_error` for an Admin. `POST /auth/login` with a malformed JSON body answers `400 validation_error`.
- Production hashing parameters: one test creates an Employee without passing parameters and checks two things. First, the stored hash starts with `scrypt$131072$8$1$`. Second, the stored hash equals an independent computation: the test takes the salt from the stored value, runs `scrypt` from `node:crypto` itself over the NFKC-normalized password with `N=2^17, r=8, p=1`, a 32-byte key and a `maxmem` large enough for these parameters, and compares the result with the stored hash. The test does not call the password hashing module to compute the expected value. This test is slower by design.
- Config: `SESSION_COOKIE_SECURE` defaults to `true`, accepts `true` and `false`, and rejects other values.
- Parser errors: `POST /auth/login` with a body over the size limit answers `413 payload_too_large`; with an unsupported charset or `Content-Encoding` it answers `415 unsupported_media_type`; both with a JSON body.
- Unexpected errors: when the test closes its in-memory database (as `tests/health.test.ts` does), a request with a valid Session cookie answers `500 {"error":"internal_error"}` as JSON, without the error message or a stack trace.

### CLI checks

Automated, through the CLI process seam (8), with a temporary SQLite file per test:

- Arguments: a missing `--email` or `--name` makes the script exit with `1` and a message that names the missing argument; no Employee is created.
- Success: with valid arguments, a valid password on standard input and migrations applied, the script exits with `0` and prints the new Admin's id and email. The output never contains the password. The created Employee can sign in through `POST /auth/login`, and `GET /auth/me` shows the Admin Role.
- Duplicate email: when an Employee with the same email exists, in any letter case, the script exits with `1` with a message that the email is taken; no second Employee is created.
- Invalid data: an invalid email, an invalid name, or a password shorter than 15 or longer than 128 characters makes the script exit with `1` with a message that names the invalid field; no Employee is created.
- Missing migrations: against a temporary database where the migrations have not been applied, the script exits with `1` and a message that tells the operator to run `npm run db:migrate`.

Automated, through the other agreed seams:

- In standard-input mode, password reading returns the first line of the input without its line ending (seam 5).
- Creating an Admin through the create function applies the same validation and `email_taken` rules as `POST /employees` (seam 3).

Manual, because no agreed seam covers them:

- In a terminal, the password is not echoed while typing, and the confirmation prompt appears.
- In a terminal, two different passwords make the script exit with an error, and no Admin is created.

## Out of Scope

- Changing a password, and any password reset. The Admin who sets the initial password knows it.
- Rate limiting of login attempts.
- An `Origin` header check for CSRF.
- Deleting, deactivating or changing the Role of an Employee, and listing Employees.
- Signing out of all devices.
- Public self-registration.
- What a Worker may do with the warehouse. This is decided with the warehouse feature.
- CORS, a frontend and deployment.

## Further Notes

### Known limitations and risks

- **No password change.** An Employee keeps the password the Admin set until a later feature adds a change.
- **No rate limiting.** An attacker can try passwords without limit.
- **Memory use under concurrent logins.** One scrypt hash with the production parameters uses about 128 MB. Many simultaneous login attempts can exhaust the server's memory. Together with the missing rate limiting, this lets an attacker overload the server.
- **No `Origin` check.** `SameSite=Strict` treats sibling subdomains of the same site as the same site. An `Origin` check is added when the frontend's address is known.

### Other notes

- The time of one production hash (expected about 100–300 ms) was measured during ticket 01: about 235 ms (six runs: 232–245 ms) on an Apple M5 Pro with Node.js 24.21.0, on 2026-12-27. See the implementation notes in `issues/01-sign-in.md`.
- Testing over HTTP locally needs `SESSION_COOKIE_SECURE=false`, because clients may not send a `Secure` cookie over plain HTTP.
