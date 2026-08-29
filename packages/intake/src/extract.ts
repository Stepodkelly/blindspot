/**
 * Apply a declarative YAML extractor to HTML → ReproBrief | ExtractionFailure.
 */
import { readFileSync } from 'node:fs';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import type { ExtractionFailure, ReproBrief } from '@blindspot/contract';

export interface FieldConfig {
  selector: string;
  regex?: string | null;
  multi?: boolean;
  split?: string | null;
  /**
   * Find an h1–h6 whose text contains this substring (case-insensitive), then
   * take the first following element matching `selector`. Cheap anchor for
   * generic pages that label sections in headings without stable classes.
   */
  followHeading?: string | null;
  /**
   * Find a <dt> whose text contains this substring, then take the following <dd>
   * (selector is ignored for the match, but should be `dd` for clarity).
   */
  dtLabel?: string | null;
}

export interface ExtractorConfig {
  version: string;
  host: string;
  sourceUrlDefault?: string;
  fields: {
    observed: FieldConfig;
    expected: FieldConfig;
    steps: FieldConfig;
    versionHints: FieldConfig;
    envHints: FieldConfig;
  };
}

const fieldConfigSchema = z.object({
  selector: z.string().min(1),
  regex: z.string().nullable().optional(),
  multi: z.boolean().optional(),
  split: z.string().nullable().optional(),
  followHeading: z.string().nullable().optional(),
  dtLabel: z.string().nullable().optional(),
});

export const extractorConfigSchema = z.object({
  version: z.string().min(1),
  host: z.string().min(1),
  sourceUrlDefault: z.string().optional(),
  fields: z.object({
    observed: fieldConfigSchema,
    expected: fieldConfigSchema,
    steps: fieldConfigSchema,
    versionHints: fieldConfigSchema,
    envHints: fieldConfigSchema,
  }),
});

const reproBriefSchema = z.object({
  sourceUrl: z.string().min(1),
  fetchedAt: z.string().min(1),
  observed: z.string().min(1),
  expected: z.string().min(1),
  steps: z.array(z.string().min(1)).min(1),
  versionHints: z.array(z.string()),
  envHints: z.array(z.string()),
  extractorVersion: z.string().min(1),
  repaired: z.boolean(),
});

export type ExtractOk = { ok: true; brief: ReproBrief };
export type ExtractErr = { ok: false; failure: ExtractionFailure };
export type ExtractResult = ExtractOk | ExtractErr;

export function loadExtractorConfig(yamlPath: string): ExtractorConfig {
  const raw = readFileSync(yamlPath, 'utf8');
  const parsed = parseYaml(raw);
  return extractorConfigSchema.parse(parsed) as ExtractorConfig;
}

export function loadExtractorConfigFromString(yamlText: string): ExtractorConfig {
  const parsed = parseYaml(yamlText);
  return extractorConfigSchema.parse(parsed) as ExtractorConfig;
}

/** Minimal CSS-ish query over a flat HTML string (no DOM dependency). */
function queryAll(html: string, selector: string): string[] {
  const s = selector.trim();

  // Comma-separated alternatives
  if (s.includes(',')) {
    const out: string[] = [];
    for (const part of s.split(',')) {
      out.push(...queryAll(html, part.trim()));
    }
    return out;
  }

  // tag.class  or  tag#id  or  .class  or  #id  or  tag[attr]  or  tag
  const classMatch = s.match(/^([a-zA-Z][\w-]*)?\.([\w-]+)$/);
  const idMatch = s.match(/^([a-zA-Z][\w-]*)?#([\w-]+)$/);
  const attrMatch = s.match(/^([a-zA-Z][\w-]*)?\[([^=\]]+)(?:=["']?([^"'\]]+)["']?)?\]$/);
  const tagOnly = s.match(/^([a-zA-Z][\w-]*)$/);
  // compound: "ol.repro-steps li" → find parent then children
  const descendant = s.match(/^([^\s]+)\s+([^\s]+)$/);

  if (descendant) {
    const parents = queryAll(html, descendant[1]!);
    const childSel = descendant[2]!;
    const out: string[] = [];
    for (const parentInner of parents) {
      // parents here are outerHTML-ish; re-query inside
      out.push(...queryAll(parentInner, childSel));
    }
    // Prefer matching real nested structure from full html
    if (out.length === 0) {
      return queryDescendant(html, descendant[1]!, childSel);
    }
    return out.map(stripTags).map(normalizeWs).filter(Boolean);
  }

  if (classMatch) {
    const tag = classMatch[1] ?? '[a-zA-Z][\\w-]*';
    const cls = classMatch[2]!;
    return matchTagged(html, tag, { className: cls });
  }
  if (idMatch) {
    const tag = idMatch[1] ?? '[a-zA-Z][\\w-]*';
    const id = idMatch[2]!;
    return matchTagged(html, tag, { id });
  }
  if (attrMatch) {
    const tag = attrMatch[1] ?? '[a-zA-Z][\\w-]*';
    const attr = attrMatch[2]!;
    const val = attrMatch[3];
    return matchTagged(html, tag, { attr, attrVal: val });
  }
  if (tagOnly) {
    return matchTagged(html, tagOnly[1]!, {});
  }

  // Fallback: treat as class
  if (s.startsWith('.')) {
    return matchTagged(html, '[a-zA-Z][\\w-]*', { className: s.slice(1) });
  }
  return [];
}

