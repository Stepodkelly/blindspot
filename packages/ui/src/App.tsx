import { useEffect, useState, type FormEvent } from 'react';
import type { Axis, ReproBrief, RunResult, Verdict } from '@blindspot/contract';
import { SourceCard } from './components/SourceCard';
import { MatrixCard } from './components/MatrixCard';
import { VerdictCard } from './components/VerdictCard';
import { Disclosure } from './components/Disclosure';
import * as api from './data';
import type { HealthStatus } from './data';

interface SourceState {
  brief: ReproBrief;
  summary: string;
  scraperYaml: string;
  repairHistory: string[];
}

export function App() {
  const [url, setUrl] = useState('');
  const [demoFixtures, setDemoFixtures] = useState(false);
  const [busy, setBusy] = useState<'extract' | 'matrix' | 'post' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [source, setSource] = useState<SourceState | null>(null);
  const [axes, setAxes] = useState<Axis[]>([]);
  const [results, setResults] = useState<RunResult[] | null>(null);
  const [verdict, setVerdict] = useState<Verdict | null>(null);
  const [approvalPending, setApprovalPending] = useState(false);
  const [postedUrl, setPostedUrl] = useState<string | null>(null);
  const [health, setHealth] = useState<HealthStatus | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);

  useEffect(() => {
    api.setDataSourceMode(demoFixtures ? 'demo' : 'live');
    // Leaving demo mode clears fabricated stage state so live cannot inherit it.
    setSource(null);
    setAxes([]);
    setResults(null);
    setVerdict(null);
    setApprovalPending(false);
    setPostedUrl(null);
    setError(null);
  }, [demoFixtures]);

  useEffect(() => {
    if (demoFixtures) {
      setHealth(null);
      setHealthError(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const status = await api.fetchHealth();
        if (!cancelled) {
          setHealth(status);
          setHealthError(null);
        }
      } catch (err) {
        if (!cancelled) {
          setHealth(null);
          setHealthError(
            err instanceof Error ? err.message : 'Health check failed',
          );
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [demoFixtures]);

  async function loadSource(targetUrl: string) {
    setError(null);
    setBusy('extract');
    setResults(null);
    setVerdict(null);
    setApprovalPending(false);
    setPostedUrl(null);
    setSource(null);
    setAxes([]);
    try {
      const extracted = await api.extractBrief(targetUrl);
      const listed = await api.listAxes(extracted.brief.sourceUrl);
      setSource(extracted);
      setAxes(listed.axes);
      setUrl(extracted.brief.sourceUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Extract failed');
      setSource(null);
      setAxes([]);
    } finally {
      setBusy(null);
    }
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!url.trim()) return;
    await loadSource(url.trim());
  }

  async function onRunMatrix() {
    if (!source) return;
    setError(null);
    setBusy('matrix');
    setResults(null);
    setVerdict(null);
    setApprovalPending(false);
    setPostedUrl(null);
    try {
      const exercised = axes.filter((a) => a.exercised).map((a) => a.id);
      const matrix = await api.runMatrix({
        reproId: source.brief.sourceUrl,
        axisIds: exercised.length > 0 ? exercised : undefined,
      });
      setResults(matrix.results);
      setVerdict(matrix.verdict);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Matrix run failed');
    } finally {
      setBusy(null);
    }
  }

  async function onApprovePost() {
    if (!source || !verdict) return;
    setBusy('post');
    setError(null);
    try {
      const result = await api.postFinding({
        brief: source.brief,
        verdict,
        target: { kind: 'github_issue_comment', ref: source.brief.sourceUrl },
      });
      setPostedUrl(result.url);
      setApprovalPending(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Post failed');
    } finally {
      setBusy(null);
    }
  }

  const demos = api.listDemoSources();

  return (
    <div className="shell">
      <form className="intake" onSubmit={onSubmit}>
        <label className="intake__label" htmlFor="source-url">
          Bug report URL
        </label>
        <div className="intake__row">
          <input
            id="source-url"
            className="intake__input"
            type="url"
            name="url"
            placeholder="https://github.com/org/repo/issues/n"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            autoComplete="off"
            spellCheck={false}
            required
          />
          <button
            type="submit"
            className="text-btn text-btn--strong"
            disabled={busy === 'extract'}
          >
            {busy === 'extract' ? 'Fetching…' : 'Fetch'}
          </button>
        </div>
      </form>

      <label className="demo-toggle">
        <input
          type="checkbox"
          checked={demoFixtures}
          onChange={(e) => setDemoFixtures(e.target.checked)}
        />
        <span>
          Use demo fixtures (offline) — explicit canned sources only; never a
          silent fallback
        </span>
      </label>

      {!demoFixtures ? (
        <section className="health" aria-label="Backend capability">
          <p className="eyebrow">Backend</p>
          {healthError ? (
            <p className="error-line">{healthError}</p>
          ) : health ? (
            <div className="health__body">
              <p className="muted">
                {health.service} · intake{' '}
                {health.intake.available ? 'live' : 'unavailable'}
                {health.intake.available ? '' : ` (${health.intake.detail})`}
                {' · '}
                corpus {health.corpus.present ? 'present' : 'missing'}
                {' · '}
                live post {health.posting.allowLivePost ? 'allowed' : 'dry-run only'}
              </p>
              <p className="health__axes-label">Exercised axes</p>
              <ul className="health__axes">
                {health.exercisedAxes.length === 0 ? (
                  <li className="muted">None live</li>
                ) : (
                  health.exercisedAxes.map((a) => (
                    <li key={a.id}>
                      {a.label}
                      {a.fidelity === 'simulated' ? ' · simulated' : ''}
                    </li>
                  ))
                )}
              </ul>
              <p className="health__axes-label">Not exercised</p>
              <ul className="health__axes">
                {health.unexercisedAxes.length === 0 ? (
                  <li className="muted">None</li>
                ) : (
                  health.unexercisedAxes.map((a) => (
                    <li key={a.id}>{a.label}</li>
                  ))
                )}
              </ul>
            </div>
          ) : (
            <p className="muted">Checking {api.API_BASE}…</p>
          )}
        </section>
      ) : null}

      {demoFixtures ? (
        <Disclosure summary="Demo fixtures (explicit sources)">
          <p className="muted">
            These are labelled canned cases for offline demos. Pasting an
            unknown URL still fails — nothing is invented.
          </p>
          <ul className="demo-list">
            {demos.map((demo) => (
              <li key={demo.url}>
                <button
                  type="button"
                  className="text-btn"
                  onClick={() => void loadSource(demo.url)}
                >
                  {demo.kind}
                </button>
                <span className="muted"> — {demo.label}</span>
              </li>
            ))}
          </ul>
        </Disclosure>
      ) : null}

      <Disclosure summary="Axis configuration">
        {axes.length === 0 ? (
          <p className="muted">
            {demoFixtures
              ? 'Load an explicit demo source to see its axis registry.'
              : 'Fetch a source (or wait for backend /api/axes via health) to see axes.'}
          </p>
        ) : (
          <ul className="axis-list">
            {axes.map((axis) => (
              <li key={axis.id}>
                <span className="axis-list__name">
                  {axis.label}
                  {!axis.exercised ? ' · not exercised' : ''}
                  {axis.fidelity === 'simulated' ? ' · simulated' : ''}
                </span>
                <span className="muted">{axis.description}</span>
              </li>
            ))}
          </ul>
        )}
      </Disclosure>

      {error ? <p className="error-line">{error}</p> : null}

      <div className="cards">
        {source ? (
          <>
            <SourceCard
              brief={source.brief}
              summary={source.summary}
              scraperYaml={source.scraperYaml}
              repairHistory={source.repairHistory}
            />
            <div className="run-row">
              <button
                type="button"
                className="text-btn text-btn--strong"
                onClick={() => void onRunMatrix()}
                disabled={busy === 'matrix'}
              >
                {busy === 'matrix' ? 'Running matrix…' : 'Run matrix'}
              </button>
            </div>
          </>
        ) : null}

        {busy === 'matrix' ? (
          <p className="muted">Matrix running — previous verdict cleared.</p>
        ) : null}

        {results && results.length > 0 ? (
          <MatrixCard axes={axes} results={results} />
        ) : null}

        {verdict ? (
          <VerdictCard
            verdict={verdict}
            axes={axes}
            approvalPending={approvalPending}
            posting={busy === 'post'}
            postedUrl={postedUrl}
            onRequestPost={() => setApprovalPending(true)}
            onCancelApproval={() => setApprovalPending(false)}
            onApprove={() => void onApprovePost()}
          />
        ) : null}
      </div>
    </div>
  );
}
