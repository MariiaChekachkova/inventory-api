# 04: Admin creates Employees

**Status:** ready-for-agent

**Spec:** `.scratch/employee-auth/spec.md`

**Blocked by:** 01 (Employee sign-in, current Employee and protection by default)

## What to build

A signed-in Admin creates a Worker or another Admin through `POST /employees`. A Worker gets `403`. Session, Role, body and uniqueness are checked in that order, and a malformed body never hides a `401` or `403`.

## Scope

- **Role guard.** A reusable route guard that requires a given Role and answers `403 {"error":"forbidden"}` otherwise. It runs after the authentication middleware and before JSON body parsing and body validation.
- **`POST /employees`.** Mounted after the authentication middleware. Handler chain: Role guard (Admin), JSON parser, validation, create function. Body `{email, name, password, role}`, all required, no other fields. Order of checks: Session (`401`), Role (`403`), body (`400 validation_error` with `details`), uniqueness (`409 {"error":"email_taken"}`). Success: `201` with `{id, email, name, role, createdAt}`, no password data.
- **Validation rules.** As in the spec: email trimmed, lower-cased, at most 254 characters, simple format check; name trimmed, 1 to 100 characters; password NFKC-normalized, not trimmed, 15 to 128 code points after normalization; Role `admin` or `worker`.
- **Uniqueness.** `email_taken` comes from the unique index, so two concurrent requests with the same email cannot both succeed: one gets `201`, the other `409`.
- **README.** Document `POST /employees`, its errors and the Role rule.

## Acceptance criteria

- [ ] An Admin creates a Worker: `201` with `{id, email, name, role, createdAt}` and no password data.
- [ ] An Admin creates another Admin: `201`.
- [ ] The created Employee signs in with the given password, and `GET /auth/me` shows the given Role.
- [ ] Without a Session: `401 {"error":"unauthorized"}`.
- [ ] A Worker: `403 {"error":"forbidden"}`, also when the body is invalid.
- [ ] Malformed JSON: `401` for an anonymous request, `403` for a Worker, `400 validation_error` for an Admin.
- [ ] Validation errors list the failing fields in `details`; extra fields fail.
- [ ] Password limits in code points after normalization: 14 and 129 fail, 15 and 128 pass, including a Cyrillic password.
- [ ] Email is stored trimmed and lower-cased; a duplicate email in a different case answers `409 {"error":"email_taken"}`.
- [ ] Two concurrent `POST /employees` requests from an Admin with the same email answer one `201` and one `409 {"error":"email_taken"}` (in any order), checked by an HTTP test; afterwards exactly one Employee with that email exists.
- [ ] `npm test` and `npm run typecheck` pass.
- [ ] README is updated.

## Testing seams

1. HTTP through `createApp`: all statuses, bodies and the order of checks; two concurrent requests with the same email sent at once (for example with `Promise.all`), checking that the statuses are one `201` and one `409`.
2. App dependencies: light hashing parameters.
3. The Employees module's create function: seeding Employees.
4. `loginAs(role)` test helper: signing in as Admin and as Worker.

## Manual check through the API

Requires ticket 01. Run every command from the repo root. The scenario uses a fresh temporary directory for its database and cookie files, so the working database (`DATABASE_URL` from `.env`, or `./data/inventory.db`) is never touched. Variables exported in the shell take precedence over `.env`.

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

Terminal 1:

9. `echo "$DATABASE_URL"`
   Expected: a path inside `$CHECK_DIR`, not the working database.
10. `curl -s -o /dev/null -w '%{http_code}\n' -c "$CHECK_DIR/admin.txt" -X POST http://localhost:3000/auth/login -H 'Content-Type: application/json' -d '{"email":"admin@shop.test","password":"correct horse battery staple"}'`
    Expected: `204`.
11. Anonymous: `curl -i -X POST http://localhost:3000/employees -H 'Content-Type: application/json' -d '{"email":"w@shop.test"'`
    Expected: `401 {"error":"unauthorized"}`, although the JSON is malformed.
12. Admin, malformed JSON: `curl -i -b "$CHECK_DIR/admin.txt" -X POST http://localhost:3000/employees -H 'Content-Type: application/json' -d '{"email":"w@shop.test"'`
    Expected: `400`, `"error":"validation_error"`.
13. Admin, short password: `curl -i -b "$CHECK_DIR/admin.txt" -X POST http://localhost:3000/employees -H 'Content-Type: application/json' -d '{"email":"w@shop.test","name":"Will Worker","password":"fourteen chars","role":"worker"}'`
    Expected: `400`, `details` names `password`.
14. Admin creates a Worker: `curl -i -b "$CHECK_DIR/admin.txt" -X POST http://localhost:3000/employees -H 'Content-Type: application/json' -d '{"email":" W@Shop.test ","name":"Will Worker","password":"пароль для складу","role":"worker"}'`
    Expected: `201`, `{"id":2,"email":"w@shop.test","name":"Will Worker","role":"worker","createdAt":"<ISO 8601 UTC>"}`, no password data.
15. Duplicate email in another case: repeat the previous step with `"email":"w@SHOP.test"`.
    Expected: `409 {"error":"email_taken"}`.
16. Admin creates an Admin: the same request with `"email":"boss@shop.test","name":"Bo Boss","role":"admin"`.
    Expected: `201`, `"role":"admin"`.
17. Two concurrent requests with the same new email:
    `for i in 1 2; do curl -s -o /dev/null -w '%{http_code}\n' -b "$CHECK_DIR/admin.txt" -X POST http://localhost:3000/employees -H 'Content-Type: application/json' -d '{"email":"twin@shop.test","name":"Twin","password":"correct horse battery staple","role":"worker"}' & done; wait`
    Expected: one `201` and one `409`, in any order. Two manual requests may not overlap in time; the automated HTTP test is the real check of the race.
18. Sign in as the Worker: `curl -s -o /dev/null -w '%{http_code}\n' -c "$CHECK_DIR/worker.txt" -X POST http://localhost:3000/auth/login -H 'Content-Type: application/json' -d '{"email":"w@shop.test","password":"пароль для складу"}'`
    Expected: `204`. Then `curl -i -b "$CHECK_DIR/worker.txt" http://localhost:3000/auth/me` answers `200` with `"role":"worker"`.
19. Worker tries to create an Employee, with an invalid body: `curl -i -b "$CHECK_DIR/worker.txt" -X POST http://localhost:3000/employees -H 'Content-Type: application/json' -d '{"email":"x"'`
    Expected: `403 {"error":"forbidden"}`, not `400`.

### Teardown

20. Terminal 2: stop the server with Ctrl+C.
21. Terminal 1: `rm -rf "$CHECK_DIR"`. This removes the temporary database and every cookie file of this scenario.
22. Terminal 1: `unset PW CHECK_DIR DATABASE_URL SESSION_COOKIE_SECURE`
23. Terminal 1: `shasum -a 256 data/inventory.db 2>/dev/null || echo "no working database"`
    Expected: the same output as in step 1; the working database is unchanged.
