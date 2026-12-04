export const LIGHT_THEMES = [
  "light-workbench",
  "bauhaus-on-plaster",
  "herbarium",
];

export const DARK_THEMES = [
  "dark-workbench",
  "dark-workbench-lamp",
  "dark-cherry",
  "dark-cherry-lamp",
  "raven-indigo",
  "raven-indigo-lamp",
  "focus-blue",
  "focus-blue-lamp",
];

export const ADVANCED_THEMES = ["blueprint", "field-notebook", "matrix", "violin-studio"];

export const THEMES = [...LIGHT_THEMES, ...DARK_THEMES, ...ADVANCED_THEMES];

/** The `:root` fonts of index.css, so a theme that keeps them is not counted as Advanced. */
export const DEFAULT_FONTS = {
  "--font-sans": '"Didact Gothic", "Noto Sans", system-ui, sans-serif',
  "--font-mono": '"Geist Mono", "Cascadia Code", "Consolas", monospace',
  "--font-card": '"Didact Gothic", "Noto Sans", system-ui, sans-serif',
};

const plain = (v) => String(v ?? "").replace(/["'\s]/g, "").toLowerCase();
const isSet = (v) => v != null && String(v).trim() !== "";

/** A custom theme belongs to Advanced when it changes a font, the roundness, the animation length or a texture. */
export function isAdvancedCustom({ colors = {} }) {
  return ["--texture-screen", "--texture-card"].some((k) => isSet(colors[k]) && plain(colors[k]) !== "none")
    || ["--roundness", "--motion"].some((k) => isSet(colors[k]) && parseFloat(colors[k]) !== 1)
    || Object.entries(DEFAULT_FONTS).some(([k, d]) => isSet(colors[k]) && plain(colors[k]) !== plain(d));
}

/** The Appearance group of a theme id: "light", "dark" or "advanced". Custom themes follow their fields. */
export function themeGroup(id, customs = []) {
  if (LIGHT_THEMES.includes(id)) return "light";
  if (DARK_THEMES.includes(id)) return "dark";
  if (ADVANCED_THEMES.includes(id)) return "advanced";
  const custom = customs.find((c) => c.name === id);
  if (!custom) return "dark";
  if (isAdvancedCustom(custom)) return "advanced";
  return custom.colors?.["--color-bg-editor"] === "light" ? "light" : "dark";
}

export function themeLabel(t, id) {
  switch (id) {
    case "light-workbench": return t("Light workbench");
    case "bauhaus-on-plaster": return t("Bauhaus on plaster");
    case "herbarium": return t("Herbarium");
    case "dark-workbench": return t("Dark workbench · Focus");
    case "dark-workbench-lamp": return t("Dark workbench · Lamp");
    case "dark-cherry": return t("Dark cherry · Focus");
    case "dark-cherry-lamp": return t("Dark cherry · Lamp");
    case "raven-indigo": return t("Raven indigo · Focus");
    case "raven-indigo-lamp": return t("Raven indigo · Lamp");
    case "focus-blue": return t("Calm blue · Focus");
    case "focus-blue-lamp": return t("Calm blue · Lamp");
    case "blueprint": return t("Blueprint");
    case "field-notebook": return t("Field notebook");
    case "matrix": return t("Matrix");
    case "violin-studio": return t("Violin studio");
    default: return id;
  }
}
