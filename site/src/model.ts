// Pure functions over the daily items the API returns. The alert thresholds match backend/ingest/analysis.py.

export interface Day {
  date: string;
  total: number;
  services: Record<string, number>;
  projects: Record<string, number>;
  usageTypes: Record<string, number>;
  // Each project and each service split by the other groups; missing on days imported before the ingest stored them.
  byProject?: Record<string, { services: Record<string, number>; usageTypes: Record<string, number> }>;
  byService?: Record<string, { projects: Record<string, number>; usageTypes: Record<string, number> }>;
}
/** What a detail page is about: one project or one service. */
export interface Focus {
  kind: "project" | "service";
  name: string;
}
export type Group = "services" | "projects" | "usageTypes";
export type Range = "7d" | "14d" | "30d" | "MTD";

export const RANGES: Range[] = ["7d", "14d", "30d", "MTD"];
const RANGE_DAYS: Record<string, number> = { "7d": 7, "14d": 14, "30d": 30 };
export const TRAILING_DAYS = 7;
const MIN_PRIOR_DAYS = 5; // of the 7 before the last week; fewer would make every change look huge
const SPIKE_FACTOR = 2;
const SPIKE_MIN = 0.5;
export const OTHER = "Other";
export const UNATTRIBUTED = "unattributed";
// A project's or service's cost on days with no split (see focusDays).
export const NOT_SPLIT = "Not split";

