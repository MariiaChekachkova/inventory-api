import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { readPassword } from "../src/cli/read-password.js";

function streams(text: string) {
  const input = new PassThrough();
  const output = new PassThrough();
  input.end(text);
  return { input, output };
}

describe("readPassword in standard-input mode", () => {
  it("returns the first line without its line ending", async () => {
    await expect(readPassword(streams("correct horse battery staple\nsecond line\n"))).resolves.toBe(
      "correct horse battery staple",
    );
  });

  it("strips a CRLF line ending", async () => {
    await expect(readPassword(streams("pässwörd with spaces \r\n"))).resolves.toBe(
      "pässwörd with spaces ",
    );
  });

  it("returns a last line that has no line ending", async () => {
    await expect(readPassword(streams("no newline at end"))).resolves.toBe("no newline at end");
  });

  it("rejects empty input", async () => {
    await expect(readPassword(streams(""))).rejects.toThrow(/standard input/);
  });

  it("refuses a terminal and tells the operator to pipe the password", async () => {
    const input = Object.assign(new PassThrough(), { isTTY: true });
    await expect(readPassword({ input, output: new PassThrough() })).rejects.toThrow(/pipe/i);
  });
});
