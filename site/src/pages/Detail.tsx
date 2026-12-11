import { useMemo } from "react";
import type { MouseEvent } from "react";
import { Legend, RankedBars, StackedBars } from "../charts";
import { NOT_SPLIT, UNATTRIBUTED, byGroup, focusDays, friendly, inRange, linkFor, money, ranked, shortDate, stack, sumGroup, usageLabel, weekOverWeek } from "../model";
import type { Baseline, Day, Focus, Range } from "../model";
import { Empty, Note } from "./parts";

const NO_FLAGS = new Map<string, Baseline | null>(); // spike flags are about the whole bill, not one project or service


/** One project's or service's cost in the range: daily, and by the other groups, each row linking on. */
export function Detail({ days, range, focus, canGoBack = false }: { days: Day[]; range: Range; focus: Focus; canGoBack?: boolean }) {
  const shown = useMemo(() => inRange(days, range), [days, range]);
  const mine = useMemo(() => focusDays(shown, focus), [shown, focus]);
  const by = byGroup(focus);
  const daily = useMemo(() => stack(mine.days, by), [mine, by]);
  const byLinks = useMemo(() => linkFor(by, days), [by, days]);
  const usageLinks = useMemo(() => linkFor("usageTypes", days), [days]);
  // Back to the page the user came from; opened from a link, to Breakdown or Overview (the href).
  const back = (event: MouseEvent<HTMLAnchorElement>) => {
    if (!canGoBack) return;
    event.preventDefault();
    window.history.back();
  };
  if (days.length === 0) return <Empty />;

  const { name } = focus;
  const project = focus.kind === "project";
  const label = project ? name : friendly(name);
  const total = shown.reduce((sum, d) => sum + d.total, 0);
  const cost = mine.days.reduce((sum, d) => sum + d.total, 0);
  const week = weekOverWeek(focusDays(days, focus).days);
  const parts = ranked(sumGroup(mine.days, by)).filter(([, c]) => Math.abs(c) >= 0.005);
  const usage = ranked(sumGroup(mine.days, "usageTypes")).filter(([, c]) => Math.abs(c) >= 0.005);
  const biggest = parts.find(([n]) => n !== NOT_SPLIT);
  const byName = project ? "service" : "project";
  const from = shown[0]?.date;
  const to = shown.at(-1)?.date;
  const what = project ? (name === UNATTRIBUTED ? "no project tag" : `project tag = ${name}`) : "AWS service";

  return (
    <>
      <a className="back" href={project ? "#/breakdown" : "#/"} onClick={back}>
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M10 3L5 8l5 5" />
        </svg>
        Back
      </a>
      <div className="title">
        <h2>{label}</h2>
        <p className="lead">
          {from && shortDate(from)} – {to && shortDate(to)} · {what}
        </p>
      </div>

      {Math.abs(cost) < 0.005 ? (
        <section className="panel">
          <p className="muted">{label} has no cost in this range. Try a longer range.</p>
        </section>
      ) : (
        <>
          <section className="figures" aria-label="Key figures">
            <div className="card">
              <div className="label">Cost</div>
              <div className="value">{money(cost)}</div>
              <div className="sub">{total > 0 ? `${Math.round((cost / total) * 100)}% of ${money(total)}` : ""}</div>
            </div>
            <div className="card">
              <div className="label">Last 7 days</div>
              <div className="value">{money(week.recent)}</div>
              <div className="sub">
                {week.pct === null ? (
                  "Needs two weeks of data to compare"
                ) : (
                  <>
                    <span className={week.pct > 0 ? "up" : "down"}>
                      {week.pct > 0 ? "+" : ""}
                      {week.pct.toFixed(0)}%
                    </span>{" "}
                    from {money(week.prior)}
                  </>
                )}
              </div>
            </div>
            {biggest && (
              <div className="card">
                <div className="label">Biggest {byName}</div>
                <div className="value">{friendly(biggest[0])}</div>
                <div className="sub">
                  {money(biggest[1])}
                  {cost > 0 ? ` · ${Math.round((biggest[1] / cost) * 100)}% of ${label}` : ""}
                </div>
              </div>
            )}
          </section>

          <section className="panel" aria-labelledby="ddaily-h">
            <h2 id="ddaily-h">Daily cost</h2>
            <p className="muted">Stacked by {byName}, USD</p>
            <Legend names={daily.names} hrefOf={byLinks} />
            <StackedBars data={daily} bases={NO_FLAGS} />
          </section>

          <div className="two">
            <section className="panel" aria-labelledby="dby-h">
              <h2 id="dby-h">By {byName}</h2>
              <p className="muted">{project ? `Within ${label}` : `Who used ${label}`}</p>
              <RankedBars items={parts} total={Math.max(cost, 0)} names={parts.map(([n]) => n)} hrefOf={byLinks} />
            </section>
            <section className="panel" aria-labelledby="dusage-h">
              <h2 id="dusage-h">By usage type</h2>
              <p className="muted">What was billed within {label}</p>
              <RankedBars
                items={usage}
                total={Math.max(cost, 0)}
                names={usage.map(([n]) => n)}
                labelOf={usageLabel}
                hrefOf={project ? usageLinks : undefined}
              />
            </section>
          </div>
          {mine.missing > 0 && (
            <Note>
              {mine.missing} {mine.missing === 1 ? "day" : "days"} in this range have no split for {label}, so their cost shows
              as "{NOT_SPLIT}": they were imported before the split was stored (the daily import fills in this month; earlier
              months need a backfill), or {label} was too small that day to keep one.
            </Note>
          )}
        </>
      )}
    </>
  );
}
