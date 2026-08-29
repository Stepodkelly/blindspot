/**
 * Live path smoke (plain JS): mirrors App → data.ts against :8787.
 */
const API = process.env.VITE_API_BASE ?? 'http://127.0.0.1:8787';
const INTAKE_URL =
  'https://status.hashicorp.com/incidents/api-latency-elevated-us-east-1';

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

async function api(path, init) {
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: {
      Accept: 'application/json',
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...init?.headers,
    },
  });
  const body = await res.json();
  if (!res.ok) {
    throw new Error(body.detail || body.error || `HTTP ${res.status} ${path}`);
  }
  return body;
}

const health = await api('/api/health');
assert(health.ok === true, 'health.ok');
assert(health.intake.available === true, `intake: ${health.intake.detail}`);
console.log('health ok', {
  intake: health.intake.detail,
  exercised: health.exercisedAxes.map((a) => a.id),
  unexercisedCount: health.unexercisedAxes.length,
});

const brief = await api('/api/intake', {
  method: 'POST',
  body: JSON.stringify({ url: INTAKE_URL, fixture: true }),
});
assert(brief.sourceUrl === INTAKE_URL, 'sourceUrl');
assert(typeof brief.observed === 'string' && brief.observed.length > 0, 'observed');
assert(Array.isArray(brief.steps) && brief.steps.length > 0, 'steps');
assert(typeof brief.expected === 'string', 'expected');
assert(Array.isArray(brief.versionHints), 'versionHints');
assert(Array.isArray(brief.envHints), 'envHints');
assert(typeof brief.extractorVersion === 'string', 'extractorVersion');
assert(typeof brief.repaired === 'boolean', 'repaired');
// What SourceCard renders after data.ts mapping:
const sourceView = {
  brief,
  summary: brief.observed.split('\n')[0],
  scraperYaml: '',
  repairHistory: brief.repaired ? ['Extractor was repaired during this fetch.'] : [],
};
console.log('source card payload ok', {
  summary: sourceView.summary.slice(0, 90),
  steps: brief.steps.length,
  repaired: brief.repaired,
  extractorVersion: brief.extractorVersion,
});

const broken = await api('/api/intake', {
  method: 'POST',
  body: JSON.stringify({ url: INTAKE_URL, fixture: true, simulateBreak: true }),
});
assert(broken.repaired === true, 'simulateBreak repaired');
console.log('simulateBreak ok', { extractorVersion: broken.extractorVersion });

const axes = await api('/api/axes');
assert(Array.isArray(axes.axes) && axes.axes.length > 0, 'axes');
const exercised = axes.axes.filter((a) => a.exercised).map((a) => a.id);

const locale = await api('/api/matrix', {
  method: 'POST',
  body: JSON.stringify({ reproId: 'locale-sort', axisIds: exercised }),
});
assert(locale.verdict.kind === 'env_attributed', `got ${locale.verdict.kind}`);
assert(typeof locale.verdict.statement === 'string', 'statement');
assert(Array.isArray(locale.verdict.untestedAxes), 'untestedAxes');
assert(Array.isArray(locale.verdict.evidence), 'evidence');
for (const r of locale.results) {
  assert(['pass', 'fail', 'error'].includes(r.outcome), r.outcome);
  const axis = axes.axes.find((a) => a.id === r.axisId);
  assert(axis, `MatrixCard missing axis ${r.axisId}`);
  const variant =
    axis.baseline.id === r.variantId
      ? axis.baseline
      : axis.variants.find((v) => v.id === r.variantId);
  assert(variant, `MatrixCard missing variant ${r.axisId}/${r.variantId}`);
}
console.log('matrix+verdict cards ok (locale-sort)', {
  kind: locale.verdict.kind,
  statement: locale.verdict.statement,
  rows: locale.results.length,
  untested: locale.verdict.untestedAxes.map((a) => a.id),
});

const control = await api('/api/matrix', {
  method: 'POST',
  body: JSON.stringify({ reproId: 'control-passes', axisIds: exercised }),
});
assert(control.verdict.kind === 'not_proven', `got ${control.verdict.kind}`);
console.log('matrix+verdict cards ok (control-passes)', {
  kind: control.verdict.kind,
  statement: control.verdict.statement.slice(0, 120),
});

const bad = await fetch(`${API}/api/matrix`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ reproId: INTAKE_URL }),
});
const badBody = await bad.json();
console.log('issue-URL-as-reproId probe', {
  status: bad.status,
  kind: badBody.verdict?.kind,
  error: badBody.error,
  detail: badBody.detail ? String(badBody.detail).slice(0, 140) : undefined,
  note: 'UI now requires an explicit corpus repro id for live matrix',
});

console.log('\nLIVE_E2E_OK — Source/Matrix/Verdict shapes match card expectations');
