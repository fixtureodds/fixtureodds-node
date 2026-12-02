import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  APIConnectionError,
  APIError,
  APITimeoutError,
  AuthenticationError,
  BadRequestError,
  FixtureOdds,
  FixtureOddsError,
  InternalServerError,
  NotFoundError,
  PaymentRequiredError,
  PermissionDeniedError,
  RateLimitError,
  VERSION,
  type ClientOptions,
  type Fixture,
} from "../src/index.js";

const FIXTURE: Fixture = {
  id: "ev_q7mxk2r4bt9a",
  league: { id: "lg_k3j9p2m7q4xa", name: "England. Premier League" },
  home: "Riverside United",
  away: "Kingsport City",
  startsAt: "2026-12-05T15:00:00Z",
  status: "scheduled",
  families: ["fouls", "corners"],
  pricedAt: "2026-12-05T14:52:07Z",
};
const QUOTA = { "x-ratelimit-limit": "300", "x-ratelimit-remaining": "299", "x-ratelimit-reset": "1796256000" };

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
const ok = (data: unknown, meta: Record<string, unknown> = {}, headers: Record<string, string> = {}) =>
  json(200, { data, meta }, { ...QUOTA, ...headers });
const fail = (status: number, code: string, message = "nope", extra: Record<string, unknown> = {}) =>
  json(status, { error: { code, message, ...extra } });

type Handler = (url: URL, init: RequestInit) => Response | Promise<Response>;

