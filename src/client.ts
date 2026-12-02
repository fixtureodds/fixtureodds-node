import {
  APIConnectionError,
  APIError,
  APITimeoutError,
  FixtureOddsError,
  InternalServerError,
  RateLimitError,
  errorFromResponse,
} from "./errors.js";
import type {
  Coverage,
  Fixture,
  FixtureHistoryMeta,
  FixtureHistoryParams,
  League,
  ListFixturesParams,
  Market,
  PageMeta,
  Plan,
  PriceChange,
  PriceParams,
  PricePoint,
  SelectionHistoryMeta,
  SelectionHistoryParams,
  Site,
  SiteParams,
  StatsFamily,
  TimeInput,
} from "./types.js";
import { VERSION } from "./version.js";

export const DEFAULT_BASE_URL = "https://fixtureodds.com";
export const DEFAULT_SITE = "1xbet";

/** Longest wait, in seconds, before retrying a rate-limited request; a longer one (the daily quota) throws. */
const MAX_RETRY_WAIT = 60;
const RETRY_STATUSES = new Set([500, 502, 503, 504]);

export interface ClientOptions {
  /** Your API key. Default: the `FIXTUREODDS_API_KEY` environment variable. Use `"demo"` to try the API without an account. */
  apiKey?: string;
  /** The site (bookmaker) every call uses unless it passes its own. Default `1xbet`. */
  site?: string;
  /** Default: `FIXTUREODDS_BASE_URL`, or `https://fixtureodds.com`. */
  baseUrl?: string;
  /** Request timeout in milliseconds. Default 30000. */
  timeout?: number;
  /** How many times to retry server errors, network errors and per-minute rate limits. Default 2; 0 turns retries off. */
  maxRetries?: number;
  /** A `fetch` implementation. Default: the global `fetch`. */
  fetch?: typeof fetch;
}

/** The daily quota, from the headers of the last authenticated response. */
export interface RateLimit {
  /** Requests allowed per UTC day. */
  limit: number;
  /** Requests left today. */
  remaining: number;
  /** When the quota resets (next 00:00 UTC). */
  reset: Date;
  /** The response came from the demo key. */
  demo: boolean;
}

type Query = Record<string, string | number | boolean | TimeInput | readonly string[] | undefined>;

/** One page of a list. Iterate over it for its items; the client's `iter*` methods follow `nextCursor` for you. */
export class Page<T, M extends PageMeta = PageMeta> implements Iterable<T> {
  constructor(
    readonly data: T[],
    readonly meta: M,
  ) {}

  get nextCursor(): string | null {
    return typeof this.meta.nextCursor === "string" && this.meta.nextCursor ? this.meta.nextCursor : null;
  }

  get hasMore(): boolean {
    return this.nextCursor !== null;
  }

  [Symbol.iterator](): Iterator<T> {
    return this.data[Symbol.iterator]();
  }
}

function env(name: string): string | undefined {
  const process = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  return process?.env?.[name] || undefined;
}

function segment(value: string | number): string {
  const text = String(value);
  if (!text) throw new FixtureOddsError("Path parameters cannot be empty.");
  return encodeURIComponent(text);
}

function formatParam(value: Exclude<Query[string], undefined>): string {
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.join(",");
  return String(value);
}

function rateLimitFrom(headers: Headers): RateLimit | null {
  const limit = Number(headers.get("x-ratelimit-limit"));
  const remaining = Number(headers.get("x-ratelimit-remaining"));
  const reset = Number(headers.get("x-ratelimit-reset"));
  if (!headers.has("x-ratelimit-limit") || ![limit, remaining, reset].every(Number.isFinite)) return null;
  return { limit, remaining, reset: new Date(reset * 1000), demo: headers.get("x-fixtureodds-demo") === "true" };
}

function backoff(attempt: number): number {
  return Math.min(0.5 * 2 ** attempt, 8) * (0.75 + Math.random() * 0.25);
}

/** Seconds to wait before retrying after `error`, or `null` to throw it. */
function retryWait(error: unknown, attempt: number): number | null {
  if (error instanceof RateLimitError) {
    if (error.scope === "day") return null;
    const wait = error.retryAfter ?? backoff(attempt);
    return wait <= MAX_RETRY_WAIT ? wait : null;
  }
  if (error instanceof InternalServerError) return RETRY_STATUSES.has(error.status) ? backoff(attempt) : null;
  if (error instanceof APIConnectionError) return backoff(attempt);
  return null;
}

