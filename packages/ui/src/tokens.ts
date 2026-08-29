/**
 * Blindspot UI — single source of visual truth.
 *
 * Values mirror design/moth-tokens.css (Stepodkelly/MothMarket).
 * Restyle by editing this file only. Components use only var(--*).
 */

export const tokens = {
  color: {
    paper: '#f2f3ef',
    surface: 'rgba(252, 252, 249, 0.9)',
    surfaceSolid: '#fbfbf8',
    surfaceMuted: '#eceee9',
    ink: '#252927',
    muted: '#69706b',
    line: '#cfd3cc',
    lineStrong: '#aab0a8',
    /** Eyebrows, focus rings. Attention without alarm. */
    sage: '#68766a',
    sageSoft: '#dfe5dd',
    /** Simulated fidelity — approximation, not the real condition. */
    rust: '#886b5e',
    /** Genuine program failure. Never for harness error or pass. */
    error: '#9b5f58',
    primaryBtnText: '#f8f8f4',
    focusRing: 'rgba(104, 118, 106, 0.12)',
  },
  shadow: {
    panel: '0 16px 44px rgba(43, 48, 44, 0.08)',
  },
  font: {
    body: 'Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
    display: 'Georgia, "Times New Roman", serif',
    mono: 'ui-monospace, "SF Mono", Menlo, Consolas, monospace',
  },
  type: {
    h1: '34px',
    h1Leading: '1.05',
    h2: '25px',
    h2Leading: '1.15',
    metric: '23px',
    displaySm: '19px',
    body: '14px',
    bodyLeading: '1.55',
    label: '12px',
    meta: '11px',
    eyebrow: '10px',
    disclosure: '13px',
    weightDisplay: '500',
    weightBody: '400',
    weightLabel: '700',
    weightDisclosure: '650',
    weightEyebrow: '800',
  },
  space: {
    1: '4px',
    2: '8px',
    3: '12px',
    4: '16px',
    5: '24px',
    6: '32px',
    7: '48px',
    8: '64px',
    9: '96px',
  },
  layout: {
    /** Blindspot reading column; MothMarket dashboard uses 1280px. */
    shellWidth: 'min(820px, calc(100vw - 40px))',
    panelPadding: '24px',
    cardGap: '32px',
    padInline: '20px',
  },
  radius: {
    panel: '8px',
    control: '7px',
    chip: '6px',
  },
  size: {
    controlHeight: '46px',
    chipHeight: '30px',
    rowHeight: '43px',
    disclosureMin: '38px',
    statusDot: '7px',
    focusRing: '3px',
  },
  border: {
    width: '1px',
  },
  blur: {
    panel: '12px',
  },
  texture: {
    /** Hook for packages/ui/public paper asset; default none. */
    page: 'none',
    opacity: '0.64',
  },
  track: {
    eyebrow: '0.08em',
  },
  link: {
    underlineOffset: '0.15em',
  },
  breakpoint: {
    narrow: '40rem',
  },
  motion: {
    fast: '120ms',
    base: '180ms',
    ease: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
  },
} as const;

/** Injected once at boot. Property names match design/moth-tokens.css. */
export function tokensAsCssVars(): string {
  const t = tokens;
  return `
:root {
  color-scheme: light;

  --paper: ${t.color.paper};
  --surface: ${t.color.surface};
  --surface-solid: ${t.color.surfaceSolid};
  --surface-muted: ${t.color.surfaceMuted};

  --ink: ${t.color.ink};
  --muted: ${t.color.muted};

  --line: ${t.color.line};
  --line-strong: ${t.color.lineStrong};

  --sage: ${t.color.sage};
  --sage-soft: ${t.color.sageSoft};
  --rust: ${t.color.rust};
  --error: ${t.color.error};
  --primary-btn-text: ${t.color.primaryBtnText};
  --focus-ring: ${t.color.focusRing};

  --shadow: ${t.shadow.panel};

  --font-body: ${t.font.body};
  --font-display: ${t.font.display};
  --font-mono: ${t.font.mono};

  --size-h1: ${t.type.h1};
  --lh-h1: ${t.type.h1Leading};
  --size-h2: ${t.type.h2};
  --lh-h2: ${t.type.h2Leading};
  --size-metric: ${t.type.metric};
  --size-display-sm: ${t.type.displaySm};
  --size-body: ${t.type.body};
  --lh-body: ${t.type.bodyLeading};
  --size-label: ${t.type.label};
  --size-meta: ${t.type.meta};
  --size-eyebrow: ${t.type.eyebrow};
  --size-disclosure: ${t.type.disclosure};

  --weight-display: ${t.type.weightDisplay};
  --weight-body: ${t.type.weightBody};
  --weight-label: ${t.type.weightLabel};
  --weight-disclosure: ${t.type.weightDisclosure};
  --weight-eyebrow: ${t.type.weightEyebrow};

  --space-1: ${t.space[1]};
  --space-2: ${t.space[2]};
  --space-3: ${t.space[3]};
  --space-4: ${t.space[4]};
  --space-5: ${t.space[5]};
  --space-6: ${t.space[6]};
  --space-7: ${t.space[7]};
  --space-8: ${t.space[8]};
  --space-9: ${t.space[9]};

  --shell-width: ${t.layout.shellWidth};
  --panel-padding: ${t.layout.panelPadding};
  --card-gap: ${t.layout.cardGap};
  --pad-inline: ${t.layout.padInline};

  --radius-panel: ${t.radius.panel};
  --radius-control: ${t.radius.control};
  --radius-chip: ${t.radius.chip};

  --control-height: ${t.size.controlHeight};
  --chip-height: ${t.size.chipHeight};
  --row-height: ${t.size.rowHeight};
  --disclosure-min: ${t.size.disclosureMin};
  --status-dot: ${t.size.statusDot};
  --focus-ring-width: ${t.size.focusRing};

  --border-width: ${t.border.width};
  --panel-blur: ${t.blur.panel};

  --page-texture: ${t.texture.page};
  --page-texture-opacity: ${t.texture.opacity};

  --track-eyebrow: ${t.track.eyebrow};
  --link-underline-offset: ${t.link.underlineOffset};
  --bp-narrow: ${t.breakpoint.narrow};

  --motion-fast: ${t.motion.fast};
  --motion-base: ${t.motion.base};
  --ease: ${t.motion.ease};
}
`.trim();
}