let sleeps: number[];
beforeEach(() => {
  sleeps = [];
  vi.spyOn(FixtureOdds.prototype as unknown as { sleep: (s: number) => Promise<void> }, "sleep").mockImplementation(
    async (seconds: number) => {
      sleeps.push(seconds);
    },
  );
  vi.stubEnv("FIXTUREODDS_API_KEY", "");
  vi.stubEnv("FIXTUREODDS_KEY", "");
  vi.stubEnv("FIXTUREODDS_BASE_URL", "");
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

function make(handler: Handler, options: ClientOptions = {}) {
  const seen: Array<{ url: URL; headers: Headers }> = [];
  const fetch = (async (input: URL | RequestInfo, init: RequestInit = {}) => {
    const url = new URL(String(input));
    seen.push({ url, headers: new Headers(init.headers) });
    return handler(url, init);
  }) as typeof globalThis.fetch;
  return { client: new FixtureOdds({ apiKey: "fo_live_test", fetch, ...options }), seen };
}

describe("options", () => {
  it("needs a key and suggests the demo key", () => {
    expect(() => new FixtureOdds()).toThrow(FixtureOddsError);
    expect(() => new FixtureOdds()).toThrow('{ apiKey: "demo" }');
  });

  it("reads the key and base URL from the environment", () => {
    vi.stubEnv("FIXTUREODDS_KEY", "fo_live_old");
    expect(new FixtureOdds().apiKey).toBe("fo_live_old");
    vi.stubEnv("FIXTUREODDS_API_KEY", "fo_live_env");
    vi.stubEnv("FIXTUREODDS_BASE_URL", "http://localhost:8080/");
    const client = new FixtureOdds();
    expect(client.apiKey).toBe("fo_live_env");
    expect(client.baseUrl).toBe("http://localhost:8080");
    expect(new FixtureOdds({ apiKey: "demo", baseUrl: "https://example.test//" }).baseUrl).toBe("https://example.test");
  });

  it("keeps VERSION in step with package.json", () => {
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string };
    expect(VERSION).toBe(pkg.version);
  });
});

describe("requests", () => {
  it("sends the key, a user agent and the default site", async () => {
    const { client, seen } = make(() => ok([FIXTURE], { site: "1xbet", count: 1, nextCursor: null }));
    const page = await client.listFixtures();
    const request = seen[0]!;
    expect(request.url.origin + request.url.pathname).toBe("https://fixtureodds.com/api/v1/1xbet/fixtures");
    expect(request.headers.get("authorization")).toBe("Bearer fo_live_test");
    expect(request.headers.get("user-agent")).toBe(`fixtureodds-node/${VERSION}`);
    expect(request.headers.get("accept")).toBe("application/json");
    expect(page.data).toEqual([FIXTURE]);
    expect([...page]).toEqual([FIXTURE]);
    expect(page.hasMore).toBe(false);
  });

  it("formats query parameters", async () => {
    const { client, seen } = make(() => ok([], { nextCursor: null }));
    await client.listFixtures({
      site: "otherbook",
      league: "lg_k3j9p2m7q4xa",
      from: new Date(Date.UTC(2026, 11, 5, 12)),
      to: "2026-12-07",
      status: ["scheduled", "live"],
      family: "corners",
      limit: 200,
    });
    const url = seen[0]!.url;
    expect(url.pathname).toBe("/api/v1/otherbook/fixtures");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      league: "lg_k3j9p2m7q4xa",
      from: "2026-12-05T12:00:00.000Z",
      to: "2026-12-07",
      status: "scheduled,live",
      family: "corners",
      limit: "200",
    });
  });

  it("calls the price endpoints", async () => {
    const { client, seen } = make(() => ok([]));
    await client.getMarkets("ev_q7mxk2r4bt9a", { family: "fouls", period: 0, includeClosed: true, format: "american" });
    await client.getStats("ev_q7mxk2r4bt9a", { includeClosed: false });
    expect(seen[0]!.url.pathname).toBe("/api/v1/1xbet/fixtures/ev_q7mxk2r4bt9a/markets");
    expect(Object.fromEntries(seen[0]!.url.searchParams)).toEqual({
      family: "fouls",
      period: "0",
      includeClosed: "true",
      format: "american",
    });
    expect(seen[1]!.url.pathname).toBe("/api/v1/1xbet/fixtures/ev_q7mxk2r4bt9a/stats");
    expect(seen[1]!.url.search).toBe("?includeClosed=false");
  });

  it("escapes path segments", async () => {
    const { client, seen } = make(() => ok(FIXTURE));
    await client.getFixture("ev_a/../b?x");
    expect(seen[0]!.url.pathname).toBe("/api/v1/1xbet/fixtures/ev_a%2F..%2Fb%3Fx");
  });

  it("calls the history endpoints", async () => {
    const { client, seen } = make(() => ok([], { nextCursor: null }));
    await client.getFixtureHistory("ev_q7mxk2r4bt9a", { since: "2026-12-01T09:30:00+03:00", family: "corners" });
    await client.getSelectionHistory(48213907, { from: "2026-12-01", to: "2026-12-05T15:00:00Z", limit: 10 });
    expect(seen[0]!.url.pathname).toBe("/api/v1/1xbet/fixtures/ev_q7mxk2r4bt9a/history");
    expect(seen[0]!.url.searchParams.get("since")).toBe("2026-12-01T09:30:00+03:00");
    expect(seen[1]!.url.pathname).toBe("/api/v1/1xbet/selections/48213907/history");
    expect(Object.fromEntries(seen[1]!.url.searchParams)).toEqual({
      from: "2026-12-01",
      to: "2026-12-05T15:00:00Z",
      limit: "10",
    });
  });

  it("sends no key to the public endpoints", async () => {
    const { client, seen } = make((url) =>
      url.pathname === "/api/plans"
        ? json(200, { plans: [{ code: "pro" }] })
        : json(200, { generatedAt: "2026-12-02T12:00:00Z", sites: [] }),
    );
    expect(await client.listPlans()).toEqual([{ code: "pro" }]);
    expect((await client.getCoverage()).sites).toEqual([]);
    expect(seen.every((r) => !r.headers.has("authorization"))).toBe(true);
    expect(client.rateLimit).toBeNull();
  });

  it("keeps the quota headers", async () => {
    const { client } = make(() => ok([], {}, { "x-fixtureodds-demo": "true" }));
    await client.listSites();
    expect(client.rateLimit).toEqual({
      limit: 300,
      remaining: 299,
      reset: new Date("2026-12-03T00:00:00Z"),
      demo: true,
    });
  });
});

describe("pagination", () => {
  it("follows the cursor", async () => {
    const { client, seen } = make((url) =>
      url.searchParams.get("cursor") === "c2"
        ? ok([{ ...FIXTURE, id: "ev_bbbbbbbbbbbb" }], { nextCursor: null })
        : ok([FIXTURE], { nextCursor: "c2" }),
    );
    const ids: string[] = [];
    for await (const fixture of client.iterFixtures({ family: "fouls", limit: 1 })) ids.push(fixture.id);
    expect(ids).toEqual(["ev_q7mxk2r4bt9a", "ev_bbbbbbbbbbbb"]);
    expect(seen.map((r) => r.url.searchParams.get("cursor"))).toEqual([null, "c2"]);
    expect(seen.every((r) => r.url.searchParams.get("family") === "fouls")).toBe(true);
  });

  it("is lazy and covers both history endpoints", async () => {
    const points = [{ ts: "2026-12-01T09:10:00Z", price: 1.95, blocked: false }];
    const { client, seen } = make((url) => ok(points, { nextCursor: url.searchParams.has("cursor") ? null : "n" }));
    const iterator = client.iterSelectionHistory(48213907);
    expect(seen).toHaveLength(0);
    const all = [];
    for await (const point of iterator) all.push(point);
    expect(all).toEqual([...points, ...points]);
    const changes = [];
    for await (const change of client.iterFixtureHistory("ev_q7mxk2r4bt9a")) changes.push(change);
    expect(changes).toHaveLength(2);
  });
});

