import { createInterface, emitKeypressEvents } from "node:readline";

export interface PasswordStreams {
  input: NodeJS.ReadableStream & { isTTY?: boolean; setRawMode?: (mode: boolean) => unknown };
  /** Where the prompts go in terminal mode. Unused in standard-input mode. */
  output: NodeJS.WritableStream;
}

/**
 * Reads the password.
 * - Terminal mode (`input` is a TTY): asks with no echo, then asks again to confirm.
 *   Rejects when the two differ.
 * - Standard-input mode: the first line of `input`, without its line ending.
 */
export async function readPassword(streams: PasswordStreams): Promise<string> {
  if (!streams.input.isTTY) return readFirstLine(streams.input);

  const [password, confirmation] = await readHidden(streams, ["Password: ", "Confirm password: "]);
  if (password !== confirmation) throw new Error("The passwords do not match.");
  return password;
}

function readFirstLine(input: PasswordStreams["input"]): Promise<string> {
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

interface Key {
  name?: string;
  ctrl?: boolean;
  meta?: boolean;
}

/**
 * Reads one line per prompt from a terminal in raw mode, so the typed characters are not
 * echoed. One listener serves all prompts, so pasted text with several line endings is
 * split across the prompts and nothing is lost.
 */
function readHidden({ input, output }: PasswordStreams, prompts: string[]): Promise<string[]> {
  if (typeof input.setRawMode !== "function") {
    return Promise.reject(new Error("Standard input is a terminal without raw mode support."));
  }
  const setRawMode = input.setRawMode.bind(input);

  return new Promise((resolve, reject) => {
    const lines: string[] = [];
    // Code points, so Backspace removes a whole character, also outside the BMP.
    let typed: string[] = [];
    let done = false;

    const finish = (error?: Error) => {
      done = true;
      input.removeListener("keypress", onKeypress);
      setRawMode(false);
      input.pause();
      if (error) {
        output.write("\n");
        reject(error);
      } else {
        resolve(lines);
      }
    };

    const onKeypress = (text: string | undefined, key: Key | undefined) => {
      if (done) return;
      if (key?.ctrl && key.name === "c") return finish(new Error("Cancelled."));
      if (key?.ctrl && key.name === "d" && typed.length === 0) {
        return finish(new Error("No password entered."));
      }
      if (key?.name === "return" || key?.name === "enter") {
        lines.push(typed.join(""));
        typed = [];
        output.write("\n");
        if (lines.length === prompts.length) return finish();
        output.write(prompts[lines.length]);
        return;
      }
      if (key?.name === "backspace") {
        typed.pop();
        return;
      }
      // Escape sequences (arrow keys and similar) arrive with no text; control characters are ignored.
      if (text === undefined || key?.ctrl || key?.meta) return;
      for (const char of text) {
        if (!/\p{Cc}/u.test(char)) typed.push(char);
      }
    };

    output.write(prompts[0]);
    emitKeypressEvents(input);
    setRawMode(true);
    input.on("keypress", onKeypress);
    input.resume();
  });
}
