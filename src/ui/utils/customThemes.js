const STORAGE_KEY = "fb-custom-themes";
const STYLE_ID = "fb-custom-theme-styles";

export const THEME_VARS = [
  { key: "--color-bg-base", label: "Window background" },
  { key: "--color-bg-sidebar", label: "Activity bar" },
  { key: "--color-bg-surface", label: "Panels & cards" },
  { key: "--color-bg-hover", label: "Hover state" },
  { key: "--color-title-bar", label: "Title bar" },
  { key: "--color-sidebar-header", label: "Sidebar header" },
  { key: "--color-bg-reader", label: "Reader background" },
  { key: "--color-bg-desk", label: "Trainer desk" },
  { key: "--color-bg-editor", label: "Light or dark" },
  { key: "--color-fg-primary", label: "Primary text" },
  { key: "--color-fg-secondary", label: "Secondary text" },
  { key: "--color-fg-tertiary", label: "Dimmed text" },
  { key: "--color-fg-icon", label: "Inactive icons" },
  { key: "--color-accent", label: "Accent / active" },
  { key: "--color-accent-subtle", label: "Accent tint" },
  { key: "--color-on-accent", label: "Text on accent" },
  { key: "--color-border", label: "Borders" },
  { key: "--color-line", label: "Dividers" },
  { key: "--color-border-strong", label: "Input & control borders" },
  { key: "--color-tree-indent", label: "Tree indent line" },
  { key: "--color-hl-1", label: "Highlight 1" },
  { key: "--color-hl-2", label: "Highlight 2" },
  { key: "--color-hl-3", label: "Highlight 3" },
  { key: "--color-hl-4", label: "Highlight 4" },
  { key: "--color-on-review", label: "Review · Button label" },
  { key: "--color-review-again", label: "Review · Again" },
  { key: "--color-review-hard", label: "Review · Hard" },
  { key: "--color-review-good", label: "Review · Good" },
  { key: "--color-review-easy", label: "Review · Easy" },
  { key: "--color-graph-bg", label: "Graph · Background" },
  { key: "--color-graph-label", label: "Graph · Labels" },
  { key: "--color-graph-outline", label: "Graph · Label outline" },
  { key: "--color-graph-outline-on", label: "Graph · Outline labels", options: ["on", "off"] },
  { key: "--color-graph-ring", label: "Graph · Node ring" },
  { key: "--color-graph-ring-on", label: "Graph · Ring nodes", options: ["on", "off"] },
  { key: "--color-graph-link-style", label: "Graph · Link style", options: ["neutral", "ink", "kind", "blend"] },
  { key: "--color-graph-edge", label: "Graph · Resting links" },
  { key: "--color-graph-document", label: "Graph · Document" },
  { key: "--color-graph-folder", label: "Graph · Folder" },
  { key: "--color-graph-flashcard", label: "Graph · Flashcard" },
  { key: "--color-graph-tag", label: "Graph · Tag" },
  { key: "--color-graph-deck", label: "Graph · Deck" },
  { key: "--color-graph-link", label: "Graph · Link" },
  { key: "--color-graph-disconnect", label: "Graph · Disconnect" },
  { key: "--color-graph-inherit", label: "Graph · Inherit" },
  { key: "--color-card", label: "Card" },
  { key: "--color-card-edge", label: "Card · Edge" },
  { key: "--color-card-ink", label: "Card · Text" },
  { key: "--color-card-ink-2", label: "Card · Secondary text" },
  { key: "--color-card-line", label: "Card · Divider" },
  { key: "--color-card-field", label: "Card · Answer field" },
  { key: "--color-card-pile", label: "Card · Pile" },
  { key: "--color-card-pile-edge", label: "Card · Pile edge" },
  { key: "--shadow-card", label: "Card · Shadow", type: "text" },
  { key: "--color-pop-halo", label: "Review pop halo", type: "text" },
  { key: "--color-kraft", label: "Box · Kraft" },
  { key: "--color-kraft-edge", label: "Box · Kraft edge" },
  { key: "--color-kraft-print", label: "Box · Count" },
  { key: "--color-box-slate", label: "Deck cover · 1" },
  { key: "--color-box-sage", label: "Deck cover · 2" },
  { key: "--color-box-ochre", label: "Deck cover · 3" },
  { key: "--color-box-brick", label: "Deck cover · 4" },
  { key: "--color-box-plum", label: "Deck cover · 5" },
  { key: "--color-box-ink", label: "Deck cover · 6" },
  { key: "--color-danger", label: "Danger / error" },
  { key: "--color-danger-bg", label: "Danger background", type: "text" },
  { key: "--color-on-danger", label: "Text on danger" },
  { key: "--shadow-sm", label: "Resting shadow", type: "text" },
  { key: "--shadow-float", label: "Float shadow", type: "text" },
  { key: "--font-sans", label: "Interface font", type: "text" },
  { key: "--font-mono", label: "Mono font", type: "text" },
  { key: "--font-card", label: "Card font", type: "text" },
  { key: "--roundness", label: "Roundness (× corners)", type: "text" },
  { key: "--motion", label: "Animation length (×)", type: "text" },
  { key: "--texture-screen", label: "Screen texture", type: "text" },
  { key: "--texture-card", label: "Card texture", type: "text" },
];

