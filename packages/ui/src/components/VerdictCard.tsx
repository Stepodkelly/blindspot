import type { Axis, Verdict, VerdictKind } from '@blindspot/contract';
import { Disclosure } from './Disclosure';
import { summarizeCitedFidelity } from '../fidelity';

interface VerdictCardProps {
  verdict: Verdict;
  axes: Axis[];
  approvalPending: boolean;
  posting: boolean;
  postedUrl: string | null;
  onApprove: () => void;
  onCancelApproval: () => void;
  onRequestPost: () => void;
}

function eyebrowFor(kind: VerdictKind): {
  text: string;
  tone: 'error' | 'rust' | 'sage';
  statement: 'full' | 'held' | 'muted';
} {
  switch (kind) {
    case 'likely_real':
      return { text: 'Likely real', tone: 'error', statement: 'full' };
    case 'reproduced_unattributed':
      return {
        text: 'Reproduced, unattributed',
        tone: 'error',
        statement: 'held',
      };
    case 'env_attributed':
      return {
        text: 'Environment-attributed',
        tone: 'rust',
        statement: 'full',
      };
    case 'not_proven':
      return { text: 'Not proven', tone: 'sage', statement: 'muted' };
  }
}

function fidelityNote(
  summaries: ReturnType<typeof summarizeCitedFidelity>,
): string | null {
  const withSimulated = summaries.filter((s) =>
    s.fidelities.includes('simulated'),
  );
  if (withSimulated.length === 0) return null;

  const parts = withSimulated.map((s) => {
    if (s.fidelities.length > 1) {
      return `${s.label} — native and simulated`;
    }
    return `${s.label} — simulated`;
  });

  return (
    `Fidelity on cited evidence: ${parts.join('; ')}. ` +
    'Simulated runs approximate the real condition — not a native observation.'
  );
}

export function VerdictCard({
  verdict,
  axes,
  approvalPending,
  posting,
  postedUrl,
  onApprove,
  onCancelApproval,
  onRequestPost,
}: VerdictCardProps) {
  const eyebrow = eyebrowFor(verdict.kind);
  const nondeterministic = /nondeterministic/i.test(verdict.statement);
  const fidelitySummaries = summarizeCitedFidelity(
    verdict.evidence,
    axes,
    verdict.attributedAxes,
  );
  const note = fidelityNote(fidelitySummaries);

  const statementClass =
    eyebrow.statement === 'muted'
      ? 'verdict__statement verdict__statement--muted'
      : eyebrow.statement === 'held'
        ? 'verdict__statement verdict__statement--held'
        : 'verdict__statement';

  return (
    <section className="panel panel--verdict" aria-labelledby="verdict-heading">
      <p className={`eyebrow eyebrow--${eyebrow.tone}`}>{eyebrow.text}</p>
      <h2 id="verdict-heading" className={statementClass}>
        {verdict.statement}
      </h2>

      {nondeterministic ? (
        <p className="verdict__finding-note">
          Nondeterministic reproduction — the same configuration both passed and
          failed. That is a finding, not a harness error.
        </p>
      ) : null}

      {note ? <p className="verdict__simulated-note">{note}</p> : null}

      {verdict.untestedAxes.length > 0 ? (
        <div className="verdict__blindspots">
          <p className="verdict__blindspots-label">Untested</p>
          <ul className="verdict__blindspots-list">
            {verdict.untestedAxes.map((axis) => (
              <li key={axis.id}>
                <span className="verdict__axis-name">{axis.label}</span>
                <span className="verdict__axis-reason">{axis.reason}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="muted">No untested axes in the registry for this run.</p>
      )}

      <Disclosure summary="Evidence summary">
        <p className="muted">
          {verdict.evidence.length} run
          {verdict.evidence.length === 1 ? '' : 's'} · kind{' '}
          <span className="mono-line">{verdict.kind}</span>
          {verdict.attributedAxes.length > 0
            ? ` · attributed: ${verdict.attributedAxes.join(', ')}`
            : ''}
        </p>
      </Disclosure>

      <div className="verdict__actions">
        {postedUrl ? (
          <p className="muted">
            Posted:{' '}
            <a href={postedUrl} target="_blank" rel="noreferrer">
              {postedUrl}
            </a>
          </p>
        ) : approvalPending ? (
          <p className="approval-line" role="group" aria-label="Confirm posting finding">
            <span className="approval-line__prompt">
              Post this finding to the source issue? This cannot be undone.
            </span>{' '}
            <button
              type="button"
              className="text-btn text-btn--error"
              onClick={onApprove}
              disabled={posting}
            >
              {posting ? 'Posting…' : 'Post'}
            </button>
            <span className="approval-line__sep" aria-hidden="true">
              /
            </span>
            <button
              type="button"
              className="text-btn"
              onClick={onCancelApproval}
              disabled={posting}
            >
              Cancel
            </button>
          </p>
        ) : (
          <button type="button" className="text-btn" onClick={onRequestPost}>
            Post finding…
          </button>
        )}
      </div>
    </section>
  );
}
