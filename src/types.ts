/**
 * Response shapes of the FixtureOdds API, with the API's own field names.
 * See https://fixtureodds.com/docs/api.
 */

/** A statistic family: `fouls`, `offsides`, `shots`, `shots_on_target`, `corners` or `yellow_cards`. */
export type Family =
  | "fouls"
  | "offsides"
  | "shots"
  | "shots_on_target"
  | "corners"
  | "yellow_cards"
  | (string & {});

export type OddsFormat = "decimal" | "american" | "fractional";

/** Decimal odds as a number (`1.857`); american (`"-117"`) or fractional (`"6/7"`) as a string; `null` when the market is closed. */
export type Price = number | string | null;

export type FixtureStatus = "scheduled" | "live" | "finished" | "removed";

export interface Site {
  /** The code used in URLs and in `site` options, e.g. `1xbet`. */
  code: string;
  name: string;
}

export interface League {
  id: string;
  name: string;
  country: string | null;
}

export interface Fixture {
  id: string;
  league: { id: string; name: string } | null;
  home: string;
  away: string;
  /** Kick-off, ISO 8601 in UTC. */
  startsAt: string;
  status: FixtureStatus;
  /** Statistic families with open markets. */
  families: Family[];
  /** When prices were last refreshed. */
  pricedAt: string | null;
}

export interface Selection {
  id: number;
  /** As the bookmaker writes it. */
  name: string;
  /** The line (handicap or total), e.g. `24.5`. */
  line: number | null;
  price: Price;
  /** The bookmaker has suspended this selection. */
  blocked: boolean;
  updatedAt: string | null;
}

export interface Market {
  /** As the bookmaker writes it. */
  name: string;
  family: Family | null;
  /** 0 = full match, 1 = first half, 2 = second half. */
  period: number | null;
  isCombo: boolean;
  selections: Selection[];
}

export interface StatsFamily {
  family: Family;
  periods: Array<{
    period: number | null;
    markets: Array<{ name: string; isCombo: boolean; selections: Selection[] }>;
  }>;
}

export interface PricePoint {
  ts: string;
  price: Price;
  blocked: boolean;
}

export interface PriceChange extends PricePoint {
  selectionId: number;
}

export interface Plan {
  code: string;
  name: string;
  kind: "trial" | "subscription";
  /** Price in US dollars, paid as the same amount of USDT. */
  priceUsd: string;
  periodDays: number;
  dailyQuota: number;
  perMinuteLimit: number;
  features: {
    mcp?: boolean;
    historyDays?: number;
    combos?: boolean;
    live?: boolean;
    providers?: string | string[];
    [feature: string]: unknown;
  };
}

export interface Coverage {
  generatedAt: string;
  sites: Array<{
    code: string;
    name: string;
    leagues: number;
    featuredLeagues: number;
    upcomingFixtures: number;
    fixturesWithStatMarkets: number;
    lastPricedAt: string | null;
    leagueList: Array<{ name: string; country: string | null; featured: boolean }>;
  }>;
}

export interface PageMeta {
  site: string;
  count: number;
  nextCursor: string | null;
  [key: string]: unknown;
}

export interface FixtureHistoryMeta extends PageMeta {
  fixture: string;
  format: OddsFormat;
  since: string;
}

export interface SelectionHistoryMeta extends PageMeta {
  selection: number;
  fixture: string;
  format: OddsFormat;
  from: string;
  to: string;
}

/** A point in time: a `Date`, or an ISO 8601 string (a date-time with offset, or a date). */
export type TimeInput = Date | string;

export interface SiteParams {
  /** Site code; defaults to the client's `site`. */
  site?: string;
}

export interface ListFixturesParams extends SiteParams {
  /** League id (`lg_…`). */
  league?: string;
  /** Earliest kick-off (inclusive). */
  from?: TimeInput;
  /** Latest kick-off (exclusive). */
  to?: TimeInput;
  /** Statuses, or `"any"`. Default: scheduled and live. */
  status?: FixtureStatus | "any" | FixtureStatus[] | (string & {});
  /** Only fixtures with open markets of this statistic family. */
  family?: Family;
  /** Page size, 1 to 200 (default 50). */
  limit?: number;
  cursor?: string;
}

export interface PriceParams extends SiteParams {
  family?: Family;
  /** 0 = full match, 1 = first half, 2 = second half. */
  period?: number;
  /** Also return selections whose market is closed (price `null`). */
  includeClosed?: boolean;
  format?: OddsFormat;
}

export interface FixtureHistoryParams extends SiteParams {
  family?: Family;
  /** Earliest change (inclusive). Default: as far back as your plan's history goes. */
  since?: TimeInput;
  /** Page size, 1 to 2000 (default 500). */
  limit?: number;
  cursor?: string;
  format?: OddsFormat;
}

export interface SelectionHistoryParams extends SiteParams {
  from?: TimeInput;
  to?: TimeInput;
  /** Page size, 1 to 5000 (default 1000). */
  limit?: number;
  cursor?: string;
  format?: OddsFormat;
}
