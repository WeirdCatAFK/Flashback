import { haloRadius } from '../graphMetrics.js';
import { learnedOf, massOf, nodeId } from './graphData.js';

export const NODE_R = 7;
const LEARNED_FLOOR = 0.03;
const HALO_NODE_BUDGET = 3000;
const ENTRANCE_MS = 700;

export const lerp = (a, b, t) => a + (b - a) * t;

export function luminance(color) {
  let r, g, b;
  const hex = color?.trim().replace('#', '');
  if (hex?.length === 6) {
    r = parseInt(hex.slice(0, 2), 16); g = parseInt(hex.slice(2, 4), 16); b = parseInt(hex.slice(4, 6), 16);
  } else if (hex?.length === 3) {
    r = parseInt(hex[0] + hex[0], 16); g = parseInt(hex[1] + hex[1], 16); b = parseInt(hex[2] + hex[2], 16);
  } else {
    const m = color?.match(/rgba?\((\d+)[,\s]+(\d+)[,\s]+(\d+)/);
    if (!m) return 0;
    r = +m[1]; g = +m[2]; b = +m[3];
  }
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

export function withAlpha(color, alpha) {
  const c = color.replace(/\s/g, '');
  if (c.startsWith('#')) {
    const hex = c.slice(1).length === 3 ? c.slice(1).split('').map((x) => x + x).join('') : c.slice(1);
    return `rgba(${parseInt(hex.slice(0, 2), 16)},${parseInt(hex.slice(2, 4), 16)},${parseInt(hex.slice(4, 6), 16)},${alpha})`;
  }
  const m = c.match(/rgba?\((\d+),(\d+),(\d+)/);
  if (m) return `rgba(${m[1]},${m[2]},${m[3]},${alpha})`;
  return c;
}

export const blendModeFor = (bg) => (luminance(bg) < 0.5 ? 'lighter' : 'multiply');

export const labelMinScaleFor = (nodeCount) => (nodeCount > 2000 ? 2.0 : nodeCount > 800 ? 1.3 : 0.8);

export const restAlphaFor = (linkCount) => Math.max(0.07, Math.min(0.30, 6 / Math.sqrt(Math.max(linkCount, 1))));

export const linkWidthFor = (linkCount) => (linkCount > 1200 ? 0.7 : 1.1);

/** A theme's resting-link style: neutral (the edge colour), ink (faint label colour), kind (the relation's colour) or blend (source to target). */
export const LINK_STYLES = ['neutral', 'ink', 'kind', 'blend'];
/** A blended link is drawn as this many flat steps, so all links share a few colours and batch into a few strokes. */
export const BLEND_STEPS = 4;

export function linkColorsFor(colors, restAlpha) {
  const style = colors.linkStyle;
  const alpha = style === 'ink' ? restAlpha * 0.55 : restAlpha;
  const out = {};
  for (const [relation, base] of Object.entries(colors.links)) {
    const rest = style === 'kind' || style === 'blend' ? base : style === 'ink' ? colors.label : colors.edge;
    out[relation] = {
      normal: withAlpha(rest, alpha),
      focused: withAlpha(base, 0.75),
      dim: withAlpha(rest, alpha * 0.3),
      alpha,
    };
  }
  return out;
}

const hexRgb = (color) => {
  const hex = color.trim().replace('#', '');
  const full = hex.length === 3 ? hex.split('').map((x) => x + x).join('') : hex;
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16));
};
const stepColors = new Map();

function blendStep(from, to, i, alpha) {
  const key = `${from}|${to}|${i}|${alpha}`;
  let style = stepColors.get(key);
  if (!style) {
    const k = (i + 0.5) / BLEND_STEPS;
    const [a, b] = [hexRgb(from), hexRgb(to)];
    style = `rgba(${a.map((v, j) => Math.round(lerp(v, b[j], k))).join(',')},${alpha})`;
    if (stepColors.size > 4096) stepColors.clear();
    stepColors.set(key, style);
  }
  return style;
}

export function paintBlendLinks(ctx, globalScale, { links, colors, linkColors, focusedIds, width }) {
  const batches = new Map();
  const add = (style, dash, x0, y0, x1, y1) => {
    const key = dash ? `${style}|dash` : style;
    let batch = batches.get(key);
    if (!batch) batches.set(key, (batch = { style, dash, segs: [] }));
    batch.segs.push(x0, y0, x1, y1);
  };
  for (const link of links ?? []) {
    const { source: s, target: t } = link;
    if (!isFinite(s?.x) || !isFinite(s?.y) || !isFinite(t?.x) || !isFinite(t?.y)) continue;
    const c = linkColors[link.relation] ?? linkColors.connection;
    const dash = linkDash(link);
    if (focusedIds && (focusedIds.has(nodeId(s)) || focusedIds.has(nodeId(t)))) {
      add(c.focused, dash, s.x, s.y, t.x, t.y);
      continue;
    }
    const alpha = focusedIds ? c.alpha * 0.3 : c.alpha;
    const from = colors.nodes[s.type] ?? colors.nodes.Document;
    const to = colors.nodes[t.type] ?? colors.nodes.Document;
    for (let i = 0; i < BLEND_STEPS; i++) {
      const k0 = i / BLEND_STEPS, k1 = (i + 1) / BLEND_STEPS;
      add(blendStep(from, to, i, alpha), dash,
        lerp(s.x, t.x, k0), lerp(s.y, t.y, k0), lerp(s.x, t.x, k1), lerp(s.y, t.y, k1));
    }
  }
  ctx.save();
  ctx.lineWidth = width / globalScale;
  for (const { style, dash, segs } of batches.values()) {
    ctx.setLineDash(dash ?? []);
    ctx.strokeStyle = style;
    ctx.beginPath();
    for (let i = 0; i < segs.length; i += 4) {
      ctx.moveTo(segs[i], segs[i + 1]);
      ctx.lineTo(segs[i + 2], segs[i + 3]);
    }
    ctx.stroke();
  }
  ctx.restore();
}

export function linkColor(link, linkColors, focusedIds) {
  const c = linkColors[link.relation] ?? linkColors.connection;
  if (!focusedIds) return c.normal;
  const focused = focusedIds.has(nodeId(link.source)) || focusedIds.has(nodeId(link.target));
  return focused ? c.focused : c.dim;
}

export const linkDash = (link) => (link.relation === 'disconnection' ? [2, 3] : null);

export const newAnimState = () => ({ alpha: {}, scale: {}, enter: {}, labels: [] });

export function paintNode(node, ctx, globalScale, state) {
  if (!isFinite(node.x) || !isFinite(node.y)) return;
  const { colors, focusedIds, selectedId, hoveredId, labelMinScale, anim } = state;
  const isSelected = selectedId === node.id;
  const isHovered = hoveredId === node.id;

  const targetAlpha = !focusedIds || focusedIds.has(node.id) ? 1 : 0.18;
  const prevAlpha = anim.alpha[node.id] ?? 1;
  const alpha = Math.abs(targetAlpha - prevAlpha) < 0.005 ? targetAlpha : lerp(prevAlpha, targetAlpha, 0.1);
  anim.alpha[node.id] = alpha;

  const targetScale = isHovered && !isSelected ? 1.35 : 1.0;
  const prevScale = anim.scale[node.id] ?? 1.0;
  const scale = Math.abs(targetScale - prevScale) < 0.003 ? targetScale : lerp(prevScale, targetScale, 0.12);
  anim.scale[node.id] = scale;

  const now = Date.now();
  if (!anim.enter[node.id]) anim.enter[node.id] = now;
  const entrance = Math.min(1, (now - anim.enter[node.id]) / ENTRANCE_MS);
  const effectiveAlpha = alpha * entrance;
  const color = colors.nodes[node.type] ?? colors.nodes.Document;

  if (isSelected) {
    const glowR = (NODE_R + 20) * scale;
    const grad = ctx.createRadialGradient(node.x, node.y, NODE_R * 0.4 * scale, node.x, node.y, glowR);
    grad.addColorStop(0, withAlpha(color, 0.5 * entrance));
    grad.addColorStop(1, withAlpha(color, 0));
    ctx.beginPath();
    ctx.arc(node.x, node.y, glowR, 0, 2 * Math.PI);
    ctx.fillStyle = grad;
    ctx.globalAlpha = 1;
    ctx.fill();
  }

  if (isHovered && !isSelected) {
    const haloR = (NODE_R + 12) * scale;
    const grad = ctx.createRadialGradient(node.x, node.y, NODE_R * scale, node.x, node.y, haloR);
    grad.addColorStop(0, withAlpha(color, 0.3));
    grad.addColorStop(1, withAlpha(color, 0));
    ctx.beginPath();
    ctx.arc(node.x, node.y, haloR, 0, 2 * Math.PI);
    ctx.fillStyle = grad;
    ctx.globalAlpha = entrance;
    ctx.fill();
  }

  const r = (isSelected ? NODE_R + 1.5 : NODE_R) * scale;
  ctx.globalAlpha = effectiveAlpha;
  ctx.beginPath();
  ctx.arc(node.x, node.y, r, 0, 2 * Math.PI);
  ctx.fillStyle = color;
  ctx.fill();
  if (colors.ring) {
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = colors.ring;
    ctx.stroke();
  }

  const showLabel = isSelected || isHovered || (node.type !== 'Flashcard' && globalScale >= labelMinScale);
  if (showLabel) anim.labels.push({ name: node.name, x: node.x, y: node.y + r + 2, alpha: effectiveAlpha });
  ctx.globalAlpha = 1;
}

/** Draws the labels paintNode queued, after every node, so no node covers a label. Empties the queue for the next frame. */
export function paintLabels(ctx, globalScale, { colors, anim }) {
  const fontSize = Math.min(14, Math.max(10, 12 / globalScale));
  ctx.save();
  ctx.font = `${fontSize}px 'Didact Gothic', 'Noto Sans', system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.lineJoin = 'round';
  ctx.lineWidth = fontSize / 4;
  for (const { name, x, y, alpha } of anim.labels) {
    ctx.globalAlpha = alpha;
    if (colors.outline) {
      ctx.strokeStyle = colors.outline;
      ctx.strokeText(name, x, y);
    }
    ctx.fillStyle = colors.label;
    ctx.fillText(name, x, y);
  }
  ctx.restore();
  anim.labels.length = 0;
}

export function paintHalos(ctx, { nodes, colors, blendMode, bloom, anim }) {
  if (!nodes || nodes.length > HALO_NODE_BUDGET) return;
  ctx.save();
  ctx.globalCompositeOperation = blendMode;

  for (const node of nodes) {
    const L = learnedOf(node);
    if (L <= LEARNED_FLOOR || !isFinite(node.x) || !isFinite(node.y)) continue;
    const dim = anim.alpha[node.id] ?? 1;
    ctx.beginPath();
    ctx.arc(node.x, node.y, haloRadius(massOf(node)), 0, 2 * Math.PI);
    ctx.fillStyle = withAlpha(colors.nodes[node.type] ?? colors.nodes.Document, (0.08 + 0.20 * L) * dim);
    ctx.fill();
  }

  if (bloom) {
    for (const node of nodes) {
      const L = learnedOf(node);
      if (L <= 0.6 || !isFinite(node.x) || !isFinite(node.y)) continue;
      const dim = anim.alpha[node.id] ?? 1;
      const color = colors.nodes[node.type] ?? colors.nodes.Document;
      const r = haloRadius(massOf(node)) * 1.8;
      const grad = ctx.createRadialGradient(node.x, node.y, NODE_R, node.x, node.y, r);
      grad.addColorStop(0, withAlpha(color, 0.07 * ((L - 0.6) / 0.4) * dim));
      grad.addColorStop(1, withAlpha(color, 0));
      ctx.beginPath();
      ctx.arc(node.x, node.y, r, 0, 2 * Math.PI);
      ctx.fillStyle = grad;
      ctx.fill();
    }
  }
  ctx.restore();
}
