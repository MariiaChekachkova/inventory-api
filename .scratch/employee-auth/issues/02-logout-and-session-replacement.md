# 02: Logout and Session replacement on login

**Status:** ready-for-agent

**Spec:** `.scratch/employee-auth/spec.md`

**Blocked by:** 01 (Employee sign-in, current Employee and protection by default)

## What to build

A signed-in Employee can sign out, which ends only the Session of that device. A new successful login on a device replaces the Session that device already had, but only after the credentials are verified. Each login also removes all expired Sessions from the database.

## Scope

- **`POST /auth/logout`.** Requires a Session (it is mounted after the authentication middleware). Deletes the current Session, clears the cookie with the same name and attributes and an expiry in the past, answers `204`. Without a valid Session: `401 {"error":"unauthorized"}`. Sessions on other devices are kept.
- **Login, Session replacement.** If a login request carries a valid Session cookie and the credentials are correct, that Session is deleted before the new one is created. A failed login (`400` or `401`) touches no Session. Sessions on other devices are kept.
- **Login, expired cleanup.** A successful login deletes all expired Sessions.
- **Sessions module.** Delete a Session by token; delete all expired Sessions.
- **README.** Document `POST /auth/logout` and the Session replacement rule.

## Acceptance criteria

- [ ] Logout answers `204` and clears the cookie with the same name and attributes as when it was set, checked in both `secure` modes.
- [ ] After logout the old cookie answers `401` on `GET /auth/me`.
- [ ] After logout on one device, a Session of the same Employee on another device still works.
- [ ] Logout without a Session answers `401 {"error":"unauthorized"}`.
- [ ] A successful login that carries a valid Session cookie deletes that Session: the old cookie answers `401` and the new one works.
- [ ] A failed login with `400` (invalid body) that carries a valid Session cookie keeps that Session working.
- [ ] A failed login with `401 invalid_credentials` that carries a valid Session cookie keeps that Session working.
- [ ] A successful login keeps the Sessions of the same Employee on other devices.
- [ ] A successful login deletes all expired Sessions (moved past seven days with the clock), including those of other Employees.
- [ ] `npm test` and `npm run typecheck` pass.
- [ ] README is updated.

## Testing seams

1. HTTP through `createApp`: logout, login with and without an existing cookie, failed logins (`400` and `401`) with an existing cookie.
2. App dependencies: clock (expired Sessions), light hashing parameters, cookie `secure` setting (both modes for clearing).
3. The Employees module's create function: seeding Employees.
4. `loginAs(role)` test helper: signing in several devices.
6. `Set-Cookie` parsing: cleared cookie name and attributes.

Tests may read the Session table only where removal is the observable result (expired cleanup).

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
10. Sign in as two devices:
    `curl -s -o /dev/null -w '%{http_code}\n' -c "$CHECK_DIR/a.txt" -X POST http://localhost:3000/auth/login -H 'Content-Type: application/json' -d '{"email":"admin@shop.test","password":"correct horse battery staple"}'`
    and the same command with `-c "$CHECK_DIR/b.txt"`.
    Expected: `204` both times.
11. `cp "$CHECK_DIR/a.txt" "$CHECK_DIR/a-old.txt"`
12. Failed login with `401` on device A: `curl -i -b "$CHECK_DIR/a.txt" -c "$CHECK_DIR/a.txt" -X POST http://localhost:3000/auth/login -H 'Content-Type: application/json' -d '{"email":"admin@shop.test","password":"wrong password here"}'`
    Expected: `401 {"error":"invalid_credentials"}`, no `Set-Cookie`.
13. `curl -i -b "$CHECK_DIR/a.txt" http://localhost:3000/auth/me`
    Expected: `200`; the Session survived the `401`.
14. Failed login with `400` on device A: `curl -i -b "$CHECK_DIR/a.txt" -c "$CHECK_DIR/a.txt" -X POST http://localhost:3000/auth/login -H 'Content-Type: application/json' -d '{"email":"admin@shop.test"}'`
    Expected: `400`, `"error":"validation_error"`, no `Set-Cookie`.
15. `curl -i -b "$CHECK_DIR/a.txt" http://localhost:3000/auth/me`
    Expected: `200`; the Session survived the `400`.
16. Successful login again on device A: `curl -i -b "$CHECK_DIR/a.txt" -c "$CHECK_DIR/a.txt" -X POST http://localhost:3000/auth/login -H 'Content-Type: application/json' -d '{"email":"admin@shop.test","password":"correct horse battery staple"}'`
    Expected: `204` with a new `Set-Cookie`.
17. `curl -i -b "$CHECK_DIR/a-old.txt" http://localhost:3000/auth/me`
    Expected: `401`; the replaced Session no longer works.
18. `curl -i -b "$CHECK_DIR/a.txt" http://localhost:3000/auth/me` and `curl -i -b "$CHECK_DIR/b.txt" http://localhost:3000/auth/me`
    Expected: `200` both times.
19. `cp "$CHECK_DIR/a.txt" "$CHECK_DIR/a-old.txt"`, then `curl -i -b "$CHECK_DIR/a.txt" -c "$CHECK_DIR/a.txt" -X POST http://localhost:3000/auth/logout`
    Expected: `204`; a `Set-Cookie` header for `session` with an expiry in the past and the same `Path=/`, `HttpOnly`, `SameSite=Strict` attributes.
20. `curl -i -b "$CHECK_DIR/a-old.txt" http://localhost:3000/auth/me`
    Expected: `401 {"error":"unauthorized"}`.
21. `curl -i -b "$CHECK_DIR/b.txt" http://localhost:3000/auth/me`
    Expected: `200`; device B is still signed in.
22. `curl -i -X POST http://localhost:3000/auth/logout`
    Expected: `401 {"error":"unauthorized"}`.

### Teardown

23. Terminal 2: stop the server with Ctrl+C.
24. Terminal 1: `rm -rf "$CHECK_DIR"`. This removes the temporary database and every cookie file of this scenario.
25. Terminal 1: `unset PW CHECK_DIR DATABASE_URL SESSION_COOKIE_SECURE`
26. Terminal 1: `shasum -a 256 data/inventory.db 2>/dev/null || echo "no working database"`
    Expected: the same output as in step 1; the working database is unchanged.

The cleanup of expired Sessions on login is not checked by hand; the clock-based test covers it.