/**
 * Client for the FixtureOdds API.
 *
 * ```ts
 * import { FixtureOdds } from "fixtureodds";
 *
 * const client = new FixtureOdds(); // reads FIXTUREODDS_API_KEY; { apiKey: "demo" } to try it
 * const page = await client.listFixtures({ family: "corners", limit: 5 });
 * for (const fixture of page) console.log(fixture.home, "v", fixture.away);
 * ```
 */
export class FixtureOdds {
  readonly apiKey: string;
  readonly site: string;
  readonly baseUrl: string;
  readonly timeout: number;
  readonly maxRetries: number;
  /** The daily quota from the last authenticated response; `null` before the first one. */
  rateLimit: RateLimit | null = null;
  readonly #fetch: typeof fetch;

  constructor(options: ClientOptions = {}) {
    const apiKey = options.apiKey || env("FIXTUREODDS_API_KEY") || env("FIXTUREODDS_KEY");
    if (!apiKey) {
      throw new FixtureOddsError(
        'No API key. Pass { apiKey } or set FIXTUREODDS_API_KEY. To try the API without an account, use { apiKey: "demo" }.',
      );
    }
    const fetchImpl = options.fetch ?? globalThis.fetch;
    if (typeof fetchImpl !== "function") {
      throw new FixtureOddsError("No fetch implementation found. Use Node.js 20 or later, or pass { fetch }.");
    }
    this.apiKey = apiKey;
    this.site = options.site ?? DEFAULT_SITE;
    this.baseUrl = (options.baseUrl || env("FIXTUREODDS_BASE_URL") || DEFAULT_BASE_URL).replace(/\/+$/, "");
    this.timeout = options.timeout ?? 30_000;
    this.maxRetries = Math.max(0, options.maxRetries ?? 2);
    this.#fetch = fetchImpl;
  }

  // Sites

  /** The sites (bookmakers) your plan covers. */
  async listSites(): Promise<Site[]> {
    return (await this.get<{ data: Site[] }>("/api/v1/sites")).data;
  }

  /** The leagues tracked on a site, by name. */
  async listLeagues(params: SiteParams = {}): Promise<League[]> {
    return (await this.get<{ data: League[] }>(`${this.sitePath(params.site)}/leagues`)).data;
  }

  // Fixtures

  /** One page of fixtures, by kick-off time. Without `status`, scheduled and live matches. */
  async listFixtures(params: ListFixturesParams = {}): Promise<Page<Fixture>> {
    const { site, status, ...query } = params;
    const body = await this.get<{ data: Fixture[]; meta: PageMeta }>(`${this.sitePath(site)}/fixtures`, {
      ...query,
      status,
    });
    return new Page(body.data, body.meta);
  }

  /** Every fixture matching the filters, following the cursor. `limit` is the page size. */
  iterFixtures(params: Omit<ListFixturesParams, "cursor"> = {}): AsyncGenerator<Fixture> {
    return this.paginate((cursor) => this.listFixtures({ ...params, cursor }));
  }

  /** One fixture by id (`ev_…`). */
  async getFixture(fixture: string, params: SiteParams = {}): Promise<Fixture> {
    return (await this.get<{ data: Fixture }>(`${this.sitePath(params.site)}/fixtures/${segment(fixture)}`)).data;
  }

  // Prices

  /** Current prices of a fixture, grouped by market in the bookmaker's order. */
  async getMarkets(fixture: string, params: PriceParams = {}): Promise<Market[]> {
    const { site, ...query } = params;
    const path = `${this.sitePath(site)}/fixtures/${segment(fixture)}/markets`;
    return (await this.get<{ data: Market[] }>(path, query)).data;
  }

  /** Current prices of the statistic markets only, grouped by family and then by period. */
  async getStats(fixture: string, params: PriceParams = {}): Promise<StatsFamily[]> {
    const { site, ...query } = params;
    const path = `${this.sitePath(site)}/fixtures/${segment(fixture)}/stats`;
    return (await this.get<{ data: StatsFamily[] }>(path, query)).data;
  }

  // History

  /** One page of a fixture's price changes, oldest first, from `since` (default: as far back as your plan goes). */
  async getFixtureHistory(
    fixture: string,
    params: FixtureHistoryParams = {},
  ): Promise<Page<PriceChange, FixtureHistoryMeta>> {
    const { site, ...query } = params;
    const path = `${this.sitePath(site)}/fixtures/${segment(fixture)}/history`;
    const body = await this.get<{ data: PriceChange[]; meta: FixtureHistoryMeta }>(path, query);
    return new Page(body.data, body.meta);
  }