describe("errors", () => {
  it.each([
    [400, "invalid_request", BadRequestError],
    [401, "invalid_api_key", AuthenticationError],
    [402, "no_active_plan", PaymentRequiredError],
    [403, "demo_limited", PermissionDeniedError],
    [404, "fixture_not_found", NotFoundError],
  ] as const)("maps %i %s", async (status, code, ErrorClass) => {
    const { client, seen } = make(() => fail(status, code, "explained"));
    const error = await client.getFixture("ev_q7mxk2r4bt9a").catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ErrorClass);
    expect(error).toBeInstanceOf(APIError);
    expect(error).toMatchObject({ status, code, name: ErrorClass.name, message: `${status} ${code}: explained` });
    expect(seen).toHaveLength(1);
    expect(sleeps).toEqual([]);
  });

  it("reads non-JSON error bodies", async () => {
    const { client } = make(() => new Response("error code: 1010", { status: 403, statusText: "Forbidden" }));
    const error = (await client.listSites().catch((e: unknown) => e)) as PermissionDeniedError;
    expect(error).toBeInstanceOf(PermissionDeniedError);
    expect(error.code).toBe("http_403");
    expect(error.message).toBe("403 http_403: error code: 1010");
    expect(error.body).toBeNull();
  });

  it("does not echo HTML pages", async () => {
    const { client } = make(() => new Response("<html>Bad gateway</html>", { status: 502, statusText: "Bad Gateway" }), {
      maxRetries: 0,
    });
    await expect(client.listSites()).rejects.toThrow("502 http_502: Bad Gateway");
  });

  it("treats a non-JSON success as an error", async () => {
    const { client } = make(() => new Response("<html>challenge</html>", { status: 200 }));
    await expect(client.listSites()).rejects.toMatchObject({ code: "invalid_response" });
  });
});

describe("retries", () => {
  it("retries server errors", async () => {
    const replies = [new Response(null, { status: 503 }), fail(500, "internal"), ok([{ code: "1xbet", name: "1xBet" }])];
    const { client, seen } = make(() => replies.shift()!);
    expect(await client.listSites()).toEqual([{ code: "1xbet", name: "1xBet" }]);
    expect(seen).toHaveLength(3);
    expect(sleeps).toHaveLength(2);
    expect(sleeps.every((s) => s > 0 && s <= 8)).toBe(true);
  });

  it("stops at maxRetries", async () => {
    const { client, seen } = make(() => new Response(null, { status: 503 }), { maxRetries: 1 });
    await expect(client.listSites()).rejects.toBeInstanceOf(InternalServerError);
    expect(seen).toHaveLength(2);
  });

  it("waits out a per-minute limit", async () => {
    const replies = [fail(429, "rate_limited", "slow down", { scope: "minute", retryAfter: 7 }), ok([])];
    const { client, seen } = make(() => replies.shift()!);
    expect(await client.listSites()).toEqual([]);
    expect(sleeps).toEqual([7]);
    expect(seen).toHaveLength(2);
  });

  it("uses the Retry-After header", async () => {
    const replies = [json(429, { error: { code: "rate_limited", message: "slow" } }, { "retry-after": "3" }), ok([])];
    const { client } = make(() => replies.shift()!);
    await client.listSites();
    expect(sleeps).toEqual([3]);
  });

  it("does not retry the daily quota or long waits", async () => {
    const day = make(() => fail(429, "rate_limited", "quota", { scope: "day", retryAfter: 3600 }));
    const error = (await day.client.listSites().catch((e: unknown) => e)) as RateLimitError;
    expect(error).toBeInstanceOf(RateLimitError);
    expect(error.scope).toBe("day");
    expect(error.retryAfter).toBe(3600);
    expect(day.seen).toHaveLength(1);

    const long = make(() => fail(429, "rate_limited", "slow", { scope: "minute", retryAfter: 120 }));
    await expect(long.client.listSites()).rejects.toBeInstanceOf(RateLimitError);
    expect(long.seen).toHaveLength(1);
    expect(sleeps).toEqual([]);
  });

  it("retries network errors, then throws", async () => {
    const { client, seen } = make(() => {
      throw new TypeError("fetch failed");
    });
    await expect(client.listSites()).rejects.toThrow(APIConnectionError);
    expect(seen).toHaveLength(3);
    expect(sleeps).toHaveLength(2);
  });

  it("times out", async () => {
    const { client } = make(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
        }),
      { timeout: 20, maxRetries: 0 },
    );
    await expect(client.listSites()).rejects.toBeInstanceOf(APITimeoutError);
  });
});
