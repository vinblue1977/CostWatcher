import { useMemo } from "react";
import { Legend, RankedBars, StackedBars } from "../charts";
import { NOT_SPLIT, UNATTRIBUTED, friendly, inRange, money, projectDays, ranked, shortDate, stack, sumGroup, usageLabel, weekOverWeek } from "../model";
import type { Baseline, Day, Range } from "../model";
import { Empty, Note } from "./parts";

const NO_FLAGS = new Map<string, Baseline | null>(); // spike flags are about the whole bill, not one project

/** One project's cost in the range: daily by service, and its services and usage types. */
export function Project({ days, range, project }: { days: Day[]; range: Range; project: string }) {
  const shown = useMemo(() => inRange(days, range), [days, range]);
  const mine = useMemo(() => projectDays(shown, project), [shown, project]);
  const daily = useMemo(() => stack(mine.days, "services"), [mine]);
  if (days.length === 0) return <Empty />;

  const total = shown.reduce((sum, d) => sum + d.total, 0);
  const cost = mine.days.reduce((sum, d) => sum + d.total, 0);
  const week = weekOverWeek(projectDays(days, project).days);
  const services = ranked(sumGroup(mine.days, "services")).filter(([, c]) => Math.abs(c) >= 0.005);
  const usage = ranked(sumGroup(mine.days, "usageTypes")).filter(([, c]) => Math.abs(c) >= 0.005);
  const biggest = services[0];
  const from = shown[0]?.date;
  const to = shown.at(-1)?.date;

  return (
    <>
      <a className="back" href="#/breakdown">
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M10 3L5 8l5 5" />
        </svg>
        All projects
      </a>
      <div className="title">
        <h2>{friendly(project)}</h2>
        <p className="lead">
          {from && shortDate(from)} – {to && shortDate(to)} · {project === UNATTRIBUTED ? "no project tag" : `project tag = ${project}`}
        </p>
      </div>

      {Math.abs(cost) < 0.005 ? (
        <section className="panel">
          <p className="muted">{project} has no cost in this range. Try a longer range.</p>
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
                <div className="label">Biggest service</div>
                <div className="value">{friendly(biggest[0])}</div>
                <div className="sub">
                  {money(biggest[1])}
                  {cost > 0 ? ` · ${Math.round((biggest[1] / cost) * 100)}% of ${project}` : ""}
                </div>
              </div>
            )}
          </section>

          <section className="panel" aria-labelledby="pdaily-h">
            <h2 id="pdaily-h">Daily cost</h2>
            <p className="muted">Stacked by service, USD</p>
            <Legend names={daily.names} />
            <StackedBars data={daily} bases={NO_FLAGS} />
          </section>

          <div className="two">
            <section className="panel" aria-labelledby="psvc-h">
              <h2 id="psvc-h">By service</h2>
              <p className="muted">Within {project}</p>
              <RankedBars items={services} total={Math.max(cost, 0)} names={services.map(([n]) => n)} />
            </section>
            <section className="panel" aria-labelledby="pusage-h">
              <h2 id="pusage-h">By usage type</h2>
              <p className="muted">What was billed within {project}</p>
              <RankedBars items={usage} total={Math.max(cost, 0)} names={usage.map(([n]) => n)} labelOf={usageLabel} />
            </section>
          </div>
          {mine.missing > 0 && (
            <Note>
              {mine.missing} {mine.missing === 1 ? "day" : "days"} in this range have no split by service for this project, so
              their cost shows as "{NOT_SPLIT}": they were imported before the split was stored (the daily import fills in this
              month; earlier months need a backfill), or the project was too small that day to keep one.
            </Note>
          )}
        </>
      )}
    </>
  );
}
