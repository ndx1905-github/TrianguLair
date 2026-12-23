import { MAX_PIN_BANDS } from '../config';
import { GREYED_COLOR, UNTAGGED_COLOR } from '../theme/tags';
import { computeBands } from './bands';
import { dotLayout, type DotLayout, type PinDots } from './dots';

/**
 * Teardrop pin as an SVG string. The same markup is used on web (inline SVG in
 * a MapLibre GL marker element) and on native (react-native-svg `SvgXml`
 * inside a MapLibre RN `Marker`), so both platforms render identical pins.
 *
 * ViewBox 40x52: round head centered at (20,19) r=16, tip at (20,49).
 */
export const PIN_VIEWBOX = { width: 40, height: 52 } as const;
/** Anchor: the tip, as a fraction of the viewBox (x, y). */
export const PIN_ANCHOR = { x: 0.5, y: 49 / 52 } as const;

const HEAD = { cx: 20, cy: 19, r: 16 };
const PIN_PATH =
  'M20 49C17 42 4 32 4 19A16 16 0 1 1 36 19C36 32 23 42 20 49Z';
/** Icon outline color (spec "Interface": dark gray #1F2937). */
export const ICON_HALO = '#1F2937';
const CLIP_ID ='tl-pin-clip'; // Same shape for every pin: duplicate ids are harmless on web.


/**
 * My status on the pin (spec "Simple and detailed form"): "Not tested yet" (a "?") or "Favourite"
 * (a heart), in one bubble at the top right of the head, about 40 % of its width. "?" (and the
 * closure "×"): white with a dark ring and a dark mark in the light theme, inverted in the dark
 * one. The heart: always a red heart in a white bubble with a thin dark ring, the same in both
 * themes (FAVORITE_BUBBLE); "⚠": always a yellow bubble (WARNING_BUBBLE). They read on every tag
 * colour and on both maps. The two states exclude each other; if both are set (old data), the heart.
 * With a closure bubble (top right), the status bubble moves to the top left.
 *
 * Closure, in the same bubble style at the top right: "×" for a place temporarily closed; a
 * lighter "×" (dashed ring, softer mark) for a place maybe closed, not confirmed. A place closed
 * for good is not on the map at all (filters.ts: "hidden" unless "Show closed places").
 */
export type StatusBadge = 'favorite' | 'notTested';
export const STATUS_BADGE = { r: 6.5, right: { cx: 33, cy: 6.8 }, left: { cx: 7, cy: 6.8 } } as const;

export function statusBadgeOf(spec: Pick<PinSpec, 'favorite' | 'notTested'>): StatusBadge | null {
  return spec.favorite ? 'favorite' : spec.notTested ? 'notTested' : null;
}

export function statusBadgeColors(dark: boolean): { fill: string; ring: string; mark: string } {
  return dark ? { fill: ICON_HALO, ring: '#FFFFFF', mark: '#FFFFFF' } : { fill: '#FFFFFF', ring: ICON_HALO, mark: ICON_HALO };
}

/** The favourite bubble: a red heart on white, thin dark ring, the same in the light and dark themes. */
export const FAVORITE_BUBBLE = { fill: '#FFFFFF', ring: ICON_HALO, mark: '#E24B4A', ringWidth: 1 } as const;
/**
 * The "⚠ Read before going" bubble: yellow with a white ring, a dark filled triangle and the "!"
 * cut out in the yellow, the same in the light and dark themes.
 */
export const WARNING_BUBBLE = { fill: '#FAC775', ring: '#FFFFFF', mark: ICON_HALO } as const;

/** The bubble's marks, in a 15 x 15 box centred on (7.5, 7.5). */
function statusMarks(badge: StatusBadge, dark: boolean): string {
  const c = badge === 'favorite' ? FAVORITE_BUBBLE : statusBadgeColors(dark);
  const ringWidth = badge === 'favorite' ? FAVORITE_BUBBLE.ringWidth : 1.5;
  const mark =
    badge === 'favorite'
      ? `<path d="M7.5 11.1C5.3 9.6 4.1 8.4 4.1 6.9A1.85 1.85 0 0 1 7.5 5.75A1.85 1.85 0 0 1 10.9 6.9C10.9 8.4 9.7 9.6 7.5 11.1Z" fill="${c.mark}"/>`
      : `<path d="M5.4 5.6A2.15 2.15 0 1 1 8.5 7.5C7.8 7.9 7.5 8.3 7.5 9" fill="none" stroke="${c.mark}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>` +
        `<circle cx="7.5" cy="11" r="1" fill="${c.mark}"/>`;
  return `<g class="tl-status tl-${badge === 'favorite' ? 'favorite' : 'not-tested'}"><circle cx="7.5" cy="7.5" r="${STATUS_BADGE.r}" fill="${c.fill}" stroke="${c.ring}" stroke-width="${ringWidth}"/>${mark}</g>`;
}

