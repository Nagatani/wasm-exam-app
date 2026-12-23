// An expected failure with a status and a user-facing message, thrown from
// lib/ or a route: errorHandler answers `{ error: message }` with `status`.
export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