function queryDescendant(html: string, parentSel: string, childSel: string): string[] {
  const parentRe = selectorToOpenTagRe(parentSel);
  if (!parentRe) return [];
  const out: string[] = [];
  let m: RegExpExecArray | null;
  const re = new RegExp(parentRe.source, 'gi');
  while ((m = re.exec(html)) !== null) {
    const start = m.index;
    const tagName = (m[1] ?? 'div').toLowerCase();
    const close = findClose(html, start, tagName);
    const block = html.slice(start, close);
    const texts = queryAll(block, childSel);
    // queryAll on block may recurse; for simple child tags collect directly
    if (texts.length) out.push(...texts);
  }
  return out;
}

function selectorToOpenTagRe(selector: string): RegExp | null {
  const classMatch = selector.trim().match(/^([a-zA-Z][\w-]*)?\.([\w-]+)$/);
  if (classMatch) {
    const tag = classMatch[1] ?? '([a-zA-Z][\\w-]*)';
    const cls = classMatch[2]!;
    if (classMatch[1]) {
      return new RegExp(
        `<(${tag})\\b[^>]*\\bclass=["'][^"']*\\b${escapeRe(cls)}\\b[^"']*["'][^>]*>`,
        'i',
      );
    }
    return new RegExp(
      `<([a-zA-Z][\\w-]*)\\b[^>]*\\bclass=["'][^"']*\\b${escapeRe(cls)}\\b[^"']*["'][^>]*>`,
      'i',
    );
  }
  const tagOnly = selector.trim().match(/^([a-zA-Z][\w-]*)$/);
  if (tagOnly) return new RegExp(`<(${tagOnly[1]})\\b[^>]*>`, 'i');
  return null;
}

function findClose(html: string, openIdx: number, tagName: string): number {
  const openRe = new RegExp(`<${tagName}\\b[^>]*>`, 'gi');
  const closeRe = new RegExp(`</${tagName}\\s*>`, 'gi');
  openRe.lastIndex = openIdx + 1;
  closeRe.lastIndex = openIdx + 1;
  let depth = 1;
  let pos = openIdx + 1;
  while (depth > 0 && pos < html.length) {
    openRe.lastIndex = pos;
    closeRe.lastIndex = pos;
    const nextOpen = openRe.exec(html);
    const nextClose = closeRe.exec(html);
    if (!nextClose) return html.length;
    if (nextOpen && nextOpen.index < nextClose.index) {
      depth++;
      pos = nextOpen.index + nextOpen[0].length;
    } else {
      depth--;
      pos = nextClose.index + nextClose[0].length;
      if (depth === 0) return pos;
    }
  }
  return html.length;
}

function matchTagged(
  html: string,
  tag: string,
  opts: { className?: string; id?: string; attr?: string; attrVal?: string },
): string[] {
  const tagPat = tag.startsWith('[') ? tag : escapeRe(tag);
  const openRe = new RegExp(`<(${tagPat})\\b([^>]*)>`, 'gi');
  const out: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = openRe.exec(html)) !== null) {
    const attrs = m[2] ?? '';
    const tagName = m[1]!;
    if (opts.className) {
      const cm = attrs.match(/\bclass=["']([^"']*)["']/i);
      if (!cm || !new RegExp(`(?:^|\\s)${escapeRe(opts.className)}(?:\\s|$)`).test(cm[1]!)) {
        continue;
      }
    }
    if (opts.id) {
      const im = attrs.match(/\bid=["']([^"']*)["']/i);
      if (!im || im[1] !== opts.id) continue;
    }
    if (opts.attr) {
      const am = attrs.match(new RegExp(`\\b${escapeRe(opts.attr)}=["']([^"']*)["']`, 'i'));
      if (!am) continue;
      if (opts.attrVal !== undefined && am[1] !== opts.attrVal) continue;
    }
    const start = m.index;
    const end = findClose(html, start, tagName.toLowerCase());
    const inner = html.slice(m.index + m[0].length, end - `</${tagName}>`.length);
    // For void-ish / self content: if close not found cleanly, take until next tag
    const text = stripTags(inner);
    const norm = normalizeWs(text);
    if (norm) out.push(norm);
  }
  return out;
}

function stripTags(s: string): string {
  return s
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"');
}

