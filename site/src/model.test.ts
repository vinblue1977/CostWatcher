import { describe, expect, it } from "vitest";
import { NOT_SPLIT, focusDays, focusOf, linkFor, usageServices, allowance, amount, baseline, daysUntilReset, runsOutOn, sortAllowances, drivers, forecast, friendly, inRange, isSpike, latestSpike, money, monthName, movers, previousMonth, shiftDate, shortResource, ageLabel, freshLevel, usageLabel, stack, tagCoverage, weekOverWeek, checkTiles, filterFindings, findingSaving, scanDate, unlistedFindings, regionOptions, untaggedByService, percentLabel } from "./model";
import type { Day, FreeTierUsage, WasteFinding, WasteScan } from "./model";

function day(date: string, total: number, services: Record<string, number> = { S3: total }, usageTypes: Record<string, number> = {}): Day {
  return { date, total, services, projects: {}, usageTypes };
}
const steady = (n: number, total = 1, from = "2026-10-01") =>
  Array.from({ length: n }, (_, i) => day(shiftDate(from, i), total));

describe("ranges", () => {
  it("ends on the newest day and crosses month boundaries", () => {
    const days = steady(40, 1, "2026-09-01"); // Sep 1 to Oct 10
    expect(inRange(days, "7d").map((d) => d.date)).toEqual(Array.from({ length: 7 }, (_, i) => shiftDate("2026-10-04", i)));
    expect(inRange(days, "MTD")).toHaveLength(10);
    expect(inRange([], "14d")).toEqual([]);
  });
});

describe("stack", () => {
  it("keeps the top keys and folds the rest into Other", () => {
    const days = [day("2026-10-01", 10, { A: 5, B: 3, C: 1, D: 0.5, E: 0.3, F: 0.2 })];
    const s = stack(days, "services", 3);
    expect(s.names).toEqual(["A", "B", "C", "Other"]);
    expect(s.rows[0]?.parts).toEqual([5, 3, 1, 1]);
  });
  it("has no Other column when everything fits", () => {
    expect(stack([day("2026-10-01", 1)], "services").names).toEqual(["S3"]);
  });
});

describe("movers", () => {
  it("compares the last 7 days with the 7 before and waits for the earlier week", () => {
    expect(movers(steady(7))).toBeNull();
    const days = [...steady(7, 1, "2026-10-01"), ...Array.from({ length: 7 }, (_, i) => day(shiftDate("2026-10-08", i), 2, { S3: 1, AmazonBedrock: 1 }))];
    const result = movers(days);
    expect(result?.[0]).toMatchObject({ name: "AmazonBedrock", delta: 7, pct: null });
    expect(result?.find((m) => m.name === "S3")).toBeUndefined(); // unchanged
  });
});

describe("forecast", () => {
  it("projects the average day over the days left", () => {
    const f = forecast([day("2026-10-01", 2), day("2026-10-02", 4)]);
    expect(f).toMatchObject({ spent: 6, projected: 93, low: 93, high: 93 });
  });
  it("opens a range after a week of varying days and never goes below what is spent", () => {
    const f = forecast(Array.from({ length: 7 }, (_, i) => day(shiftDate("2026-10-01", i), i + 1)));
    expect(f && f.low < f.projected && f.projected < f.high && f.low >= f.spent).toBe(true);
  });
  it("uses only the newest month", () => {
    const f = forecast([day("2026-09-30", 100), day("2026-10-01", 1)]);
    expect(f?.spent).toBe(1);
  });
  it("is null with no days", () => expect(forecast([])).toBeNull());
});