export function shiftDate(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function sortDays(days: Day[]): Day[] {
  return [...days].sort((a, b) => a.date.localeCompare(b.date));
}

/** The days inside a range that ends on the newest day we have (there is no same-day figure). */
export function inRange(days: Day[], range: Range): Day[] {
  const sorted = sortDays(days);
  const latest = sorted.at(-1);
  if (!latest) return [];
  if (range === "MTD") return sorted.filter((d) => d.date.startsWith(latest.date.slice(0, 7)));
  const from = shiftDate(latest.date, 1 - (RANGE_DAYS[range] ?? 14));
  return sorted.filter((d) => d.date >= from);
}

export function sumGroup(days: Day[], group: Group): Record<string, number> {
  const totals: Record<string, number> = {};
  for (const day of days) for (const [key, cost] of Object.entries(day[group])) totals[key] = (totals[key] ?? 0) + cost;
  return totals;
}

const FOCUS = {
  project: { group: "projects", field: "byProject", by: "services" },
  service: { group: "services", field: "byService", by: "projects" },
} as const;

/** The group a focus's page breaks its cost down by, besides usage types: a project's services, a service's projects. */
export const byGroup = (focus: Focus): Group => FOCUS[focus.kind].by;

/**
 * One project's or service's days in the Day shape, so the same sums and charts work on them. `missing` counts the days
 * that cost it something but have no split (imported before the split was stored, or too small that day to keep one):
 * their cost shows under NOT_SPLIT, so the chart and lists still add up.
 */
export function focusDays(days: Day[], focus: Focus): { days: Day[]; missing: number } {
  const { group, field, by } = FOCUS[focus.kind];
  let missing = 0;
  const mine = days.map((day) => {
    const total = day[group][focus.name] ?? 0;
    const split: Partial<Record<Group, Record<string, number>>> | undefined = day[field]?.[focus.name];
    if (!split && Math.abs(total) >= 0.005) missing += 1;
    const unsplit: Record<string, number> = Math.abs(total) >= 0.005 ? { [NOT_SPLIT]: total } : {};
    const out: Day = { date: day.date, total, services: {}, projects: {}, usageTypes: split?.usageTypes ?? unsplit };
    out[group] = { [focus.name]: total };
    out[by] = split?.[by] ?? unsplit;
    return out;
  });
  return { days: mine, missing };
}

export const projectHref = (name: string) => `#/breakdown/${encodeURIComponent(name)}`;
export const serviceHref = (name: string) => `#/service/${encodeURIComponent(name)}`;

/** The project or service a "/breakdown/<project>" or "/service/<service>" path is about, or null. */
export function focusOf(path: string): Focus | null {
  const match = /^\/(breakdown|service)\/(.+)$/.exec(path);
  if (!match?.[2]) return null;
  try {
    return { kind: match[1] === "service" ? "service" : "project", name: decodeURIComponent(match[2]) };
  } catch {
    return null; // a malformed escape
  }
}

/** Each usage type's service (the one it cost most under), from the days' service splits. */
export function usageServices(days: Day[]): Record<string, string> {
  const costs: Record<string, Record<string, number>> = {};
  for (const day of days)
    for (const [service, split] of Object.entries(day.byService ?? {}))
      for (const [usage, cost] of Object.entries(split.usageTypes)) {
        const per = (costs[usage] ??= {});
        per[service] = (per[service] ?? 0) + cost;
      }
  const out: Record<string, string> = {};
  for (const [usage, per] of Object.entries(costs)) {
    const top = ranked(per)[0];
    if (top) out[usage] = top[0];
  }
  return out;
}

/** Where a row of a group links: a project or service to its page, a usage type to its service's page. None for Other. */
export function linkFor(group: Group, days: Day[]): (name: string) => string | undefined {
  const services = group === "usageTypes" ? usageServices(days) : {};
  return (name) => {
    if (name === OTHER || name === NOT_SPLIT) return undefined;
    if (group === "projects") return projectHref(name);
    if (group === "services") return serviceHref(name);
    const service = services[name];
    return service ? serviceHref(service) : undefined;
  };
}

export function ranked(totals: Record<string, number>): [string, number][] {
  return Object.entries(totals).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

export interface Stack {
  names: string[]; // the top keys by cost, then "Other" when anything was folded in
  rows: { date: string; total: number; parts: number[] }[]; // parts line up with names
}

/** Daily cost split into the top `top` keys and everything else. Negative lines (credits) fold into the total only. */
export function stack(days: Day[], group: Group, top = 5): Stack {
  const names = ranked(sumGroup(days, group))
    .filter(([, cost]) => cost > 0)
    .slice(0, top)
    .map(([name]) => name);
  const rest = days.some((d) => Object.entries(d[group]).some(([k, cost]) => cost > 0 && !names.includes(k)));
  const all = rest ? [...names, OTHER] : names;
  const rows = days.map((day) => {
    const parts = all.map(() => 0);
    for (const [key, cost] of Object.entries(day[group])) {
      const at = names.indexOf(key);
      const slot = at >= 0 ? at : all.length - 1;
      if (cost > 0 && slot >= 0) parts[slot] = (parts[slot] ?? 0) + cost;
    }
    return { date: day.date, total: day.total, parts };
  });
  return { names: all, rows };
}

/** Cost of the last 7 days, of the 7 before, and the change between them (null with too few earlier days). */
export function weekOverWeek(days: Day[]): { recent: number; prior: number; pct: number | null } {
  const latest = sortDays(days).at(-1);
  if (!latest) return { recent: 0, prior: 0, pct: null };
  const split = shiftDate(latest.date, 1 - TRAILING_DAYS);
  const before = shiftDate(split, -TRAILING_DAYS);
  const sum = (list: Day[]) => list.reduce((total, d) => total + d.total, 0);
  const prior = days.filter((d) => d.date >= before && d.date < split);
  const recent = sum(days.filter((d) => d.date >= split));
  const was = sum(prior);
  return { recent, prior: was, pct: prior.length >= MIN_PRIOR_DAYS && was > 0 ? ((recent - was) / was) * 100 : null };
}

export interface Mover {
  name: string;
  delta: number;
  pct: number | null; // null when the key had no cost in the earlier week
  cost?: number; // the key's own cost, set by drivers()
}

/** Keys whose cost changed most between the last 7 days and the 7 before. Null until two weeks exist. */
export function movers(days: Day[], group: Group = "services", limit = 5): Mover[] | null {
  const sorted = sortDays(days);
  const latest = sorted.at(-1);
  if (!latest) return null;
  const split = shiftDate(latest.date, 1 - TRAILING_DAYS);
  const before = shiftDate(split, -TRAILING_DAYS);
  const recent = sumGroup(
    sorted.filter((d) => d.date >= split),
    group,
  );
  const prior = sumGroup(
    sorted.filter((d) => d.date >= before && d.date < split),
    group,
  );
  if (sorted.filter((d) => d.date >= before && d.date < split).length < MIN_PRIOR_DAYS) return null;
  const keys = new Set([...Object.keys(recent), ...Object.keys(prior)]);
  return [...keys]
    .map((name) => {
      const delta = (recent[name] ?? 0) - (prior[name] ?? 0);
      const was = prior[name] ?? 0;
      return { name, delta, pct: was > 0 ? (delta / was) * 100 : null };
    })
    .filter((m) => Math.abs(m.delta) >= 0.005)
    .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta) || a.name.localeCompare(b.name))
    .slice(0, limit);
}