export function loadCustomThemes() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]");
  } catch {
    return [];
  }
}

export function saveCustomTheme(theme) {
  const themes = loadCustomThemes().filter((t) => t.name !== theme.name);
  themes.push(theme);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(themes));
  injectCustomThemeCSS(themes);
}

export function deleteCustomTheme(name) {
  const themes = loadCustomThemes().filter((t) => t.name !== name);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(themes));
  injectCustomThemeCSS(themes);
}


const withDerived = (colors) => ({
  "--color-fg-tertiary": "color-mix(in srgb, var(--color-fg-secondary) 65%, var(--color-bg-base))",
  "--color-line": "color-mix(in srgb, var(--color-border) 70%, var(--color-bg-base))",
  "--color-bg-desk": "color-mix(in srgb, var(--color-bg-base) 94%, var(--color-fg-primary))",
  "--color-scrim": "rgba(0, 0, 0, 0.5)",
  ...colors,
});

const INLINE_IMAGE = /url\(\s*(?:"data:image\/[^"\n\r\f]*"|'data:image\/[^'\n\r\f]*'|data:image\/[^)\s"']*)\s*\)/gi;

/**
 * A theme value must stay one CSS value that loads nothing from outside the app.
 * Braces, semicolons, angle brackets, comments and escapes could break out of the rule.
 * Anything that names a resource could reach the network. Inline `data:image/` URLs stay allowed.
 */
export function isSafeThemeValue(value) {
  const rest = String(value).replace(INLINE_IMAGE, "");
  return !/[{};<>\\]|\/\*|url\(|image-set|src\(|@import|\/\//i.test(rest);
}

export function themeRule(name, colors) {
  return `[data-theme="${CSS.escape(name)}"] {\n` +
    Object.entries(withDerived(colors))
      .filter(([k, v]) => /^--[\w-]+$/.test(k) && isSafeThemeValue(v))
      .map(([k, v]) => `  ${k}: ${v};`).join("\n") +
    "\n}";
}

export function injectCustomThemeCSS(themes) {
  let el = document.getElementById(STYLE_ID);
  if (!el) {
    el = document.createElement("style");
    el.id = STYLE_ID;
    document.head.appendChild(el);
  }
  el.textContent = themes.map((t) => themeRule(t.name, t.colors)).join("\n\n");
}

function toHex(color) {
  if (!color) return "#000000";
  if (/^#[0-9a-fA-F]{6}$/.test(color)) return color.toLowerCase();
  try {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, 1, 1);
    const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
    return "#" + [r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("");
  } catch {
    return "#000000";
  }
}

/** Reads the active theme, or the built-in `themeId` through a hidden probe element. */
export function resolvedThemeColors(themeId) {
  const probe = themeId ? document.body.appendChild(Object.assign(document.createElement("div"), { hidden: true })) : null;
  probe?.setAttribute("data-theme", themeId);
  const style = getComputedStyle(probe ?? document.documentElement);
  const colors = Object.fromEntries(
    THEME_VARS.map(({ key, type, options }) => {
      const raw = style.getPropertyValue(key).trim();
      if (key === "--color-bg-editor") return [key, raw || "dark"];
      if (type === "text") return [key, raw || ""];
      if (options) return [key, options.includes(raw) ? raw : options[0]];
      return [key, toHex(raw)];
    }),
  );
  probe?.remove();
  return colors;
}
