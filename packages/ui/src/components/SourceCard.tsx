import type { ReproBrief } from '@blindspot/contract';
import { Disclosure } from './Disclosure';

interface SourceCardProps {
  brief: ReproBrief;
  summary: string;
  scraperYaml: string;
  repairHistory: string[];
}

export function SourceCard({
  brief,
  summary,
  scraperYaml,
  repairHistory,
}: SourceCardProps) {
  return (
    <section className="panel" aria-labelledby="source-heading">
      <p className="eyebrow">Source</p>
      <h2 id="source-heading" className="panel__heading">
        {summary}
      </h2>
      <p className="source__url">
        <a href={brief.sourceUrl} target="_blank" rel="noreferrer">
          {brief.sourceUrl}
        </a>
      </p>

      <Disclosure summary="Repro brief, scraper, repair history">
        <div className="stack">
          <div>
            <h3 className="subhead">Observed</h3>
            <p className="prose">{brief.observed}</p>
          </div>
          <div>
            <h3 className="subhead">Expected</h3>
            <p className="prose">{brief.expected}</p>
          </div>
          <div>
            <h3 className="subhead">Steps</h3>
            <ol className="prose-list">
              {brief.steps.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
          </div>
          {(brief.versionHints.length > 0 || brief.envHints.length > 0) && (
            <div className="hint-row">
              {brief.versionHints.length > 0 && (
                <div>
                  <h3 className="subhead">Versions</h3>
                  <p className="mono-line">{brief.versionHints.join(' · ')}</p>
                </div>
              )}
              {brief.envHints.length > 0 && (
                <div>
                  <h3 className="subhead">Env hints</h3>
                  <p className="mono-line">{brief.envHints.join(' · ')}</p>
                </div>
              )}
            </div>
          )}
          <div>
            <h3 className="subhead">
              Scraper ({brief.extractorVersion}
              {brief.repaired ? ', repaired this fetch' : ''})
            </h3>
            <pre className="code-block">{scraperYaml}</pre>
          </div>
          <div>
            <h3 className="subhead">Repair history</h3>
            {repairHistory.length === 0 ? (
              <p className="muted">No repairs.</p>
            ) : (
              <ul className="prose-list">
                {repairHistory.map((entry) => (
                  <li key={entry}>{entry}</li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </Disclosure>
    </section>
  );
}