export interface Forecast {
  spent: number;
  projected: number;
  low: number;
  high: number;
}

function daysInMonth(month: string): number {
  return new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
}

/** Month-end projection: spend so far plus the average day for the days left (range after a week of days). */
export function forecast(days: Day[]): Forecast | null {
  const sorted = sortDays(days);
  const latest = sorted.at(-1);
  if (!latest) return null;
  const month = latest.date.slice(0, 7);
  const mine = sorted.filter((d) => d.date.startsWith(month));
  const spent = mine.reduce((sum, d) => sum + d.total, 0);
  const left = daysInMonth(month) - Number(latest.date.slice(8));
  const mean = spent / mine.length;
  const projected = spent + mean * left;
  let spread = 0;
  if (mine.length >= TRAILING_DAYS) {
    const variance = mine.reduce((sum, d) => sum + (d.total - mean) ** 2, 0) / mine.length;
    spread = Math.sqrt(variance) * Math.sqrt(left);
  }
  return { spent, projected, low: Math.max(projected - spread, spent), high: projected + spread };
}

export interface Baseline {
  usual: number; // average total of the days before
  services: Record<string, number>;
  usageTypes: Record<string, number>;
}

/** The average of the 7 days before `date`, or null with fewer than 7 (the backend alerts wait the same way). */
export function baseline(days: Day[], date: string): Baseline | null {
  const before = sortDays(days)
    .filter((d) => d.date < date)
    .slice(-TRAILING_DAYS);
  if (before.length < TRAILING_DAYS) return null;
  const average = (group: Group) =>
    Object.fromEntries(Object.entries(sumGroup(before, group)).map(([k, v]) => [k, v / before.length]));
  return {
    usual: before.reduce((sum, d) => sum + d.total, 0) / before.length,
    services: average("services"),
    usageTypes: average("usageTypes"),
  };
}

export function isSpike(total: number, usual: number): boolean {
  return total > usual * SPIKE_FACTOR && total - usual > SPIKE_MIN;
}

/** Each key's own cost and signed change against its baseline, largest change first. Keys that cost something are kept even when unchanged. */
export function drivers(current: Record<string, number>, usual: Record<string, number>, limit = 6): Mover[] {
  const keys = new Set([...Object.keys(current), ...Object.keys(usual)]);
  return [...keys]
    .map((name) => ({ name, cost: current[name] ?? 0, delta: (current[name] ?? 0) - (usual[name] ?? 0), pct: null }))
    .filter((m) => Math.abs(m.delta) >= 0.005 || Math.abs(m.cost) >= 0.005)
    .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta) || a.name.localeCompare(b.name))
    .slice(0, limit);
}

/** The newest day in the list that spiked, with its baseline; null when none did. */
export function latestSpike(days: Day[], within = 14): { day: Day; base: Baseline } | null {
  const sorted = sortDays(days).slice(-within);
  for (const day of sorted.reverse()) {
    const base = baseline(days, day.date);
    if (base && isSpike(day.total, base.usual)) return { day, base };
  }
  return null;
}

