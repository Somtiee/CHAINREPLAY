/** Typed CLI errors. Exit codes: 0 success, 1 negative result/runtime failure, 2 usage/guard FAIL. */

export class CliError extends Error {
  readonly exitCode: number;
  readonly code: string;

  constructor(exitCode: number, message: string, code = "CLI_ERROR") {
    super(message);
    this.name = "CliError";
    this.exitCode = exitCode;
    this.code = code;
  }
}

export const EXIT_OK = 0;
export const EXIT_NEGATIVE = 1;
export const EXIT_USAGE = 2;
export const EXIT_GUARD_FAIL = 2;
