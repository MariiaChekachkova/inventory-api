import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";

describe("loadConfig SESSION_COOKIE_SECURE", () => {
  it("defaults to true", () => {
    expect(loadConfig({}).sessionCookieSecure).toBe(true);
  });

  it("accepts true and false", () => {
    expect(loadConfig({ SESSION_COOKIE_SECURE: "true" }).sessionCookieSecure).toBe(true);
    expect(loadConfig({ SESSION_COOKIE_SECURE: "false" }).sessionCookieSecure).toBe(false);
  });

  it.each(["", "TRUE", "1", "yes", "off"])("rejects %j", (value) => {
    expect(() => loadConfig({ SESSION_COOKIE_SECURE: value })).toThrow(
      /SESSION_COOKIE_SECURE/,
    );
  });
});