/** "AmazonBedrock" -> "Amazon Bedrock", "AWSLambda" -> "AWS Lambda". Tag values and usage types pass through. */
export function friendly(name: string): string {
  return name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2");
}

const REGION_CODES: Record<string, string> = {
  USE1: "us-east-1", USE2: "us-east-2", USW1: "us-west-1", USW2: "us-west-2", CAN1: "ca-central-1", SAE1: "sa-east-1",
  EUW1: "eu-west-1", EUW2: "eu-west-2", EUW3: "eu-west-3", EUC1: "eu-central-1", EUN1: "eu-north-1",
  APS1: "ap-southeast-1", APS2: "ap-southeast-2", APN1: "ap-northeast-1", APN2: "ap-northeast-2", APS3: "ap-south-1",
};
const CODES = Object.keys(REGION_CODES).join("|");
const PREFIXED = new RegExp(`^(${CODES})-(.+)$`);
const HOP = new RegExp(`^(${CODES})-AWS-(In|Out)-Bytes$`); // traffic between two regions
const HOME_REGION = "us-east-2";
const USAGE_NAMES: Record<string, string> = {
  "InputTokenCount-Units": "Input tokens", // Bedrock, billed through the marketplace: MP:<region>_ is dropped first
  "OutputTokenCount-Units": "Output tokens",
  "DataTransfer-Out-Bytes": "Data transfer out",
  "DataTransfer-In-Bytes": "Data transfer in",
  "DataTransfer-xAZ-Out-Bytes": "Data transfer between zones (out)",
  "DataTransfer-xAZ-In-Bytes": "Data transfer between zones (in)",
  "CloudFront-Out-Bytes": "CloudFront data out",
  "CloudFront-In-Bytes": "CloudFront data in",
  "Lambda-GB-Second": "Lambda compute",
  "Lambda-GB-Second-ARM": "Lambda compute (ARM)",
  Request: "Lambda requests",
  "Request-ARM": "Lambda requests (ARM)",
  "TimedStorage-ByteHrs": "Storage",
  "TimedPITRStorage-ByteHrs": "Point-in-time recovery storage",
  "EBS:SnapshotArchiveStorage": "EBS snapshot archive storage",
  ApiGatewayHttpRequest: "API Gateway HTTP requests",
  "AWSSecretsManager-Secrets": "Secrets Manager secrets",
  AWSSecretsManagerAPIRequest: "Secrets Manager API requests",
  APIRequest: "API requests",
  "KMS-Requests": "KMS requests",
  StateTransition: "State transitions",
  "XRay-TracesStored": "X-Ray traces stored",
  CognitoEssentialsMAU: "Cognito monthly active users",
  "VendedLog-Bytes": "Vended logs",
  ScheduledInvocation: "Scheduled invocations",
};

/** "USE2-MP:USE2_InputTokenCount-Units" -> "Input tokens". Names outside the home region say which one; unknown names are tidied, never hidden. */
export function usageLabel(name: string): string {
  const prefixed = PREFIXED.exec(name);
  const named = /^((?:us|eu|ap|ca|sa)-[a-z]+-\d)-(.+)$/.exec(name);
  const region = prefixed ? REGION_CODES[prefixed[1] ?? ""] : named?.[1];
  const rest = ((prefixed ?? named)?.[2] ?? name).replace(/^MP:[A-Z0-9]+_/, "");
  const hop = HOP.exec(rest);
  const label = hop
    ? `Data transfer ${hop[2] === "In" ? "from" : "to"} ${REGION_CODES[hop[1] ?? ""]}`
    : (USAGE_NAMES[rest] ??
      friendly(rest.replace(/[:-]+/g, " "))
        .split(/\s+/)
        .filter(Boolean)
        .map((word, i) => (i === 0 || word === word.toUpperCase() ? word : word.toLowerCase())) // sentence case, acronyms kept
        .join(" ")
        .replace(/^./, (c) => c.toUpperCase()));
  return region && region !== HOME_REGION ? `${label} (${region})` : label;
}

