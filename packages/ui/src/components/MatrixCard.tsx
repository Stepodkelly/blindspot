import type { Axis, RunResult } from '@blindspot/contract';
import { Disclosure } from './Disclosure';
import { StatusDot, statusDotKind, statusLabel } from './StatusDot';
import { resolveRunFidelity } from '../fidelity';

interface MatrixCardProps {
  axes: Axis[];
  results: RunResult[];
}

function resolveMeta(axes: Axis[], result: RunResult) {
  const axis = axes.find((a) => a.id === result.axisId);
  const variant = axis
    ? axis.baseline.id === result.variantId
      ? axis.baseline
      : axis.variants.find((v) => v.id === result.variantId)
    : undefined;
  return {
    axisLabel: axis?.label ?? result.axisId,
    value: variant?.label ?? result.variantId,
    fidelity: resolveRunFidelity(result, axis),
  };
}

export function MatrixCard({ axes, results }: MatrixCardProps) {
  return (
    <section className="panel" aria-labelledby="matrix-heading">
      <p className="eyebrow">Matrix</p>
      <h2 id="matrix-heading" className="panel__heading">
        Environments
      </h2>
      {results.length === 0 ? (
        <p className="matrix__empty muted">
          No environments completed. The harness exercised nothing for this
          repro — the verdict below is the finding.
        </p>
      ) : (
        <ul className="matrix">
          {results.map((result) => {
            const meta = resolveMeta(axes, result);
            // Dots/labels need a fidelity; unknown → treat as native for colour only
            // (never invents a simulated claim). Audit label still shows when known.
            const fidelityForStatus = meta.fidelity ?? 'native';
            const dot = statusDotKind(result.outcome, fidelityForStatus);
            const label = statusLabel(result.outcome, fidelityForStatus);
            return (
              <li
                key={`${result.axisId}:${result.variantId}:${result.startedAt}`}
                className="matrix__row"
              >
                <div className="matrix__main">
                  <span className="matrix__axis">
                    {meta.axisLabel}
                    {result.isBaseline ? ' · baseline' : ''}
                  </span>
                  <span className="matrix__value">{meta.value}</span>
                  <span className="matrix__state">
                    <StatusDot kind={dot} />
                    <span
                      className={
                        dot === 'fail'
                          ? 'matrix__status matrix__status--fail'
                          : dot === 'simulated' || dot === 'error'
                            ? 'matrix__status matrix__status--rust'
                            : 'matrix__status'
                      }
                    >
                      {label}
                    </span>
                    {meta.fidelity ? (
                      <span
                        className={
                          meta.fidelity === 'simulated'
                            ? 'matrix__fidelity matrix__fidelity--simulated'
                            : 'matrix__fidelity'
                        }
                      >
                        {meta.fidelity}
                      </span>
                    ) : null}
                  </span>
                </div>
                <Disclosure summary="Output">
                  <dl className="meta-grid">
                    <div>
                      <dt>Exit</dt>
                      <dd className="mono-line">
                        {result.exitCode === null ? '—' : String(result.exitCode)}
                      </dd>
                    </div>
                    <div>
                      <dt>Duration</dt>
                      <dd className="mono-line">{result.durationMs} ms</dd>
                    </div>
                    <div className="meta-grid__wide">
                      <dt>Signature</dt>
                      <dd className="mono-line">{result.signature || '—'}</dd>
                    </div>
                    {meta.fidelity ? (
                      <div className="meta-grid__wide">
                        <dt>Fidelity</dt>
                        <dd
                          className={
                            meta.fidelity === 'simulated'
                              ? 'mono-line matrix__fidelity-note'
                              : 'mono-line'
                          }
                        >
                          {meta.fidelity === 'simulated'
                            ? 'simulated — approximates the real condition; not native'
                            : 'native'}
                        </dd>
                      </div>
                    ) : null}
                  </dl>
                  {result.stdout ? (
                    <div className="stack-tight">
                      <h3 className="subhead">stdout</h3>
                      <pre className="code-block">{result.stdout}</pre>
                    </div>
                  ) : null}
                  {result.stderr ? (
                    <div className="stack-tight">
                      <h3 className="subhead">stderr</h3>
                      <pre
                        className={
                          result.outcome === 'fail'
                            ? 'code-block code-block--fail'
                            : 'code-block'
                        }
                      >
                        {result.stderr}
                      </pre>
                    </div>
                  ) : null}
                  {!result.stdout && !result.stderr ? (
                    <p className="muted">No captured output.</p>
                  ) : null}
                </Disclosure>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
