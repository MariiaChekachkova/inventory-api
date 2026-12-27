# 03: Finish the admin:create CLI

**Status:** ready-for-agent

**Spec:** `.scratch/employee-auth/spec.md`

**Blocked by:** 01 (Employee sign-in, current Employee and protection by default)

## What to build

The operator can create an Admin from a terminal with hidden password input and a confirmation, or from a script with the password on standard input. Every failure has a clear message and exit code `1`. The CLI behavior is covered by tests that run the script as a separate process against a temporary database.

## Scope

- **Terminal mode.** When standard input is a terminal, ask for the password with no echo, then ask again to confirm. If the two differ, exit with `1` and create no Admin. Implement with `node:readline` in raw mode, with no new dependency. This replaces the ticket 01 refusal of terminal input.
- **Standard-input mode.** Unchanged from ticket 01: the first line of standard input, without its line ending.
- **Arguments.** A missing `--email` or `--name` exits with `1` and a message that names the missing argument.
- **Errors.** Invalid data exits with `1` and a message that names the invalid field. A taken email (in any letter case) exits with `1` and a message that the email is taken. When the migrations have not been applied, exit with `1` and tell the operator to run `npm run db:migrate`. No Employee is created on any failure.
- **Output.** On success print the new Admin's id and email and exit with `0`. Never print the password, in any outcome.
- **Rules.** The CLI never takes the password from arguments or the environment, may run at any time (also when Admins exist), always creates the Admin Role, uses the same `DATABASE_URL` as `db:migrate`, and never accepts lighter hashing parameters.
- **README.** Document the finished CLI: terminal mode, piped mode, exit codes.

## Acceptance criteria

- [ ] Missing `--email` or `--name`: exit code `1`, message names the argument, no Employee created.
- [ ] Success: exit code `0`, id and email printed, the output does not contain the password; the created Employee signs in through `POST /auth/login`, and `GET /auth/me` shows `"role":"admin"`.
- [ ] Taken email in a different letter case: exit code `1`, message says the email is taken, no second Employee created.
- [ ] Invalid email, invalid name, password of 14 or 129 characters: exit code `1`, message names the field, no Employee created.
- [ ] Database without migrations: exit code `1`, message tells the operator to run `npm run db:migrate`.
- [ ] Creating an Admin through the create function applies the same validation and `email_taken` rules as `POST /employees`.
- [ ] The CLI process tests use a separate temporary SQLite file per test and remove it afterwards.
- [ ] The CLI process tests run sequentially with the other production-parameter tests, never in parallel with each other.
- [ ] Manual terminal checks below pass.
- [ ] `npm test` and `npm run typecheck` pass.
- [ ] README is updated.

## Testing seams

1. HTTP through `createApp`: after a CLI run, open the same temporary file with `createApp`, sign in and call `GET /auth/me`.
3. The Employees module's create function: same validation and `email_taken` rules as `POST /employees`.
5. CLI password reading with injected streams: standard-input mode.
8. The CLI as a separate process: arguments, password on standard input, `DATABASE_URL` pointed at a temporary SQLite file; exit code, output streams and resulting database state.

Hidden input and confirmation in a terminal are not covered by any seam and are checked by hand.

## Manual check

Part A is the manual check of the terminal mode, which no automated test covers. Part B checks the result through the API. Run every command from the repo root. The scenario uses a fresh temporary directory for its database and cookie files, so the working database (`DATABASE_URL` from `.env`, or `./data/inventory.db`) is never touched. Variables exported in the shell take precedence over `.env`.

### Setup

Terminal 1:

1. `shasum -a 256 data/inventory.db 2>/dev/null || echo "no working database"` and note the output.
2. `export CHECK_DIR="$(mktemp -d)" && echo "$CHECK_DIR"`
3. `export DATABASE_URL="$CHECK_DIR/manual-check.db" SESSION_COOKIE_SECURE=false`

### Part A: terminal

4. `npm run admin:create -- --email admin@shop.test --name "Anna Admin"` before any migration.
   Expected: exit code `1` and a message to run `npm run db:migrate`.
5. `npm run db:migrate`
   Expected: the migrations apply; `ls "$CHECK_DIR"` shows `manual-check.db`.
6. `npm run admin:create -- --name "Anna Admin"`
   Expected: exit code `1`, the message names `--email`.
7. `npm run admin:create -- --email admin@shop.test --name "Anna Admin"`, type `correct horse battery staple`, Enter, then type `correct horse battery stapel`, Enter.
   Expected: nothing is echoed while typing; a confirmation prompt appears; the script reports that the passwords do not match; exit code `1`.
8. Repeat step 7 with the same password twice.
   Expected: nothing is echoed; id and email printed; exit code `0`.
9. `npm run admin:create -- --email ADMIN@shop.test --name "Anna Again"`, type the same password twice.
   Expected: exit code `1`, the message says the email is taken.
10. `npm run admin:create -- --email admin2@shop.test --name "Short"`, type `short` twice.
    Expected: exit code `1`, the message names the password field.

### Part B: API

Terminal 2:

11. `export DATABASE_URL="<CHECK_DIR printed in step 2>/manual-check.db" SESSION_COOKIE_SECURE=false`
12. `npm run dev`

Terminal 1:

13. `curl -i -c "$CHECK_DIR/jar.txt" -X POST http://localhost:3000/auth/login -H 'Content-Type: application/json' -d '{"email":"admin@shop.test","password":"correct horse battery staple"}'`
    Expected: `204` with `Set-Cookie`.
14. `curl -i -b "$CHECK_DIR/jar.txt" http://localhost:3000/auth/me`
    Expected: `200`, `"email":"admin@shop.test"`, `"name":"Anna Admin"`, `"role":"admin"`.
15. `curl -i -X POST http://localhost:3000/auth/login -H 'Content-Type: application/json' -d '{"email":"admin2@shop.test","password":"short"}'`
    Expected: `401 {"error":"invalid_credentials"}`; the Employee from step 10 was not created.

### Teardown

16. Terminal 2: stop the server with Ctrl+C.
17. Terminal 1: `rm -rf "$CHECK_DIR"`. This removes the temporary database and every cookie file of this scenario.
18. Terminal 1: `unset PW CHECK_DIR DATABASE_URL SESSION_COOKIE_SECURE`
19. Terminal 1: `shasum -a 256 data/inventory.db 2>/dev/null || echo "no working database"`
    Expected: the same output as in step 1; the working database is unchanged.