describe("spikes", () => {
  it("needs a week of history, then compares with its average", () => {
    expect(baseline(steady(7), "2026-10-07")).toBeNull();
    expect(baseline(steady(7), "2026-10-08")?.usual).toBe(1);
  });
  it("ignores pennies and small rises", () => {
    expect(isSpike(0.4, 0.1)).toBe(false);
    expect(isSpike(1.9, 1)).toBe(false);
    expect(isSpike(4.08, 1.04)).toBe(true);
  });
  it("finds the newest spike and what drove it", () => {
    const days = [...steady(7), day("2026-10-08", 9, { S3: 1, AmazonVPC: 8 }), day("2026-10-09", 1)];
    const found = latestSpike(days);
    expect(found?.day.date).toBe("2026-10-08");
    const moved = drivers(found!.day.services, found!.base.services);
    expect(moved[0]).toMatchObject({ name: "AmazonVPC", delta: 8, cost: 8 });
  });
  it("keeps unchanged keys that cost something, after the movers", () => {
    const moved = drivers({ S3: 1, EC2: 50, Gone: 0 }, { S3: 2, EC2: 50, Gone: 0 });
    expect(moved.map((m) => m.name)).toEqual(["S3", "EC2"]);
    expect(moved[1]).toMatchObject({ delta: 0, cost: 50 });
  });
});

describe("formatting", () => {
  it("splits service codes into words", () => {
    expect(friendly("AmazonBedrock")).toBe("Amazon Bedrock");
    expect(friendly("AWSLambda")).toBe("AWS Lambda");
    expect(friendly("web")).toBe("web");
  });
  it("formats money with the sign in front", () => {
    expect(money(1234.5)).toBe("$1,234.50");
    expect(money(-0.5)).toBe("-$0.50");
  });
});

describe("week over week", () => {
  it("compares the last 7 days with the 7 before and waits for enough earlier days", () => {
    expect(weekOverWeek(steady(10)).pct).toBeNull(); // 3 earlier days
    const days = [...steady(7, 1, "2026-10-01"), ...steady(7, 2, "2026-10-08")];
    expect(weekOverWeek(days)).toMatchObject({ recent: 14, prior: 7, pct: 100 });
  });
  it("shows no movers on a thin earlier week", () => {
    expect(movers(steady(9))).toBeNull();
  });
});

describe("tag coverage", () => {
  const tagged = (date: string, total: number, untagged: number): Day => ({ ...day(date, total), projects: { web: total - untagged, unattributed: untagged } });
  it("splits a month's cost into tagged and untagged, and ignores other months", () => {
    const days = [tagged("2026-09-30", 100, 100), tagged("2026-10-01", 10, 3), tagged("2026-10-02", 10, 1)];
    const result = tagCoverage(days, "2026-10");
    expect(result).toMatchObject({ total: 20, untagged: 4, tagged: 16 });
    expect(result?.pct).toBeCloseTo(80);
  });
  it("is null with no days and fully tagged when nothing was spent", () => {
    expect(tagCoverage([], "2026-10")).toBeNull();
    expect(tagCoverage([day("2026-10-01", 0)], "2026-10")?.pct).toBe(100);
  });
  it("never reports more untagged than the total (credits)", () => {
    expect(tagCoverage([tagged("2026-10-01", 5, 9)], "2026-10")).toMatchObject({ untagged: 5, tagged: 0, pct: 0 });
  });
});

describe("months", () => {
  it("steps back across a year and names the month", () => {
    expect(previousMonth("2026-10")).toBe("2026-09");
    expect(previousMonth("2027-01")).toBe("2026-12");
    expect(monthName("2026-10")).toBe("October 2026");
  });
});

