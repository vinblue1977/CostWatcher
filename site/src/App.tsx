import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { loadDays, loadFreeTier, loadFreshness, loadUntagged, loadWaste, SignedOut } from "./api";
import type { FreeTier, Freshness as Times, Untagged } from "./api";
import type { WasteScan } from "./model";
import { handleRedirect, hasSession, loadConfig, signIn, signOut } from "./auth";
import type { Config } from "./auth";
import { clearSnapshot, readSnapshot, saveSnapshot } from "./cache";
import { Freshness } from "./Freshness";
import { Breakdown } from "./pages/Breakdown";
import { FreeTierPage } from "./pages/FreeTier";
import { Overview } from "./pages/Overview";
import { Detail } from "./pages/Detail";
import { Spikes } from "./pages/Spikes";
import { Tags } from "./pages/Tags";
import { WastePage } from "./pages/Waste";
import { RANGES, focusOf, sortDays } from "./model";
import type { Day, Range } from "./model";

type State =
  | { kind: "loading" }
  | { kind: "signedOut"; config: Config }
  | { kind: "error"; message: string }
  | { kind: "ready"; config: Config; days: Day[] };

const PAGES = [
  { path: "/", label: "Overview", icon: "M4 18V11M11 18V5M18 18V9" },
  { path: "/breakdown", label: "Breakdown", icon: "M3 3h9v9H3zM14 3h5v9h-5zM3 14h5v5H3zM10 14h9v5h-9z" },
  { path: "/spikes", label: "Spikes", icon: "M2 13h4l3-8 4 12 3-4h4" },
  { path: "/tags", label: "Tags", icon: "M3 3h8l8 8-8 8-8-8zM7.5 7.5h.01" },
  { path: "/free-tier", label: "Free tier", icon: "M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18M3.5 7.5h17M3.5 16.5h17" },
  { path: "/waste", label: "Waste", icon: "M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13M10 11v5M14 11v5" },
] as const;

// Set on the first move inside the app, so a detail page's Back goes back in history only when that stays in the app
// (not to another site, or the sign-in redirect, when the page was opened from a link).
let movedInApp = false;

