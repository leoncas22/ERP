import { useCallback, useEffect, useId, useState } from 'react';
import { getJson } from './api';
import {
  type ApiStatus,
  type CheckState,
  type DatabaseStatus,
  formatUptime,
  toApiStatus,
  toDatabaseStatus,
} from './status';

const APP_VERSION = '0.1.0';

/** Navigation for the P0.1 shell. Business modules are listed but disabled until their phase. */
const NAV_LATER = [
  { label: 'Inventory', phase: 'P1' },
  { label: 'Purchasing', phase: 'P2' },
  { label: 'Sales', phase: 'P3' },
  { label: 'Reports', phase: 'P4' },
] as const;

interface Snapshot {
  api: ApiStatus;
  database: DatabaseStatus;
  checkedAt?: Date;
}

const CHECKING: Snapshot = { api: { state: 'checking' }, database: { state: 'checking' } };

async function loadSnapshot(): Promise<Snapshot> {
  const [health, ready] = await Promise.all([getJson('/api/v1/health'), getJson('/api/v1/ready')]);
  return {
    api: toApiStatus(health.status, health.body),
    database: toDatabaseStatus(ready.status, ready.body),
    checkedAt: new Date(),
  };
}

export function App() {
  const [snapshot, setSnapshot] = useState<Snapshot>(CHECKING);
  const [menuOpen, setMenuOpen] = useState(false);
  const drawerId = useId();

  const refresh = useCallback(async () => {
    setSnapshot(CHECKING);
    setSnapshot(await loadSnapshot());
  }, []);

  useEffect(() => {
    let active = true;
    void loadSnapshot().then((s) => {
      if (active) setSnapshot(s);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menuOpen]);

  const checking = snapshot.api.state === 'checking' || snapshot.database.state === 'checking';

  return (
    <div className="min-h-dvh bg-white text-black md:flex">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:bg-white focus:px-3 focus:py-2 focus:text-black"
      >
        Skip to content
      </a>

      {/* Mobile top bar */}
      <header className="sticky top-0 z-30 flex h-14 items-center justify-between bg-black px-4 text-white md:hidden">
        <Brand />
        <button
          type="button"
          className="rounded border border-white/40 px-3 py-1.5 text-sm font-medium hover:bg-white/10"
          aria-expanded={menuOpen}
          aria-controls={drawerId}
          onClick={() => setMenuOpen((o) => !o)}
        >
          {menuOpen ? 'Close' : 'Menu'}
        </button>
      </header>

      {menuOpen && (
        <div
          className="fixed inset-x-0 top-14 bottom-0 z-30 bg-black/50 md:hidden"
          aria-hidden="true"
          onClick={() => setMenuOpen(false)}
        />
      )}

      {/* Sidebar: black surface, white text; drawer on mobile */}
      <aside
        id={drawerId}
        className={`fixed top-14 bottom-0 left-0 z-40 w-64 flex-col bg-black text-white md:sticky md:top-0 md:flex md:h-dvh ${
          menuOpen ? 'flex' : 'hidden'
        }`}
        aria-label="Primary"
      >
        {/* On mobile the top bar already shows the brand */}
        <div className="hidden h-16 items-center px-5 md:flex">
          <Brand />
        </div>
        <nav className="flex-1 overflow-y-auto px-3 py-2" aria-label="Main navigation">
          <ul className="space-y-1">
            <li>
              <a
                href="#main"
                aria-current="page"
                className="block rounded bg-white px-3 py-2 text-sm font-semibold text-black"
                onClick={() => setMenuOpen(false)}
              >
                System status
              </a>
            </li>
          </ul>
          <p className="mt-6 px-3 text-xs font-medium uppercase tracking-wider text-white/50">
            Later phases
          </p>
          <ul className="mt-2 space-y-1">
            {NAV_LATER.map((item) => (
              <li key={item.label}>
                <span
                  aria-disabled="true"
                  className="flex cursor-not-allowed items-center justify-between rounded px-3 py-2 text-sm text-white/50"
                >
                  {item.label}
                  <span className="rounded border border-white/20 px-1.5 text-[11px] leading-5">
                    {item.phase}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </nav>
        <div className="border-t border-white/15 px-5 py-4 text-xs text-white/60">
          v{APP_VERSION} · Foundation (P0.1)
        </div>
      </aside>

      <main id="main" className="flex-1 px-4 py-6 md:px-10 md:py-10" tabIndex={-1}>
        <div className="mx-auto max-w-4xl">
          <h1 className="text-2xl font-semibold tracking-tight md:text-3xl">System status</h1>
          <p className="mt-2 text-sm text-black/60">
            Connectivity of the STOCKWISE web application, API and database.
          </p>

          <div
            role="note"
            className="mt-6 rounded border border-black/15 bg-black/[0.03] px-4 py-3 text-sm text-black/80"
          >
            Foundation build. Sign-in, tenants and business modules are not available yet.
          </div>

          <section aria-labelledby="checks-heading" className="mt-8">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 id="checks-heading" className="text-lg font-semibold">
                Service checks
              </h2>
              <button
                type="button"
                onClick={() => void refresh()}
                disabled={checking}
                className="rounded bg-black px-4 py-2 text-sm font-medium text-white hover:bg-black/80 disabled:cursor-wait disabled:bg-black/40"
              >
                {checking ? 'Checking…' : 'Refresh'}
              </button>
            </div>

            <div className="mt-4 grid gap-4 sm:grid-cols-2" aria-live="polite">
              <StatusCard
                testId="api-status"
                title="API"
                state={snapshot.api.state}
                upLabel="Operational"
                details={
                  snapshot.api.state === 'up'
                    ? [
                        ['Version', snapshot.api.version ?? '—'],
                        [
                          'Uptime',
                          snapshot.api.uptimeSeconds === undefined
                            ? '—'
                            : formatUptime(snapshot.api.uptimeSeconds),
                        ],
                      ]
                    : []
                }
              />
              <StatusCard
                testId="db-status"
                title="Database"
                state={snapshot.database.state}
                upLabel="Connected"
                details={
                  snapshot.database.state === 'up'
                    ? [
                        [
                          'Response time',
                          snapshot.database.latencyMs === undefined
                            ? '—'
                            : `${snapshot.database.latencyMs} ms`,
                        ],
                      ]
                    : []
                }
              />
            </div>

            <p className="mt-4 text-xs text-black/60">
              {snapshot.checkedAt
                ? `Last checked ${snapshot.checkedAt.toLocaleTimeString()}`
                : 'Checking services…'}
            </p>
          </section>
        </div>
      </main>
    </div>
  );
}

function Brand() {
  return (
    <span className="flex items-center gap-2 text-base font-bold tracking-[0.18em]">
      <span aria-hidden="true" className="inline-block size-5 rounded-sm bg-white" />
      STOCKWISE
    </span>
  );
}

const STATE_LABEL: Record<Exclude<CheckState, 'up'>, string> = {
  checking: 'Checking…',
  down: 'Unavailable',
};

function StatusCard(props: {
  testId: string;
  title: string;
  state: CheckState;
  upLabel: string;
  details: [string, string][];
}) {
  const label = props.state === 'up' ? props.upLabel : STATE_LABEL[props.state];
  return (
    <article
      data-testid={props.testId}
      data-state={props.state}
      className="rounded border border-black/15 p-5"
    >
      <h3 className="text-sm font-medium text-black/60">{props.title}</h3>
      <p className="mt-2 flex items-center gap-2 text-lg font-semibold">
        {/* Shape, not colour, distinguishes states: filled = up, hollow = down, dashed = checking */}
        <span
          aria-hidden="true"
          className={`inline-block size-3 rounded-full border-2 border-black ${
            props.state === 'up' ? 'bg-black' : props.state === 'checking' ? 'border-dashed' : ''
          }`}
        />
        {label}
      </p>
      {props.details.length > 0 && (
        <dl className="mt-3 space-y-1 text-sm">
          {props.details.map(([k, v]) => (
            <div key={k} className="flex justify-between gap-4">
              <dt className="text-black/60">{k}</dt>
              <dd className="font-mono">{v}</dd>
            </div>
          ))}
        </dl>
      )}
    </article>
  );
}
