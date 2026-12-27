import { createInterface } from "node:readline";

export interface PasswordStreams {
  input: NodeJS.ReadableStream & { isTTY?: boolean };
  /** Where prompts go. Unused in standard-input mode; the terminal mode arrives in ticket 03. */
  output: NodeJS.WritableStream;
}

/**
 * Reads the password from the first line of `input`, without its line ending.
 * Refuses a terminal: hidden terminal input is not implemented yet.
 */
export function readPassword({ input }: PasswordStreams): Promise<string> {
  if (input.isTTY) {
    return Promise.reject(
      new Error(
        "Standard input is a terminal. Pipe the password instead, for example: printf '%s\\n' \"$PW\" | npm run admin:create -- ...",
      ),
    );
  }

  return new Promise((resolve, reject) => {
    const lines = createInterface({ input, terminal: false, crlfDelay: Infinity });
    let settled = false;
    lines.once("line", (line) => {
      settled = true;
      lines.close();
      resolve(line);
    });
    lines.once("close", () => {
      if (!settled) reject(new Error("No password on standard input."));
    });
    input.once("error", (error) => {
      settled = true;
      reject(error);
    });
  });
}