function usePath(): string {
  const read = () => window.location.hash.replace(/^#/, "") || "/";
  const [path, setPath] = useState(read);
  useEffect(() => {
    const onChange = () => {
      movedInApp = true;
      setPath(read());
    };
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  return path;
}

export function App() {
  // Paint the last costs at once and refresh behind them. Not while finishing a sign-in (?code=...), which has to run first.
  const [cached] = useState(() => (/[?&](code|error)=/.test(window.location.search) || !hasSession() ? null : readSnapshot()));
  const [state, setState] = useState<State>(() =>
    cached ? { kind: "ready", config: cached.config, days: sortDays(cached.days) } : { kind: "loading" },
  );
  const [range, setRange] = useState<Range>("14d");
  const path = usePath();

  const load = useCallback(async (showing: boolean) => {
    try {
      const config = await loadConfig();
      await handleRedirect(config);
      const days = await loadDays(config);
      // Another tab may have signed out while this loaded; do not write the costs back after that.
      if (!days) clearSnapshot();
      else if (hasSession()) saveSnapshot({ config, days });
      setState(days ? { kind: "ready", config, days: sortDays(days) } : { kind: "signedOut", config });
    } catch (error) {
      if (error instanceof SignedOut) {
        const config = await loadConfig().catch(() => null);
        if (config) return setState({ kind: "signedOut", config });
      }
      if (showing) return; // a failed refresh keeps the costs already on screen
      setState({ kind: "error", message: error instanceof Error ? error.message : "something went wrong" });
    }
  }, []);
  useEffect(() => {
    void load(cached !== null);
  }, [load, cached]);

  if (state.kind === "loading") return <p className="status" role="status">Loading…</p>;
  if (state.kind === "error") {
    return (
      <main className="gate">
        <h1>CostWatcher</h1>
        <p role="alert">{state.message}</p>
        <button type="button" className="primary" onClick={() => void load(false)}>Try again</button>
      </main>
    );
  }
  if (state.kind === "signedOut") {
    return (
      <main className="gate">
        <h1>CostWatcher</h1>
        <p>Your AWS spend, by service and project.</p>
        <button type="button" className="primary" onClick={() => void signIn(state.config)}>Sign in</button>
      </main>
    );
  }
  return <Shell state={state} path={path} range={range} setRange={setRange} />;
}

type Ready = Extract<State, { kind: "ready" }>;

export function Shell({ state, path, range, setRange, loadTags, loadAllowances, loadTimes, loadScan }: { state: Ready; path: string; range: Range; setRange: (r: Range) => void; loadTags?: (month: string) => Promise<Untagged>; loadAllowances?: () => Promise<FreeTier>; loadTimes?: () => Promise<Times>; loadScan?: () => Promise<WasteScan> }) {
  const focus = useMemo(() => focusOf(path), [path]);
  // A detail page keeps the nav on the page it was opened from; opened from a link, a project's on Breakdown.
  const from = useRef(focus?.kind === "project" ? "/breakdown" : "/");
  if (!focus) from.current = PAGES.find((p) => p.path === path)?.path ?? "/";
  const page = focus ? from.current : (PAGES.find((p) => p.path === path)?.path ?? "/");
  useEffect(() => {
    if (focus) window.scrollTo(0, 0); // a row can be far down the page; going back keeps the browser's place
  }, [focus]);
  const config = state.config;
  const freeTier = useCallback(() => loadFreeTier(config), [config]);
  const waste = useCallback(() => loadWaste(config), [config]);
  const [times, setTimes] = useState<Times | null>(null);
  useEffect(() => {
    // Only a convenience: without the times the badge is simply left out, and a failed refetch keeps the last ones.
    let current = true;
    (loadTimes ? loadTimes() : loadFreshness(config)).then((t) => current && setTimes(t), () => undefined);
    return () => {
      current = false;
    };
  }, [config, loadTimes]);
  const body = useMemo(() => {
    if (focus) return <Detail days={state.days} range={range} focus={focus} canGoBack={movedInApp} />;
    if (page === "/breakdown") return <Breakdown days={state.days} range={range} />;
    if (page === "/spikes") return <Spikes days={state.days} />;
    if (page === "/tags") return <Tags days={state.days} load={loadTags ?? ((month) => loadUntagged(state.config, month))} />;
    if (page === "/free-tier") return <FreeTierPage load={loadAllowances ?? freeTier} />;
    if (page === "/waste") return <WastePage load={loadScan ?? waste} />;
    return <Overview days={state.days} range={range} budget={state.config.budgetUsd} setRange={setRange} />;
  }, [page, focus, state, range, setRange, loadTags, loadAllowances, freeTier, loadScan, waste]);
  return (
    <div className="shell">
      <header className="top">
        <div className="brand">
          <svg width="26" height="26" viewBox="0 0 26 26" aria-hidden="true">
            <rect x="2" y="14" width="5" height="10" rx="1" fill="#8AB4FF" />
            <rect x="10" y="8" width="5" height="16" rx="1" fill="#4FD6C0" />
            <rect x="18" y="2" width="5" height="22" rx="1" fill="#FFB454" />
          </svg>
          <span>CostWatcher</span>
        </div>
        <nav aria-label="Primary" className="nav">
          {PAGES.map((p) => (
            <a key={p.path} href={`#${p.path}`} aria-current={p.path === page ? "page" : undefined}>
              <svg width="22" height="22" viewBox="0 0 22 22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d={p.icon} />
              </svg>
              {p.label}
            </a>
          ))}
        </nav>
        <div className="controls">
          <Freshness variant="pill" times={times} days={state.days} />
          {page !== "/spikes" && page !== "/tags" && page !== "/free-tier" && page !== "/waste" && (
            <>
              <div role="group" aria-label="Date range" className="segmented">
                {RANGES.map((r) => (
                  <button key={r} type="button" aria-pressed={r === range} onClick={() => setRange(r)}>
                    {r}
                  </button>
                ))}
              </div>
              <label className="range-select">
                <span className="sr">Date range</span>
                <select value={range} onChange={(e) => setRange(RANGES.find((r) => r === e.target.value) ?? range)}>
                  {RANGES.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </label>
            </>
          )}
          <button type="button" className="quiet desktop-only" onClick={() => signOut(state.config)}>Sign out</button>
        </div>
      </header>
      <Freshness variant="strip" times={times} days={state.days} />
      <main className="page">
        {body}
        <button type="button" className="quiet phone-only" onClick={() => signOut(state.config)}>Sign out</button>
      </main>
    </div>
  );
}