/** An API stage with a known project reads "<project> API". An ARN without its partition, service, region and account, and without a "table/" or "inference-profile/" type prefix ("Orders"); a Bedrock model ID without its "us.anthropic." region and vendor prefix; other IDs pass through; no ID gets a label. */
export function shortResource(id: string, project?: string): string {
  if (id === "" || id.startsWith("(")) return "(no resource ID)";
  return shortenModel(shortenArn(id, project));
}

const MODEL_PREFIX = /^[a-z]{2,6}\.anthropic\./; // "us.", "eu.", "apac.", "global." inference profiles

function shortenModel(id: string): string {
  return id.replace(MODEL_PREFIX, "") || id; // never an empty name
}

function shortenArn(id: string, project?: string): string {
  const parts = id.split(":");
  if (parts[0] !== "arn" || parts.length <= 5 || !parts[5]) return id;
  const resource = parts.slice(5).join(":");
  if (project && parts[2] === "apigateway" && /^\/apis\/[a-z0-9]+\/stages\//.test(resource)) return `${project} API`; // the API ID alone says nothing
  return resource.replace(/^(inference-profile|table)\//, "") || resource; // never an empty name
}

export function money(value: number, digits = 2): string {
  const sign = value < 0 ? "-" : "";
  return `${sign}$${Math.abs(value).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

export function signedMoney(value: number): string {
  return `${value < 0 ? "-" : "+"}${money(Math.abs(value))}`;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export function shortDate(date: string): string {
  return `${MONTHS[Number(date.slice(5, 7)) - 1]} ${Number(date.slice(8))}`;
}

export interface Coverage {
  month: string;
  total: number;
  tagged: number;
  untagged: number;
  pct: number; // share of the cost that carries a project tag
}

/** How much of a month's cost has a project tag, from the daily items. Null when the month has no days. */
export function tagCoverage(days: Day[], month: string): Coverage | null {
  const mine = days.filter((d) => d.date.startsWith(month));
  if (mine.length === 0) return null;
  const total = mine.reduce((sum, d) => sum + d.total, 0);
  const untagged = Math.min(Math.max(sumGroup(mine, "projects")[UNATTRIBUTED] ?? 0, 0), Math.max(total, 0));
  const tagged = total - untagged;
  return { month, total, tagged, untagged, pct: total > 0 ? (tagged / total) * 100 : 100 };
}

export const NOT_ITEMISED = "Not itemised";

/** A 0 to 1 fraction as a whole percent; a positive fraction under 1% reads "<1%" rather than "0%". */
export function percentLabel(fraction: number): string {
  return fraction > 0 && fraction < 0.005 ? "<1%" : `${Math.round(fraction * 100)}%`;
}
// Spend AWS bills without a taggable resource: Claude models billed through the marketplace ("(Amazon Bedrock Edition)", or
// the older "Bedrock Claude ..." names), the Cost Explorer API, tax and AWS Support. Native Amazon Bedrock spend can be tagged.
const CANNOT_TAG = /\(Amazon Bedrock Edition\)|^Bedrock Claude|cost explorer|^tax$|^AWS Support/i;

export interface ServiceUntagged {
  service: string;
  cost: number;
  share: number; // of all untagged spend this month, 0 to 1
  ofService: number | null; // of this service's own spend, 0 to 1; null when the service total is unknown
  fix: "tag" | "cannot" | "mixed"; // a tag can fix it, it cannot, or the row is a mix of services
}

/**
 * Untagged spend per service, largest first, from the month's top untagged resources plus the smaller remainder.
 * `spend` is each service's total for the same month. The remainder comes last as "Not itemised": it mixes services.
 */
export function untaggedByService(
  resources: { service: string; cost: number }[],
  otherCost: number,
  spend: Record<string, number>,
): ServiceUntagged[] {
  const totals: Record<string, number> = {};
  for (const r of resources) if (r.cost > 0) totals[r.service] = (totals[r.service] ?? 0) + r.cost;
  const rest = otherCost > 0 ? otherCost : 0; // otherCount only words the row; the dollars count either way
  const all = Object.values(totals).reduce((sum, c) => sum + c, rest);
  if (all <= 0) return [];
  const rows: ServiceUntagged[] = ranked(totals).map(([service, cost]) => {
    const own = spend[service] ?? 0;
    return { service, cost, share: cost / all, ofService: own > 0 ? Math.min(1, cost / own) : null, fix: CANNOT_TAG.test(friendly(service)) ? "cannot" : "tag" };
  });
  if (rest > 0) rows.push({ service: NOT_ITEMISED, cost: rest, share: rest / all, ofService: null, fix: "mixed" });
  return rows;
}

export function previousMonth(month: string): string {
  return new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 2, 1)).toISOString().slice(0, 7);
}

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export function monthName(month: string): string {
  return `${MONTH_NAMES[Number(month.slice(5, 7)) - 1]} ${month.slice(0, 4)}`;
}

/** One free-tier allowance for the current month, as the ingest stores it from the AWS Free Tier API. */
export interface FreeTierUsage {
  service: string;
  operation: string;
  usageType: string;
  region: string;
  unit: string;
  type: string; // "Always Free", "12 Months Free", "Free Trial"
  limit: number;
  actual: number;
  forecast: number; // AWS's month-end projection, never below usage so far
}
export type Allowance = "over" | "watch" | "ok";

export function allowance(u: FreeTierUsage): Allowance {
  if (u.actual > u.limit) return "over";
  return u.forecast > u.limit ? "watch" : "ok";
}

/** Worst first (over, then projected to run out), then by how much of the limit is projected to be used. */
export function sortAllowances(usages: FreeTierUsage[]): FreeTierUsage[] {
  const order: Record<Allowance, number> = { over: 0, watch: 1, ok: 2 };
  return [...usages].sort(
    (a, b) => order[allowance(a)] - order[allowance(b)] || b.forecast / b.limit - a.forecast / a.limit || a.service.localeCompare(b.service),
  );
}

/** The date the month's pace reaches the limit (the same pace for every remaining day), or null when it will not within the month. */
export function runsOutOn(u: FreeTierUsage, month: string, today: number): string | null {
  const perDay = u.actual / Math.max(today, 1);
  if (perDay <= 0 || u.actual >= u.limit) return null;
  const day = today + Math.ceil((u.limit - u.actual) / perDay);
  const last = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
  return day > last ? null : `${month}-${String(day).padStart(2, "0")}`;
}

/** "5.8", "820,000": whole numbers once large, two decimals when small. */
export function amount(value: number): string {
  return Math.abs(value) >= 100 ? Math.round(value).toLocaleString("en-US") : String(Math.round(value * 100) / 100);
}

/** Days until the UTC month containing `now` resets, counting today (on the last day it is 1). */
export function daysUntilReset(now: Date): number {
  const last = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate();
  return last - now.getUTCDate() + 1;
}

export type FreshLevel = "fresh" | "aging" | "stale";
export const AGING_HOURS = 12;
export const STALE_HOURS = 24;

/** How old the export is: under 12 hours is fresh, under 24 aging, and older stale (the export or the ingest may have stopped). */
export function freshLevel(exportAt: string, now: Date): FreshLevel {
  const hours = (now.getTime() - new Date(exportAt).getTime()) / 3_600_000;
  return hours >= STALE_HOURS ? "stale" : hours >= AGING_HOURS ? "aging" : "fresh";
}

/** "42m ago", "5h ago", or for a stale export "2 days old"; a clock slightly ahead of AWS's reads "0m ago". */
export function ageLabel(iso: string, now: Date): string {
  const minutes = Math.max(0, Math.floor((now.getTime() - new Date(iso).getTime()) / 60_000));
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < STALE_HOURS) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days} ${days === 1 ? "day" : "days"} old`;
}

/** "8:26 AM" in the viewer's time zone. */
export function clock(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
}

/** "Oct 28, 8:26 AM" in the viewer's time zone. */
export function stamp(iso: string): string {
  return new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

export interface WasteFinding {
  key: string;
  check: string;
  region: string;
  id: string;
  summary: string;
  detail: string;
  monthly: number | null; // list-price estimate; null when there is no direct dollar figure (log groups, untagged)
  firstSeen: string; // YYYY-MM-DD
  new: boolean;
}

/** The latest weekly scan as GET /waste returns it; `{}` (no scannedAt) before the first scan has run. */
export interface WasteScan {
  scannedAt?: string;
  total?: number; // every finding; `findings` holds at most the largest 300
  newCount?: number;
  monthly?: number;
  counts?: Record<string, number>;
  checkMonthly?: Record<string, number>;
  errors?: string[];
  findings?: WasteFinding[];
}

export const WASTE_CHECKS = [
  { id: "idle-nat", label: "Idle NAT gateways" },
  { id: "idle-lb", label: "Idle load balancers" },
  { id: "unattached-ebs", label: "Unattached EBS volumes" },
  { id: "unattached-eip", label: "Unattached Elastic IPs" },
  { id: "stopped-instance", label: "Stopped instances" },
  { id: "old-snapshot", label: "Old snapshots (90+ days)" },
  { id: "no-retention", label: "Log groups, no retention" },
  { id: "untagged", label: "Untagged resources" },
] as const;

export const WASTE_REGIONS = ["us-east-1", "us-east-2"] as const;

export interface CheckTile {
  id: string;
  label: string;
  count: number;
  detail: string;
}

/** One tile per check, the ones that found something first (in the scan's order otherwise). */
export function checkTiles(scan: WasteScan): CheckTile[] {
  const tiles = WASTE_CHECKS.map((c) => {
    const count = scan.counts?.[c.id] ?? 0;
    const monthly = scan.checkMonthly?.[c.id] ?? 0;
    let detail = "none";
    if (count > 0) {
      detail = `${count} found`;
      if (monthly > 0) detail += ` · ${money(monthly)}/mo`;
      else if (c.id === "no-retention") detail += " · cost grows";
    }
    return { id: c.id, label: c.label, count, detail };
  });
  return [...tiles.filter((t) => t.count > 0), ...tiles.filter((t) => t.count === 0)];
}

/** The saving column: dollars when estimated, otherwise a pill that says why there is no figure. */
export function findingSaving(f: Pick<WasteFinding, "check" | "monthly">): { text: string; cost: boolean } {
  if (f.monthly !== null && f.monthly !== undefined) return { text: `${money(f.monthly)}/mo`, cost: true };
  return { text: f.check === "no-retention" ? "grows" : "no direct cost", cost: false };
}

export type RegionFilter = string; // "all" or a region

/** The two scanned regions, plus "global" when a finding has no region (an untagged IAM role, say). */
export function regionOptions(findings: WasteFinding[]): string[] {
  const extra = [...new Set(findings.map((f) => f.region))].filter((r) => !(WASTE_REGIONS as readonly string[]).includes(r)).sort();
  return [...WASTE_REGIONS, ...extra];
}

export function filterFindings(findings: WasteFinding[], region: RegionFilter): WasteFinding[] {
  return region === "all" ? findings : findings.filter((f) => f.region === region);
}

/** Findings counted but not listed, because the stored item keeps only the largest 300. */
export function unlistedFindings(scan: WasteScan): number {
  return Math.max(0, (scan.total ?? 0) - (scan.findings?.length ?? 0));
}

/** "Sun Nov 22" for a scan time (UTC date, like the other pages). */
export function scanDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.getUTCDay()]} ${shortDate(d.toISOString().slice(0, 10))}`;
}