describe("shortResource", () => {
  it("drops the partition, service, region and account from an ARN", () => {
    expect(shortResource("arn:aws:dynamodb:us-east-2:235316001927:table/Orders")).toBe("Orders");
    expect(shortResource("arn:aws:bedrock:us-east-2:235316001927:inference-profile/us.anthropic.claude-haiku-4-5-20251001-v1:0")).toBe("claude-haiku-4-5-20251001-v1:0"); // the region and vendor prefix go too
    expect(shortResource("arn:aws:ec2:us-east-2:235316001927:snapshot/snap-0b83668ed568ac9b3")).toBe("snapshot/snap-0b83668ed568ac9b3"); // only table/ and inference-profile/ are dropped
    expect(shortResource("arn:aws:secretsmanager:us-east-2:235316001927:secret:google/secrets-CX4YJR")).toBe("secret:google/secrets-CX4YJR");
  });
  it("drops the region and vendor prefix from a bare Bedrock model ID", () => {
    expect(shortResource("us.anthropic.claude-opus-4-5-20251101-v1:0")).toBe("claude-opus-4-5-20251101-v1:0");
    expect(shortResource("global.anthropic.claude-sonnet-4-6-v1:0")).toBe("claude-sonnet-4-6-v1:0");
    expect(shortResource("us.anthropic.")).toBe("us.anthropic."); // never an empty name
  });
  it("names an API stage by its project, and leaves it alone without one", () => {
    expect(shortResource("arn:aws:apigateway:us-east-2::/apis/4u2uhqbi7e/stages/$default", "portfolio-tracker")).toBe("portfolio-tracker API");
    expect(shortResource("arn:aws:apigateway:us-east-2::/apis/4u2uhqbi7e/stages/$default")).toBe("/apis/4u2uhqbi7e/stages/$default"); // the ARN, shortened
    expect(shortResource("vol-1", "portfolio-tracker")).toBe("vol-1"); // only API stages are renamed
  });
  it("leaves other IDs alone and labels a missing one", () => {
    expect(shortResource("cdk-hnb659fds-assets-235316001927-us-east-2")).toBe("cdk-hnb659fds-assets-235316001927-us-east-2");
    expect(shortResource("arn:aws:s3:::my-bucket")).toBe("my-bucket"); // S3 ARNs have no region or account
    expect(shortResource("arn:aws:s3:::")).toBe("arn:aws:s3:::"); // nothing after the account part: keep it whole
    expect(shortResource("arn:aws:iam")).toBe("arn:aws:iam");
    expect(shortResource("arn:aws:dynamodb:us-east-2:235316001927:table/")).toBe("table/"); // never an empty name
    expect(shortResource("")).toBe("(no resource ID)");
    expect(shortResource("(no resource ID)")).toBe("(no resource ID)");
  });
});

describe("usageLabel", () => {
  it("names Bedrock tokens and drops the home region prefix", () => {
    expect(usageLabel("USE2-MP:USE2_InputTokenCount-Units")).toBe("Input tokens");
    expect(usageLabel("USE2-MP:USE2_OutputTokenCount-Units")).toBe("Output tokens");
    expect(usageLabel("USE1-MP:USE1_InputTokenCount-Units")).toBe("Input tokens (us-east-1)"); // any region
    expect(usageLabel("APS1-DataTransfer-Out-Bytes")).toBe("Data transfer out (ap-southeast-1)");
    expect(usageLabel("EUW1-APS1-AWS-Out-Bytes")).toBe("Data transfer to ap-southeast-1 (eu-west-1)");
    expect(usageLabel("Other")).toBe("Other");
    expect(usageLabel("unattributed")).toBe("Unattributed");
    expect(usageLabel("USE2-Lambda-GB-Second-ARM")).toBe("Lambda compute (ARM)");
    expect(usageLabel("USE2-DataTransfer-Out-Bytes")).toBe("Data transfer out");
  });
  it("says which region when it is not the home one", () => {
    expect(usageLabel("USE1-APIRequest")).toBe("API requests (us-east-1)");
    expect(usageLabel("us-east-1-KMS-Requests")).toBe("KMS requests (us-east-1)");
    expect(usageLabel("us-east-2-KMS-Requests")).toBe("KMS requests");
    expect(usageLabel("USE2-USE1-AWS-Out-Bytes")).toBe("Data transfer to us-east-1");
    expect(usageLabel("USE2-USW1-AWS-In-Bytes")).toBe("Data transfer from us-west-1");
    expect(usageLabel("USW2-USE2-AWS-Out-Bytes")).toBe("Data transfer to us-east-2 (us-west-2)");
  });
  it("tidies names it does not know and never returns an empty label", () => {
    expect(usageLabel("USE2-WriteRequestUnits")).toBe("Write request units");
    expect(usageLabel("USE2-CW:GMD-Metrics")).toBe("CW GMD metrics");
    expect(usageLabel("Requests-Tier1")).toBe("Requests tier1");
    expect(usageLabel("USE2-")).not.toBe("");
    expect(usageLabel("")).toBe("");
  });
});

