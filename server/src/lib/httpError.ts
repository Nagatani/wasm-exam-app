// An expected failure with a status and a user-facing message, thrown from
// lib/ or a route: errorHandler answers `{ error: message }` with `status`.
export class HttpError extends Error {
  status: number;
  /** More for the response than its `error`. */
  body: object | undefined;
  constructor(status: number, message: string, body?: object) {
    super(message);
    this.status = status;
    this.body = body;
  }
}
