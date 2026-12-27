import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { createDb, runMigrations } from "../src/db/client.js";
import { createEmployee } from "../src/employees/employees.js";
import { LIGHT_HASH_PARAMS, PASSWORD } from "./helpers.js";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const TSX = join(ROOT, "node_modules", ".bin", "tsx");
const ENTRY = join(ROOT, "src", "cli", "admin-create.ts");

interface CliResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

/** Runs the CLI as a separate process with the password on standard input. */
function runCli(databaseUrl: string, args: string[], stdin: string): Promise<CliResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(TSX, [ENTRY, ...args], {
      cwd: ROOT,
      env: { ...process.env, DATABASE_URL: databaseUrl },
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => (stdout += chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => (stderr += chunk));
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, stdout, stderr }));
    child.stdin.end(stdin);
  });
}

function migrate(databaseUrl: string): void {
  const db = createDb(databaseUrl);
  runMigrations(db);
  db.$client.close();
}

/**
 * Checks through the HTTP seam that the CLI inserted no Employee. A probe Employee is seeded
 * through the create function, signs in, and `GET /auth/me` must show `expectedId`. Employee
 * ids auto-increment and are never reused, so any Employee the CLI had inserted would raise it.
 */
async function expectNextEmployeeId(databaseUrl: string, expectedId: number): Promise<void> {
  const db = createDb(databaseUrl);
  try {
    const probe = { email: "probe@shop.test", password: PASSWORD };
    const seeded = await createEmployee(
      db,
      { ...probe, name: "Probe", role: "worker" },
      { hashParams: LIGHT_HASH_PARAMS },
    );
    expect(seeded.ok).toBe(true);

    const app = createApp({ db, clock: () => new Date(), cookieSecure: false });
    const login = await request(app).post("/auth/login").send(probe);
    expect(login.status).toBe(204);
    const me = await request(app).get("/auth/me").set("Cookie", login.headers["set-cookie"]);
    expect(me.body).toMatchObject({ id: expectedId, email: probe.email });
  } finally {
    db.$client.close();
  }
}

const VALID_ARGS = ["--email", "admin@shop.test", "--name", "Anna Admin"];

// Heavy: the CLI always hashes with the production scrypt parameters (about 128 MB).
// Files named *.sequential.test.ts run one at a time (see vitest.config.ts).
describe("admin:create CLI as a separate process", { timeout: 30_000 }, () => {
  let dir: string;
  let databaseUrl: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "admin-cli-"));
    databaseUrl = join(dir, "test.db");
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it.each([
    ["--email", ["--name", "Anna Admin"]],
    ["--name", ["--email", "admin@shop.test"]],
  ])("exits with 1 and names a missing %s", async (missing, args) => {
    migrate(databaseUrl);

    const result = await runCli(databaseUrl, args, `${PASSWORD}\n`);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain(missing);
    await expectNextEmployeeId(databaseUrl, 1);
  });

  it("creates an Admin who can sign in, prints id and email, and never prints the password", async () => {
    migrate(databaseUrl);

    const result = await runCli(databaseUrl, VALID_ARGS, `${PASSWORD}\n`);

    expect(result.code).toBe(0);
    expect(result.stdout).toMatch(/id=1\b/);
    expect(result.stdout).toContain("admin@shop.test");
    expect(result.stdout + result.stderr).not.toContain(PASSWORD);

    const db = createDb(databaseUrl);
    try {
      const app = createApp({ db, clock: () => new Date(), cookieSecure: false });
      const login = await request(app)
        .post("/auth/login")
        .send({ email: "admin@shop.test", password: PASSWORD });
      expect(login.status).toBe(204);

      const me = await request(app).get("/auth/me").set("Cookie", login.headers["set-cookie"]);
      expect(me.status).toBe(200);
      expect(me.body).toMatchObject({ id: 1, email: "admin@shop.test", name: "Anna Admin", role: "admin" });
    } finally {
      db.$client.close();
    }
  });

  it("exits with 1 and says the email is taken when it exists in another letter case", async () => {
    migrate(databaseUrl);
    const db = createDb(databaseUrl);
    await createEmployee(
      db,
      { email: "admin@shop.test", name: "Anna Admin", password: PASSWORD, role: "worker" },
      { hashParams: LIGHT_HASH_PARAMS },
    );
    db.$client.close();

    const result = await runCli(
      databaseUrl,
      ["--email", "ADMIN@Shop.test", "--name", "Anna Again"],
      `${PASSWORD}\n`,
    );

    expect(result.code).toBe(1);
    expect(result.stderr).toMatch(/email is (already )?taken/i);
    expect(result.stdout + result.stderr).not.toContain(PASSWORD);
    await expectNextEmployeeId(databaseUrl, 2);
  });

  it.each([
    ["email", ["--email", "not-an-email", "--name", "Anna Admin"], PASSWORD],
    ["name", ["--email", "admin@shop.test", "--name", "   "], PASSWORD],
    ["password", VALID_ARGS, "p".repeat(14)],
    ["password", VALID_ARGS, "p".repeat(129)],
  ])("exits with 1 and names an invalid %s", async (field, args, password) => {
    migrate(databaseUrl);

    const result = await runCli(databaseUrl, args, `${password}\n`);

    expect(result.code).toBe(1);
    expect(result.stderr).toMatch(new RegExp(`invalid ${field}`, "i"));
    expect(result.stdout + result.stderr).not.toContain(password);
    await expectNextEmployeeId(databaseUrl, 1);
  });

  it.each([
    ["the database file does not exist", () => {}],
    ["the database is empty", (url: string) => createDb(url).$client.close()],
  ])("exits with 1 and tells the operator to run db:migrate when %s", async (_case, setup) => {
    setup(databaseUrl);

    const result = await runCli(databaseUrl, VALID_ARGS, `${PASSWORD}\n`);

    expect(result.code).toBe(1);
    expect(result.stderr).toContain("npm run db:migrate");
    expect(result.stdout + result.stderr).not.toContain(PASSWORD);
  });
});