describe("free tier", () => {
  const use = (actual: number, forecast: number, limit = 100): FreeTierUsage => ({ service: "AWS Lambda", operation: "", usageType: "Request", region: "us-east-2", unit: "Requests", type: "Always Free", limit, actual, forecast });
  it("is over past the limit, watched when the forecast passes it and on track otherwise", () => {
    expect(allowance(use(101, 120))).toBe("over");
    expect(allowance(use(100, 100))).toBe("ok"); // exactly at the limit is still free
    expect(allowance(use(60, 130))).toBe("watch");
    expect(allowance(use(10, 40))).toBe("ok");
  });
  it("lists the worst first, then the largest projected share", () => {
    const order = sortAllowances([use(10, 40), use(60, 130), use(150, 200), use(30, 90)]).map((u) => u.actual);
    expect(order).toEqual([150, 60, 30, 10]);
  });
  it("dates the run-out from the pace so far and says nothing when it falls after the month", () => {
    expect(runsOutOn(use(60, 120), "2026-10", 15)).toBe("2026-10-25"); // 4 a day, 40 left: 10 more days
    expect(runsOutOn(use(10, 20), "2026-10", 15)).toBeNull(); // 90 left at under 1 a day
    expect(runsOutOn(use(0, 0), "2026-10", 15)).toBeNull();
    expect(runsOutOn(use(150, 200), "2026-10", 15)).toBeNull(); // already over
  });
  it("formats amounts and counts the days to the reset", () => {
    expect(amount(1234567)).toBe("1,234,567");
    expect(amount(5.8)).toBe("5.8");
    expect(amount(5.8333)).toBe("5.83");
    expect(daysUntilReset(new Date("2026-10-25T10:00:00Z"))).toBe(7);
    expect(daysUntilReset(new Date("2026-10-31T23:00:00Z"))).toBe(1);
  });
});

describe("export freshness", () => {
  const now = new Date("2026-10-28T13:00:00Z");
  it("is fresh under 12 hours, aging under 24, then stale", () => {
    expect(freshLevel("2026-10-28T08:26:00Z", now)).toBe("fresh");
    expect(freshLevel("2026-10-28T01:00:00Z", now)).toBe("aging"); // exactly 12h
    expect(freshLevel("2026-10-27T14:00:00Z", now)).toBe("aging");
    expect(freshLevel("2026-10-27T13:00:00Z", now)).toBe("stale"); // exactly 24h
  });
  it("words the age in minutes, hours, then days", () => {
    expect(ageLabel("2026-10-28T12:18:00Z", now)).toBe("42m ago");
    expect(ageLabel("2026-10-28T08:26:00Z", now)).toBe("4h ago");
    expect(ageLabel("2026-10-27T05:00:00Z", now)).toBe("1 day old");
    expect(ageLabel("2026-10-26T08:26:00Z", now)).toBe("2 days old");
    expect(ageLabel("2026-10-28T13:00:30Z", now)).toBe("0m ago"); // a clock slightly ahead
  });
});

describe("waste scan", () => {
  const f = (over: Partial<WasteFinding>): WasteFinding => ({
    key: "k", check: "idle-nat", region: "us-east-1", id: "nat-1", summary: "Idle NAT gateway", detail: "", monthly: 32.85, firstSeen: "2026-11-08", new: false, ...over,
  });

  it("makes eight tiles, found ones first, with dollars, 'grows' or nothing", () => {
    const tiles = checkTiles({ counts: { "idle-nat": 2, "no-retention": 3, untagged: 1 }, checkMonthly: { "idle-nat": 65.7 } });
    expect(tiles).toHaveLength(8);
    expect(tiles.slice(0, 3).map((t) => [t.id, t.detail])).toEqual([
      ["idle-nat", "2 found · $65.70/mo"],
      ["no-retention", "3 found · cost grows"],
      ["untagged", "1 found"],
    ]);
    expect(tiles.slice(3).every((t) => t.detail === "none")).toBe(true);
  });

  it("copes with an empty or partial item", () => {
    expect(checkTiles({}).every((t) => t.count === 0 && t.detail === "none")).toBe(true);
    expect(unlistedFindings({})).toBe(0);
  });

  it("labels the saving", () => {
    expect(findingSaving(f({}))).toEqual({ text: "$32.85/mo", cost: true });
    expect(findingSaving(f({ monthly: 0 }))).toEqual({ text: "$0.00/mo", cost: true });
    expect(findingSaving(f({ check: "no-retention", monthly: null }))).toEqual({ text: "grows", cost: false });
    expect(findingSaving(f({ check: "untagged", monthly: null }))).toEqual({ text: "no direct cost", cost: false });
  });

  it("filters by region", () => {
    const all = [f({ region: "us-east-1" }), f({ region: "us-east-2" }), f({ region: "global" })];
    expect(filterFindings(all, "all")).toHaveLength(3);
    expect(filterFindings(all, "us-east-2").map((x) => x.region)).toEqual(["us-east-2"]);
  });

  it("offers both regions, plus any other region a finding has", () => {
    expect(regionOptions([])).toEqual(["us-east-1", "us-east-2"]);
    expect(regionOptions([f({ region: "global" }), f({ region: "us-east-1" })])).toEqual(["us-east-1", "us-east-2", "global"]);
  });

  it("says how many findings are not listed when the item was cut at 300", () => {
    const cut: WasteScan = { total: 412, findings: Array.from({ length: 300 }, () => f({})) };
    expect(unlistedFindings(cut)).toBe(112);
    expect(unlistedFindings({ total: 5, findings: [f({})] })).toBe(4);
    expect(unlistedFindings({ total: 1, findings: [f({})] })).toBe(0);
  });

  it("formats the scan date and survives a bad one", () => {
    expect(scanDate("2026-11-22T15:00:03+00:00")).toBe("Sun Nov 22");
    expect(scanDate("nonsense")).toBe("nonsense");
  });
});

