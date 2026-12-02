# FixtureOdds for TypeScript and JavaScript

The official client for the [FixtureOdds](https://fixtureodds.com) API: bookmaker odds for football stat markets (fouls, offsides, shots, shots on target, corners and cards: match totals, team totals, handicaps and halves), with every price change stored.

```bash
npm install fixtureodds
```

Node.js 20 or later, Deno and Bun. No dependencies: it uses the built-in `fetch`. Ships ESM, CommonJS and TypeScript types.

## Quick start

```ts
import { FixtureOdds } from "fixtureodds";

const client = new FixtureOdds({ apiKey: "demo" }); // works without an account

const fixtures = await client.listFixtures({ family: "corners", limit: 5 });
for (const fixture of fixtures) {
  console.log(fixture.startsAt, fixture.home, "v", fixture.away);

  const stats = await client.getStats(fixture.id, { family: "corners", period: 0 });
  const total = stats[0]?.periods[0]?.markets.find((m) => m.name === "Corners. Total");
  for (const s of total?.selections.slice(0, 4) ?? []) console.log("  ", s.name, s.line, "@", s.price);
}
```

```text
2026-12-02T17:00:00.000Z 1. Kaiserslautern v Freiburg
   Over 6.5 @ 1.1
   Over 7 @ 1.12
   Over 7.5 @ 1.22
   Over 8 @ 1.26
...
```

The `demo` key sees the next five upcoming fixtures with stat markets, with 7 days of price history, 10 requests a minute and 100 a day per IP address. For everything else, [start the free 3-day trial](https://fixtureodds.com/app/signup), create a key in the dashboard and keep it in your environment:

```bash
export FIXTUREODDS_API_KEY=fo_live_...
```

```ts
const client = new FixtureOdds(); // reads FIXTUREODDS_API_KEY
```

Keep the key on the server: do not ship it in browser code.

## Sites

Each bookmaker is its own API, picked by its site code. Today that is `1xbet`, the default; [the sites page](https://fixtureodds.com/docs/sites) lists what is live. Set it once on the client, or per call:

```ts
const client = new FixtureOdds({ site: "1xbet" });
await client.listLeagues({ site: "1xbet" });
await client.listSites(); // the sites your plan covers
```

## Methods

Each method maps to one endpoint of the [API reference](https://fixtureodds.com/docs/api); responses keep the API's field names and are fully typed.

| Method | Returns |
|---|---|
| `listSites()` | Sites in your plan |
| `listLeagues({ site })` | Leagues tracked on a site |
| `listFixtures({ league, from, to, status, family, limit, cursor })` | A `Page` of fixtures, by kick-off |
| `iterFixtures({ ... })` | Every matching fixture, following the cursor |
| `getFixture(fixture)` | One fixture |
| `getMarkets(fixture, { family, period, includeClosed, format })` | Current prices, grouped by market |
| `getStats(fixture, { family, period, includeClosed, format })` | Stat markets only, by family and period |
| `getFixtureHistory(fixture, { family, since, limit, cursor, format })` | A `Page` of the fixture's price changes, oldest first |
| `iterFixtureHistory(fixture, { ... })` | All of them |
| `getSelectionHistory(selection, { from, to, limit, cursor, format })` | A `Page` of one selection's price points |
| `iterSelectionHistory(selection, { ... })` | All of them |
| `listPlans()` | Plans and prices (no key sent) |
| `getCoverage()` | Leagues and fixture counts per site (no key sent) |

`from`, `to` and `since` take a `Date` or an ISO 8601 string. `format` is `"decimal"` (default), `"american"` or `"fractional"`. `period` is 0 for the full match, 1 for the first half, 2 for the second. Every call also takes `site`.

### How a line moved

```ts
const [fixture] = (await client.listFixtures({ family: "fouls", limit: 1 })).data;
const stats = await client.getStats(fixture!.id, { family: "fouls", period: 0 });
const total = stats[0]!.periods[0]!.markets.find((m) => m.name.endsWith("Total"))!;
const over = total.selections.find((s) => s.name.startsWith("Over"))!;

for await (const point of client.iterSelectionHistory(over.id)) {
  console.log(point.ts, point.price);
}
```

### Pages

List endpoints return a `Page`: iterate over it, or read `page.data`, `page.meta`, `page.nextCursor` and `page.hasMore`. The `iter*` methods are async iterators that fetch the next pages as you go; `limit` sets the page size.

## Errors

Every error extends `FixtureOddsError`. When the API answers with an error, you get an `APIError` subclass with `status`, `code` (the API's error code) and `body`:

| Status | Error | Example codes |
|---|---|---|
| 400 | `BadRequestError` | `invalid_request`, `invalid_cursor` |
| 401 | `AuthenticationError` | `missing_api_key`, `invalid_api_key` |
| 402 | `PaymentRequiredError` | `no_active_plan` |
| 403 | `PermissionDeniedError` | `site_not_in_plan`, `history_not_in_plan`, `demo_limited` |
| 404 | `NotFoundError` | `fixture_not_found`, `selection_not_found` |
| 429 | `RateLimitError` | `rate_limited`, with `scope` (`"minute"` or `"day"`) and `retryAfter` seconds |
| 5xx | `InternalServerError` | |

`APIConnectionError` (and its subclass `APITimeoutError`) means no response came back.

```ts
import { NotFoundError } from "fixtureodds";

try {
  await client.getFixture("ev_aaaaaaaaaaaa");
} catch (error) {
  if (error instanceof NotFoundError) console.log(error.code);
  else throw error;
}
```

## Retries and quota

Server errors, network errors and per-minute rate limits are retried twice by default, waiting as long as the API's `Retry-After` asks (up to 60 seconds) or backing off exponentially. Reaching the daily quota is not retried. Change it with `maxRetries` (0 turns retries off) and the request timeout with `timeout` (milliseconds, default 30000).

After each call, `client.rateLimit` holds your daily quota from the response headers: `limit`, `remaining`, `reset` (a `Date`) and `demo`.

## Configuration

| Option | Default | Environment |
|---|---|---|
| `apiKey` | | `FIXTUREODDS_API_KEY` |
| `site` | `"1xbet"` | |
| `baseUrl` | `https://fixtureodds.com` | `FIXTUREODDS_BASE_URL` |
| `timeout` | `30000` ms | |
| `maxRetries` | `2` | |
| `fetch` | the global `fetch` | |

## AI agents

The same data is available to ChatGPT, Claude, Cursor and other agents through the [FixtureOdds MCP server](https://fixtureodds.com/docs/mcp). More examples are in [fixtureodds/examples](https://github.com/fixtureodds/examples).

## License

MIT. Use of the FixtureOdds API is governed by its [terms](https://fixtureodds.com/legal/terms). FixtureOdds is independent and not affiliated with, endorsed or sponsored by any bookmaker; bookmaker names only say where the prices come from. The data is information for analysis and software, not betting advice. For adults (18+).