  /** Every price change of a fixture, following the cursor. */
  iterFixtureHistory(fixture: string, params: Omit<FixtureHistoryParams, "cursor"> = {}): AsyncGenerator<PriceChange> {
    return this.paginate((cursor) => this.getFixtureHistory(fixture, { ...params, cursor }));
  }

  /** One page of a selection's price history, oldest first. Selection ids come from `getMarkets` and `getStats`. */
  async getSelectionHistory(
    selection: number,
    params: SelectionHistoryParams = {},
  ): Promise<Page<PricePoint, SelectionHistoryMeta>> {
    const { site, ...query } = params;
    const path = `${this.sitePath(site)}/selections/${segment(selection)}/history`;
    const body = await this.get<{ data: PricePoint[]; meta: SelectionHistoryMeta }>(path, query);
    return new Page(body.data, body.meta);
  }

  /** A selection's whole price history in the window, following the cursor. */
  iterSelectionHistory(
    selection: number,
    params: Omit<SelectionHistoryParams, "cursor"> = {},
  ): AsyncGenerator<PricePoint> {
    return this.paginate((cursor) => this.getSelectionHistory(selection, { ...params, cursor }));
  }

  // Public, no key sent

  /** The plans on sale, with their quotas and features. */
  async listPlans(): Promise<Plan[]> {
    return (await this.get<{ plans: Plan[] }>("/api/plans", {}, false)).plans;
  }

  /** Every site with its tracked leagues and upcoming fixture counts. */
  async getCoverage(): Promise<Coverage> {
    return this.get<Coverage>("/api/coverage", {}, false);
  }

  // Plumbing

  private sitePath(site: string | undefined): string {
    return `/api/v1/${segment(site || this.site)}`;
  }

  private async *paginate<T>(fetchPage: (cursor: string | undefined) => Promise<Page<T, PageMeta>>): AsyncGenerator<T> {
    let cursor: string | undefined;
    do {
      const page = await fetchPage(cursor);
      yield* page.data;
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
  }

  /** Waits before a retry. A method so tests can replace it. */
  protected sleep(seconds: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, seconds * 1000));
  }

  private async get<T>(path: string, query: Query = {}, auth = true): Promise<T> {
    const url = new URL(this.baseUrl + path);
    for (const [name, value] of Object.entries(query)) {
      if (value !== undefined && value !== null) url.searchParams.set(name, formatParam(value));
    }
    const headers: Record<string, string> = {
      Accept: "application/json",
      "User-Agent": `fixtureodds-node/${VERSION}`,
    };
    if (auth) headers.Authorization = `Bearer ${this.apiKey}`;

    for (let attempt = 0; ; attempt++) {
      let failure: unknown;
      try {
        return await this.send<T>(url, headers, auth);
      } catch (error) {
        failure = error;
      }
      const wait = attempt < this.maxRetries ? retryWait(failure, attempt) : null;
      if (wait === null) throw failure;
      await this.sleep(wait);
    }
  }

  private async send<T>(url: URL, headers: Record<string, string>, auth: boolean): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeout);
    try {
      let response: Response;
      try {
        response = await this.#fetch(url, { method: "GET", headers, signal: controller.signal });
      } catch (error) {
        throw controller.signal.aborted
          ? new APITimeoutError(`Request timed out after ${this.timeout} ms.`, { cause: error })
          : new APIConnectionError(`Could not reach the FixtureOdds API: ${String(error)}`, { cause: error });
      }
      if (auth) this.rateLimit = rateLimitFrom(response.headers) ?? this.rateLimit;
      if (!response.ok) throw await errorFromResponse(response);
      const text = await response.text().catch((error: unknown) => {
        throw controller.signal.aborted
          ? new APITimeoutError(`Request timed out after ${this.timeout} ms.`, { cause: error })
          : new APIConnectionError(`The response was cut off: ${String(error)}`, { cause: error });
      });
      try {
        return JSON.parse(text) as T;
      } catch {
        throw new APIError("The response was not JSON.", {
          status: response.status,
          code: "invalid_response",
          body: null,
          headers: response.headers,
        });
      }
    } finally {
      clearTimeout(timer);
    }
  }
}