export type ClosureBadge = 'temporary' | 'maybe';

/** The closure bubble of a pin: temporarily closed wins over "maybe closed". */
export function closureBadgeOf(spec: Pick<PinSpec, 'tempClosed' | 'maybeClosed'>): ClosureBadge | null {
  return spec.tempClosed ? 'temporary' : spec.maybeClosed ? 'maybe' : null;
}

/**
 * The bubbles on a pin's head, at most two: the first at the top right, the second at the top
 * left. Priority: temporarily closed "×" and "⚠ Read before going" first, then the lighter "×"
 * (maybe closed), then my status (heart or "?").
 */
export type PinBubble = 'temporary' | 'warning' | 'maybe' | StatusBadge;
export const MAX_PIN_BUBBLES = 2;

export function pinBubbles(spec: Pick<PinSpec, 'tempClosed' | 'maybeClosed' | 'warning' | 'favorite' | 'notTested'>): PinBubble[] {
  const out: PinBubble[] = [];
  const closure = closureBadgeOf(spec);
  if (closure === 'temporary') out.push('temporary');
  if (spec.warning) out.push('warning');
  if (closure === 'maybe') out.push('maybe');
  const status = statusBadgeOf(spec);
  if (status) out.push(status);
  return out.slice(0, MAX_PIN_BUBBLES);
}

/** The "⚠" bubble is slightly larger (its triangle must read at real pin size). */
export const WARNING_BUBBLE_R = 7.1;

/** The "×" bubble, in the status bubbles' 15 x 15 box: solid (temporary) or lighter (maybe). */
function closureMarks(badge: ClosureBadge, dark: boolean): string {
  const c = statusBadgeColors(dark);
  const light = badge === 'maybe';
  const ring = light ? `stroke-dasharray="2.2 1.6" stroke-opacity="0.8"` : '';
  const mark = light ? `stroke-opacity="0.65"` : '';
  return (
    `<g class="tl-closure tl-closure-${badge}"><circle cx="7.5" cy="7.5" r="${STATUS_BADGE.r}" fill="${c.fill}" stroke="${c.ring}" stroke-width="1.5" ${ring}/>` +
    `<path d="M5.3 5.3L9.7 9.7M9.7 5.3L5.3 9.7" stroke="${c.mark}" stroke-width="1.8" stroke-linecap="round" ${mark}/></g>`
  );
}

/** "⚠": a dark filled triangle (rounded joins) with the "!" cut out in the yellow, on yellow (both themes). */
function warningMarks(): string {
  const c = WARNING_BUBBLE;
  return (
    `<g class="tl-warning"><circle cx="7.5" cy="7.5" r="${WARNING_BUBBLE_R}" fill="${c.fill}" stroke="${c.ring}" stroke-width="1.5"/>` +
    `<path d="M7.5 3.3L11.5 10.6H3.5Z" fill="${c.mark}" stroke="${c.mark}" stroke-width="1.3" stroke-linejoin="round"/>` +
    `<path d="M7.5 5.7V8.1" stroke="${c.fill}" stroke-width="1.4" stroke-linecap="round"/>` +
    `<circle cx="7.5" cy="9.6" r="0.75" fill="${c.fill}"/></g>`
  );
}

function bubbleMarks(b: PinBubble, dark: boolean): string {
  if (b === 'temporary' || b === 'maybe') return closureMarks(b, dark);
  if (b === 'warning') return warningMarks();
  return statusMarks(b, dark);
}