describe("untagged spend by service", () => {
  const r = (service: string, cost: number) => ({ service, cost });

  it("sums a service's resources, ranks by dollars and says whether a tag can fix it", () => {
    const rows = untaggedByService(
      [r("AmazonCloudWatch", 0.01), r("Claude Sonnet 4.6 (Amazon Bedrock Edition)", 4), r("Claude Sonnet 4.6 (Amazon Bedrock Edition)", 0.95), r("AWSCostExplorer", 0.14)],
      0,
      { "Claude Sonnet 4.6 (Amazon Bedrock Edition)": 4.95, AWSCostExplorer: 0.14, AmazonCloudWatch: 1 },
    );
    expect(rows.map((x) => [x.service, x.fix])).toEqual([
      ["Claude Sonnet 4.6 (Amazon Bedrock Edition)", "cannot"],
      ["AWSCostExplorer", "cannot"],
      ["AmazonCloudWatch", "tag"],
    ]);
    expect(rows[0]?.cost).toBeCloseTo(4.95);
    expect(rows[0]?.ofService).toBe(1);
    expect(rows[2]?.ofService).toBeCloseTo(0.01);
    expect(rows.reduce((sum, x) => sum + x.share, 0)).toBeCloseTo(1);
  });

  it("adds the smaller resources as a last, mixed row and counts them in the shares", () => {
    const rows = untaggedByService([r("AmazonS3", 3)], 1, { AmazonS3: 3 });
    expect(rows.map((x) => [x.service, x.fix, x.ofService])).toEqual([["AmazonS3", "tag", 1], ["Not itemised", "mixed", null]]);
    expect(rows[0]?.share).toBeCloseTo(0.75);
    expect(rows[1]?.share).toBeCloseTo(0.25);
  });

  it("has no share of a service when its total is unknown, never over 100%, and ignores credits", () => {
    const rows = untaggedByService([r("AWSLambda", 2), r("AWSLambda", -5), r("Tax", 1)], 0, { AWSLambda: 1.5 });
    expect(rows.map((x) => [x.service, x.ofService, x.fix])).toEqual([["AWSLambda", 1, "tag"], ["Tax", null, "cannot"]]);
  });

  it("is empty when nothing is untagged", () => {
    expect(untaggedByService([], 0, {})).toEqual([]);
    expect(untaggedByService([r("AWSLambda", 0)], 0, {})).toEqual([]);
  });

  it("calls only marketplace Claude, Cost Explorer, tax and AWS Support untaggable; native Bedrock can be tagged", () => {
    const names = ["AmazonBedrock", "Claude Haiku 4.5 (Amazon Bedrock Edition)", "Bedrock Claude Sonnet", "AWSCostExplorer", "Tax", "AWSSupportBusiness", "AmazonSupportCenter"];
    const rows = untaggedByService(names.map((n, i) => r(n, 10 - i)), 0, {});
    expect(rows.map((x) => x.fix)).toEqual(["tag", "cannot", "cannot", "cannot", "cannot", "cannot", "tag"]);
  });

  it("counts the remainder even when its resource count is zero", () => {
    expect(untaggedByService([], 2.5, {}).map((x) => [x.service, x.cost, x.share])).toEqual([["Not itemised", 2.5, 1]]);
  });

  it("writes a tiny positive share as under 1%, never 0%", () => {
    expect(percentLabel(0.003)).toBe("<1%");
    expect(percentLabel(0)).toBe("0%");
    expect(percentLabel(0.426)).toBe("43%");
    expect(percentLabel(1)).toBe("100%");
  });
});

