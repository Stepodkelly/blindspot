import { useEffect, useState, type FormEvent } from 'react';
import type { Axis, ReproBrief, RunResult, Verdict } from '@blindspot/contract';
import { SourceCard } from './components/SourceCard';
import { MatrixCard } from './components/MatrixCard';
import { VerdictCard } from './components/VerdictCard';
import { Disclosure } from './components/Disclosure';
import * as api from './data';
import type { CorpusRepro, HealthStatus } from './data';

interface SourceState {
  brief: ReproBrief;
  summary: string;
  scraperYaml: string;
  repairHistory: string[];
}

export function App() {
  const [url, setUrl] = useState('');
  const [demoFixtures, setDemoFixtures] = useState(false);
  const [intakeFixture, setIntakeFixture] = useState(false);
  const [corpusRepros, setCorpusRepros] = useState<CorpusRepro[]>([]);
  const [corpusReproId, setCorpusReproId] = useState('');
  const [reprosError, setReprosError] = useState<string | null>(null);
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
    setCorpusReproId('');
    setCorpusRepros([]);
    setReprosError(null);
  }, [demoFixtures]);

  useEffect(() => {
    if (demoFixtures) {
      setHealth(null);
      setHealthError(null);
      setCorpusRepros([]);
      setCorpusReproId('');
      setReprosError(null);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const [status, reproList] = await Promise.all([
          api.fetchHealth(),
          api.listRepros(),
        ]);
        if (cancelled) return;
        setHealth(status);
        setHealthError(null);
        setCorpusRepros(reproList.repros);
        setReprosError(null);
        setCorpusReproId((current) => {
          if (current && reproList.repros.some((r) => r.id === current)) {
            return current;
          }
          return '';
        });
      } catch (err) {
        if (cancelled) return;
        setHealth(null);
        setHealthError(
          err instanceof Error ? err.message : 'Health check failed',
        );
        setCorpusRepros([]);
        setCorpusReproId('');
        setReprosError(
          err instanceof Error ? err.message : 'Failed to load corpus repros',
        );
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
      const extracted = await api.extractBrief(targetUrl, {
        fixture: !demoFixtures && intakeFixture ? true : undefined,
      });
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
      const reproId = demoFixtures
        ? source.brief.sourceUrl
        : corpusReproId.trim();
      if (!reproId) {
        throw new Error('Select a corpus repro before running the matrix.');
      }
      const matrix = await api.runMatrix({
        reproId,
        axisIds: exercised.length > 0 ? exercised : undefined,
      });
      setResults(matrix.results);
      setVerdict(matrix.verdict);
    } catch (err) {
      // Keep results/verdict null — never leave a stale conclusion after failure.
      setError(err instanceof Error ? err.message : 'Matrix run failed');
      setResults(null);
      setVerdict(null);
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
  const matrixDisabled =
    busy === 'matrix' || (!demoFixtures && !corpusReproId);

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
        <label className="demo-toggle">
          <input
            type="checkbox"
            checked={intakeFixture}
            onChange={(e) => setIntakeFixture(e.target.checked)}
          />
          <span>
            Use saved intake HTML fixture — sends{" "}
            <span className="mono-line">fixture:true</span> to{" "}
            <span className="mono-line">/api/intake</span>
          </span>
        </label>
      ) : null}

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
              {!demoFixtures ? (
                <label className="corpus-field" htmlFor="corpus-repro">
                  <span className="intake__label">Corpus repro</span>
                  {reprosError ? (
                    <p className="error-line">{reprosError}</p>
                  ) : (
                    <select
                      id="corpus-repro"
                      className="corpus-field__input"
                      value={corpusReproId}
                      onChange={(e) => {
                        setCorpusReproId(e.target.value);
                        setResults(null);
                        setVerdict(null);
                        setError(null);
                      }}
                      disabled={corpusRepros.length === 0 || busy === 'matrix'}
                    >
                      <option value="" disabled>
                        {corpusRepros.length === 0
                          ? 'Loading corpus…'
                          : 'Select a repro'}
                      </option>
                      {corpusRepros.map((repro) => (
                        <option key={repro.id} value={repro.id}>
                          {repro.label}
                        </option>
                      ))}
                    </select>
                  )}
                </label>
              ) : null}
              <button
                type="button"
                className="text-btn text-btn--strong"
                onClick={() => void onRunMatrix()}
                disabled={matrixDisabled}
              >
                {busy === 'matrix' ? 'Running matrix…' : 'Run matrix'}
              </button>
            </div>
          </>
        ) : null}

        {busy === 'matrix' ? (
          <p className="muted">Matrix running — previous verdict cleared.</p>
        ) : null}

        {results !== null ? (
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