function normalizeWs(s: string): string {
  return s.replace(/\s+/g, ' ').trim();
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function textAfterHeading(html: string, headingSubstr: string, contentSelector: string): string[] {
  const needle = headingSubstr.toLowerCase();
  const headingRe = /<(h[1-6])\b([^>]*)>([\s\S]*?)<\/\1>/gi;
  let m: RegExpExecArray | null;
  while ((m = headingRe.exec(html)) !== null) {
    const headingText = normalizeWs(stripTags(m[3]!));
    if (!headingText.toLowerCase().includes(needle)) continue;
    const after = html.slice(m.index + m[0].length, m.index + m[0].length + 4000);
    // Prefer the immediate next block element matching the content selector
    const found = queryAll(after, contentSelector);
    if (found.length) return found;
    // Bare sibling: first p/div/dd/span/li after the heading
    const sib = after.match(/<(p|div|dd|span|li|td)\b([^>]*)>([\s\S]*?)<\/\1>/i);
    if (sib) {
      const t = normalizeWs(stripTags(sib[3]!));
      if (t) return [t];
    }
  }
  return [];
}

function textFromDtDd(html: string, dtSubstr: string): string[] {
  const needle = dtSubstr.toLowerCase();
  const dtRe = /<dt\b([^>]*)>([\s\S]*?)<\/dt>\s*<dd\b([^>]*)>([\s\S]*?)<\/dd>/gi;
  let m: RegExpExecArray | null;
  const out: string[] = [];
  while ((m = dtRe.exec(html)) !== null) {
    const dtText = normalizeWs(stripTags(m[2]!));
    if (!dtText.toLowerCase().includes(needle)) continue;
    const ddText = normalizeWs(stripTags(m[4]!));
    if (ddText) out.push(ddText);
  }
  return out;
}

function applyField(html: string, field: FieldConfig): string | string[] | null {
  let matches: string[] = [];

  if (field.dtLabel) {
    matches = textFromDtDd(html, field.dtLabel);
  } else if (field.followHeading) {
    matches = textAfterHeading(html, field.followHeading, field.selector);
  } else {
    matches = queryAll(html, field.selector);
  }

  if (!matches.length) return null;

  let values = matches;
  if (field.regex) {
    const re = new RegExp(field.regex, 'i');
    values = matches
      .map((v) => {
        const m = v.match(re);
        return m?.[1] ?? m?.[0] ?? '';
      })
      .filter(Boolean);
  }

  if (field.multi || field.split) {
    let items: string[] = field.multi ? values : [values.join(' ')];
    if (field.split) {
      const splitter = new RegExp(field.split);
      items = items.flatMap((v) => v.split(splitter)).map(normalizeWs).filter(Boolean);
    }
    return items.length ? items : null;
  }

  return values[0] ?? null;
}

export interface ExtractOptions {
  sourceUrl: string;
  fetchedAt?: string;
  snapshotPath: string;
  repaired?: boolean;
}

/**
 * Apply extractor config to HTML. Never throws for match failures — returns ExtractionFailure.
 */
export function extract(
  html: string,
  config: ExtractorConfig,
  opts: ExtractOptions,
): ExtractResult {
  if (!html || !normalizeWs(stripTags(html))) {
    return {
      ok: false,
      failure: {
        reason: 'empty',
        detail: 'HTML snapshot is empty or contains no text',
        snapshotPath: opts.snapshotPath,
      },
    };
  }

  const observed = applyField(html, config.fields.observed);
  const expected = applyField(html, config.fields.expected);
  const steps = applyField(html, config.fields.steps);
  const versionHints = applyField(html, config.fields.versionHints);
  const envHints = applyField(html, config.fields.envHints);

  const missing: string[] = [];
  if (observed == null || observed === '') missing.push('observed');
  if (expected == null || expected === '') missing.push('expected');
  if (steps == null || (Array.isArray(steps) && steps.length === 0)) missing.push('steps');

  if (missing.length) {
    return {
      ok: false,
      failure: {
        reason: 'no_match',
        detail: `Selectors missed fields: ${missing.join(', ')}`,
        snapshotPath: opts.snapshotPath,
      },
    };
  }

  const candidate = {
    sourceUrl: opts.sourceUrl,
    fetchedAt: opts.fetchedAt ?? new Date().toISOString(),
    observed: String(observed),
    expected: String(expected),
    steps: Array.isArray(steps) ? steps.map(String) : [String(steps)],
    versionHints: versionHints == null
      ? []
      : Array.isArray(versionHints)
        ? versionHints.map(String)
        : [String(versionHints)],
    envHints: envHints == null
      ? []
      : Array.isArray(envHints)
        ? envHints.map(String)
        : [String(envHints)],
    extractorVersion: config.version,
    repaired: opts.repaired ?? false,
  };

  const parsed = reproBriefSchema.safeParse(candidate);
  if (!parsed.success) {
    return {
      ok: false,
      failure: {
        reason: 'schema_invalid',
        detail: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
        snapshotPath: opts.snapshotPath,
      },
    };
  }

  return { ok: true, brief: parsed.data as ReproBrief };
}