describe("projects and services", () => {
  const split = (date: string, web: number, detail: boolean): Day => ({
    date,
    total: web + 1,
    services: { AWSLambda: web, AmazonS3: 1 },
    projects: { web, unattributed: 1 },
    usageTypes: {},
    ...(detail
      ? {
          byProject: { web: { services: { AWSLambda: web }, usageTypes: { Request: web } } },
          byService: { AWSLambda: { projects: { web }, usageTypes: { Request: web } }, AmazonS3: { projects: { unattributed: 1 }, usageTypes: { Storage: 1 } } },
        }
      : {}),
  });
  const web = { kind: "project", name: "web" } as const;

  it("gives one project's days with its own services and usage types", () => {
    const { days, missing } = focusDays([split("2026-10-01", 2, true), split("2026-10-02", 3, true)], web);
    expect(missing).toBe(0);
    expect(days.map((d) => d.total)).toEqual([2, 3]);
    expect(days[1]).toMatchObject({ services: { AWSLambda: 3 }, usageTypes: { Request: 3 }, projects: { web: 3 } });
  });

  it("gives one service's days with the projects that used it", () => {
    const { days } = focusDays([split("2026-10-01", 2, true)], { kind: "service", name: "AWSLambda" });
    expect(days[0]).toMatchObject({ total: 2, projects: { web: 2 }, usageTypes: { Request: 2 }, services: { AWSLambda: 2 } });
  });

  it("puts the cost of days without a split under Not split", () => {
    const { days, missing } = focusDays([split("2026-10-01", 2, false), split("2026-10-02", 0, false), split("2026-10-03", 3, true)], web);
    expect(missing).toBe(1);
    expect(days[0]).toMatchObject({ total: 2, services: { [NOT_SPLIT]: 2 }, usageTypes: { [NOT_SPLIT]: 2 } });
    expect(days[1]).toMatchObject({ total: 0, services: {}, usageTypes: {} });
  });

  it("reads the project or service from a path", () => {
    expect(focusOf("/breakdown/news")).toEqual({ kind: "project", name: "news" });
    expect(focusOf(`/service/${encodeURIComponent("a/b c")}`)).toEqual({ kind: "service", name: "a/b c" });
    expect(focusOf("/breakdown")).toBeNull();
    expect(focusOf("/breakdown/%E0%A4%A")).toBeNull(); // a malformed escape
    expect(focusOf("/spikes")).toBeNull();
  });

  it("links projects and services to their pages, and usage types to their service", () => {
    const days = [split("2026-10-01", 2, true)];
    expect(usageServices(days)).toEqual({ Request: "AWSLambda", Storage: "AmazonS3" });
    expect(linkFor("projects", days)("web")).toBe("#/breakdown/web");
    expect(linkFor("services", days)("AWSLambda")).toBe("#/service/AWSLambda");
    expect(linkFor("usageTypes", days)("Storage")).toBe("#/service/AmazonS3");
    expect(linkFor("usageTypes", days)("Unknown")).toBeUndefined();
    expect(linkFor("services", days)("Other")).toBeUndefined();
    const shared: Day = { ...split("2026-10-02", 1, true), byService: { AWSLambda: { projects: {}, usageTypes: { Request: 1 } }, AmazonS3: { projects: {}, usageTypes: { Request: 1 } } } };
    expect(usageServices([...days, shared]).Request).toBeUndefined(); // billed under two services: no single page
  });
});
