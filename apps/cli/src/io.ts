/** Output sinks and JSON serialisation helpers (no colours, Windows cmd safe). */

export interface CliIO {
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
  readonly env: NodeJS.ProcessEnv;
  readonly cwd: string;
}

export function processIO(): CliIO {
  return {
    stdout: (text) => {
      process.stdout.write(`${text}\n`);
    },
    stderr: (text) => {
      process.stderr.write(`${text}\n`);
    },
    env: process.env,
    cwd: process.cwd()
  };
}

/** JSON stringify that converts bigint to decimal strings (stable, no secrets). */
export function toJson(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) => (typeof item === "bigint" ? item.toString() : item), 2);
}

export function printJson(io: CliIO, value: unknown): void {
  io.stdout(toJson(value));
}

/** Print an error line to stderr without stack traces. */
export function printError(io: CliIO, message: string): void {
  io.stderr(`error: ${message}`);
}

export function indent(lines: readonly string[], spaces = 2): string {
  const pad = " ".repeat(spaces);
  return lines.map((line) => `${pad}${line}`).join("\n");
}

export function formatWei(wei: bigint): string {
  return `${wei.toString()} wei`;
}