function bubblesOnPin(spec: PinSpec): string {
  return pinBubbles(spec)
    .map((b, i) => {
      const at = i === 0 ? STATUS_BADGE.right : STATUS_BADGE.left;
      // The larger "⚠" moves inward so it stays inside the pin's canvas.
      const grow = b === 'warning' ? WARNING_BUBBLE_R - STATUS_BADGE.r : 0;
      const cx = at.cx + (i === 0 ? -grow : grow);
      const cy = at.cy + grow;
      return `<g transform="translate(${cx - 7.5} ${cy - 7.5})">${bubbleMarks(b, !!spec.dark)}</g>`;
    })
    .join('');
}

export interface PinSpec {
  /** Tag colors in order (first = primary). */
  colors: readonly string[];
  /** SVG path (24x24 viewBox) of the icon, drawn white with a dark halo. */
  iconPath: string;
  /** Place known only through friends: lighter / translucent pin. */
  faded: boolean;
  /** Outside the active filter: grey and translucent (drawn smaller by the map). */
  greyed?: boolean;
  /** Maybe closed (not confirmed): a lighter "×" bubble at the top right. */
  maybeClosed?: boolean;
  /** Temporarily closed: a "×" bubble at the top right, like the status bubbles. */
  tempClosed?: boolean;
  /** "Read before going": a "⚠" bubble (pinBubbles: with "×", before my status). */
  warning?: boolean;
  /** My place, not tested yet: a "?" bubble (statusBadgeOf). */
  notTested?: boolean;
  /** My favourite: a heart bubble, same place and look as "not tested yet". */
  favorite?: boolean;
  /** Dark theme (the status bubble's colours). */
  dark?: boolean;
  /** Awaiting moderation (a suggestion or contribution only its author sees): lighter, with a dashed outline. */
  pending?: boolean;
  /** Friends shown who saved it: small dots in their colours at the head's top right. */
  dots?: PinDots | null;
}

/**
 * The drawn pin in pixels: its canvas (larger than the pin when friends' dots stick out, on the
 * right and above) and where its tip is on it. A map anchors the canvas at its bottom centre, then
 * moves it by `offset` so that the tip sits on the coordinate.
 */
export interface PinLayout {
  width: number;
  height: number;
  offset: [number, number];
  dots: DotLayout | null;
  scale: number;
}

export function pinLayout(spec: Pick<PinSpec, 'dots' | 'maybeClosed' | 'tempClosed' | 'warning' | 'notTested' | 'favorite'>, scale = 1): PinLayout {
  // Friends' dots start below the bubble at the top right, when there is one.
  const topRight = pinBubbles(spec).length > 0;
  const dots = spec.dots && (spec.dots.colors.length > 0 || spec.dots.more > 0) ? dotLayout(spec.dots, { scale, maybeClosed: topRight }) : null;
  const w = PIN_VIEWBOX.width + (dots?.padRight ?? 0);
  const h = PIN_VIEWBOX.height + (dots?.padTop ?? 0);
  const tipX = 20;
  const tipY = 49 + (dots?.padTop ?? 0);
  return { width: w * scale, height: h * scale, offset: [(w / 2 - tipX) * scale, (h - tipY) * scale], dots, scale };
}

/** The dashed outline of a pin awaiting moderation (legible on light and dark base maps, over the white edge). */
export const PENDING_STROKE = '#1F2937';

/** Pin scale factors (viewBox 40x52 = scale 1). */
export const PIN_SCALE = { normal: 1, selected: 1.3, greyed: 0.72 } as const;
/** Opacity of pins outside the filter (spec: about 35%). */
export const GREYED_OPACITY = 0.4;

export function pinScale(pin: { greyed?: boolean }, selected: boolean): number {
  if (selected) return PIN_SCALE.selected;
  return pin.greyed ? PIN_SCALE.greyed : PIN_SCALE.normal;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function esc(s: string): string {
  return s.replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c]!);
}

function dotsSvg(d: DotLayout): string {
  const circles = d.circles
    .map(
      (c) =>
        `<circle cx="${c.cx}" cy="${c.cy}" r="${c.r}" fill="${esc(c.color)}" stroke="#FFFFFF" stroke-width="${d.stroke}"/>` +
        (c.ring ? `<circle cx="${c.cx}" cy="${c.cy}" r="${Math.round(c.r * 45) / 100}" fill="#FFFFFF"/>` : ''),
    )
    .join('');
  const m = d.more;
  const more = m
    ? `<rect x="${m.cx - m.w / 2}" y="${m.cy - m.h / 2}" width="${m.w}" height="${m.h}" rx="${m.h / 2}" fill="#FFFFFF" stroke="rgba(15,23,42,0.45)" stroke-width="${d.stroke / 2}"/>` +
      `<text x="${m.cx}" y="${Math.round((m.cy + m.fontSize * 0.36) * 100) / 100}" font-size="${m.fontSize}" font-weight="700" font-family="system-ui, sans-serif" text-anchor="middle" fill="#1F2937">${esc(m.text)}</text>`
    : '';
  return `<g class="tl-dots">${circles}${more}</g>`;
}

