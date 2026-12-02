/** Base class of every error this library throws. */
export class FixtureOddsError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = new.target.name;
  }
}

/** The request did not reach the API, or no response came back. */
export class APIConnectionError extends FixtureOddsError {}

/** The request timed out. */
export class APITimeoutError extends APIConnectionError {}

/**
 * The API answered with an error status. `code` is the API's error code (`fixture_not_found`,
 * `demo_limited`, …); `body` is the parsed JSON body, or `null` when it was not JSON.
 */
export class APIError extends FixtureOddsError {
  readonly status: number;
  readonly code: string;
  readonly body: unknown;
  readonly headers: Headers;

  constructor(message: string, init: { status: number; code: string; body: unknown; headers: Headers }) {
    super(`${init.status} ${init.code}: ${message}`);
    this.status = init.status;
    this.code = init.code;
    this.body = init.body;
    this.headers = init.headers;
  }
}

/** 400: invalid parameters (`invalid_request`) or cursor (`invalid_cursor`). */
export class BadRequestError extends APIError {}

/** 401: no key (`missing_api_key`), or an invalid or revoked key (`invalid_api_key`). */
export class AuthenticationError extends APIError {}

/** 402: the account has no active plan (`no_active_plan`). */
export class PaymentRequiredError extends APIError {}

/** 403: the plan does not cover this (`site_not_in_plan`, `history_not_in_plan`, …), or the demo key asked for a fixture outside its set (`demo_limited`). */
export class PermissionDeniedError extends APIError {}

/** 404: unknown site, fixture or selection. */
export class NotFoundError extends APIError {}

/** 429: a per-minute limit (`scope: "minute"`) or the daily quota (`scope: "day"`) was reached. */
export class RateLimitError extends APIError {
  /** `"minute"` or `"day"`. */
  readonly scope: string | null;
  /** Seconds until the limit resets. */
  readonly retryAfter: number | null;

  constructor(message: string, init: { status: number; code: string; body: unknown; headers: Headers }) {
    super(message, init);
    const error = errorObject(init.body);
    this.scope = typeof error.scope === "string" ? error.scope : null;
    this.retryAfter = seconds(error.retryAfter) ?? seconds(init.headers.get("retry-after"));
  }
}

/** 5xx: the API or the network in front of it failed. Safe to retry. */
export class InternalServerError extends APIError {}

const BY_STATUS: Record<number, typeof APIError> = {
  400: BadRequestError,
  401: AuthenticationError,
  402: PaymentRequiredError,
  403: PermissionDeniedError,
  404: NotFoundError,
  429: RateLimitError,
};

function errorObject(body: unknown): Record<string, unknown> {
  if (body && typeof body === "object" && "error" in body) {
    const error = (body as { error: unknown }).error;
    if (error && typeof error === "object") return error as Record<string, unknown>;
  }
  return {};
}

function seconds(value: unknown): number | null {
  if (value === null || value === undefined || value === "" || typeof value === "boolean") return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/** Builds the error for a non-2xx response. */
export async function errorFromResponse(response: Response): Promise<APIError> {
  const text = await response.text().catch(() => "");
  let body: unknown = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  const error = errorObject(body);
  const code = typeof error.code === "string" ? error.code : `http_${response.status}`;
  let message = typeof error.message === "string" ? error.message : "";
  if (!message) {
    // Not an API error body: a proxy or CDN page, for example Cloudflare's "error code: 1010".
    const trimmed = text.trim();
    message = trimmed && trimmed.length <= 200 && !trimmed.includes("<") ? trimmed : response.statusText || "Error";
  }
  const status = response.status;
  const ErrorClass = BY_STATUS[status] ?? (status >= 500 ? InternalServerError : APIError);
  return new ErrorClass(message, { status, code, body, headers: response.headers });
}
