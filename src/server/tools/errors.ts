import "server-only";

/** A tool refused its arguments. `pointer` names the field, so the model can repair it. */
export class ToolArgumentError extends Error {
  constructor(
    readonly pointer: string,
    message: string,
  ) {
    super(message);
    this.name = "ToolArgumentError";
  }
}