/**
 * The pin's SVG. `size` is the pin's own size in pixels (40 x 52 at scale 1); with friends' dots the
 * canvas grows (see pinLayout), and so do the returned width and height.
 */
export function pinSvg(spec: PinSpec, size = { width: 40, height: 52 }): string {
  const layout = pinLayout(spec, size.width / PIN_VIEWBOX.width);
  const padRight = layout.dots?.padRight ?? 0;
  const padTop = layout.dots?.padTop ?? 0;
  const bands = computeBands(spec.greyed ? [GREYED_COLOR] : spec.colors, {
    top: HEAD.cy - HEAD.r,
    bottom: HEAD.cy + HEAD.r,
    max: MAX_PIN_BANDS,
    fallback: UNTAGGED_COLOR,
  });
  // The main tag's band (first, at the bottom) also covers the tail; the highest band, anything above the head.
  const rects = bands
    .map((b, i) => {
      const y0 = i === bands.length - 1 ? 0 : b.y0;
      const y1 = i === 0 ? PIN_VIEWBOX.height : b.y1;
      return `<rect x="0" y="${y0}" width="${PIN_VIEWBOX.width}" height="${y1 - y0}" fill="${esc(b.color)}"/>`;
    })
    .join('');

  const bandOpacity = spec.faded || spec.pending ? 0.5 : 1;
  const pinOpacity = spec.greyed ? GREYED_OPACITY : spec.faded ? 0.85 : 1;
  // Strong dark halo (spec: #1F2937 outline) keeps the white icon legible on
  // every color, including yellow and amber.
  const halo = spec.faded ? 'rgba(31,41,55,0.6)' : ICON_HALO;
  const icon = esc(spec.iconPath);
  // Icon: 24 units scaled to 18px, centered on the head.
  const iconTransform = `translate(${HEAD.cx - 9} ${HEAD.cy - 9}) scale(0.75)`;

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${round2(size.width * (1 + padRight / PIN_VIEWBOX.width))}" height="${round2(size.height * (1 + padTop / PIN_VIEWBOX.height))}" ` +
    `viewBox="0 ${-padTop} ${PIN_VIEWBOX.width + padRight} ${PIN_VIEWBOX.height + padTop}">` +
    `<defs><clipPath id="${CLIP_ID}"><path d="${PIN_PATH}"/></clipPath></defs>` +
    `<g opacity="${pinOpacity}">` +
    `<ellipse cx="20" cy="50" rx="5" ry="1.6" fill="rgba(0,0,0,0.25)"/>` +
    `<g clip-path="url(#${CLIP_ID})">` +
    `<rect x="0" y="0" width="${PIN_VIEWBOX.width}" height="${PIN_VIEWBOX.height}" fill="#FFFFFF"/>` +
    `<g opacity="${bandOpacity}">${rects}</g>` +
    `</g>` +
    `<path d="${PIN_PATH}" fill="none" stroke="#FFFFFF" stroke-width="2" stroke-linejoin="round"/>` +
    (spec.pending
      ? `<path class="tl-pending" d="${PIN_PATH}" fill="none" stroke="${PENDING_STROKE}" stroke-width="1.8" stroke-dasharray="3.2 2.2" stroke-linejoin="round"/>`
      : `<path d="${PIN_PATH}" fill="none" stroke="rgba(15,23,42,0.25)" stroke-width="0.6"/>`) +
    `<g transform="${iconTransform}">` +
    `<path d="${icon}" fill="none" stroke="${halo}" stroke-width="4" stroke-linejoin="round"/>` +
    `<path d="${icon}" fill="#FFFFFF"/>` +
    `</g>` +
    bubblesOnPin(spec) +
    (layout.dots ? dotsSvg(layout.dots) : '') +
    `</g></svg>`
  );
}
