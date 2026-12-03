/* Ready-made values for the non-colour theme fields, so Normal mode offers choices instead of CSS.
   Each list takes `t` and runs at render. */

const grid = (rgba, px) =>
  `linear-gradient(${rgba} 1px, transparent 1px) 0 0 / ${px}px ${px}px, ` +
  `linear-gradient(90deg, ${rgba} 1px, transparent 1px) 0 0 / ${px}px ${px}px`;

export const MONO = '"Geist Mono", "Cascadia Code", Consolas, monospace';

export const GRAIN = "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.9' numOctaves='2'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)' opacity='.07'/%3E%3C/svg%3E\")";

export const fontChoices = (t) => [
  { label: t('App default'), value: '"Didact Gothic", "Noto Sans", system-ui, sans-serif' },
  { label: t('Clean sans'), value: '"Noto Sans", system-ui, sans-serif' },
  { label: t('System'), value: 'system-ui, sans-serif' },
  { label: t('Book serif'), value: 'Georgia, "Palatino Linotype", "Book Antiqua", serif' },
  { label: t('Typewriter'), value: '"Courier New", Courier, monospace' },
  { label: t('Code mono'), value: MONO },
  { label: t('Handwriting'), value: '"Segoe Print", "Bradley Hand", "Comic Neue", cursive' },
];

export const screenTextureChoices = (t) => [
  { label: t('None'), value: 'none' },
  { label: t('Grid'), value: grid('rgba(128,128,128,.12)', 24) },
  { label: t('Paper grain'), value: GRAIN },
  { label: t('Starfield'), value:
    'radial-gradient(1px 1px at 20px 30px, rgba(255,255,255,.55), transparent) 0 0 / 340px 220px, ' +
    'radial-gradient(1px 1px at 130px 90px, rgba(200,220,255,.45), transparent) 0 0 / 340px 220px, ' +
    'radial-gradient(1.5px 1.5px at 210px 160px, rgba(255,255,255,.4), transparent) 0 0 / 340px 220px, ' +
    'radial-gradient(1px 1px at 300px 45px, rgba(255,230,200,.45), transparent) 0 0 / 340px 220px' },
  { label: t('Scanlines'), value:
    'repeating-linear-gradient(rgba(0,0,0,.2) 0 1px, transparent 1px 3px), ' +
    'radial-gradient(ellipse at center, transparent 55%, rgba(0,0,0,.5))' },
  { label: t('Vignette'), value: 'radial-gradient(ellipse at center, transparent 60%, rgba(0,0,0,.35))' },
];

export const cardTextureChoices = (t) => [
  { label: t('None'), value: 'none' },
  { label: t('Graph paper'), value: grid('rgba(70,110,170,.12)', 12) },
  { label: t('Ruled index card'), value:
    'linear-gradient(transparent 0 30px, rgba(190,60,60,.4) 30px 31px, transparent 31px) no-repeat, ' +
    'repeating-linear-gradient(transparent 0 23px, rgba(70,110,170,.22) 23px 24px)' },
  { label: t('Paper grain'), value: GRAIN },
  { label: t('Nebula'), value:
    'radial-gradient(circle at 85% 10%, rgba(124,140,255,.2), transparent 60%), ' +
    'radial-gradient(circle at 10% 90%, rgba(255,107,214,.14), transparent 55%)' },
  { label: t('Soft glow'), value: 'linear-gradient(rgba(255,255,255,.08), transparent 45%)' },
];

/** The friendly control for each non-colour field in Normal mode. */
export const NORMAL_CONTROLS = {
  '--font-sans': fontChoices,
  '--font-mono': fontChoices,
  '--font-card': fontChoices,
  '--texture-screen': screenTextureChoices,
  '--texture-card': cardTextureChoices,
  '--roundness': 'scale',
  '--motion': 'scale',
};
