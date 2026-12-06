/**
 * The base map's names in the app's language, else in the Latin alphabet (Settings › Map, "Show
 * names in the Latin alphabet", on by default), on every style: ours (triangulairStyle.ts), the
 * OpenFreeMap presets loaded by address, a custom style, and our own overlays (mapOverlays.ts).
 *
 * OpenFreeMap's tiles (OpenMapTiles schema, built by Planetiler) carry, besides `name`: `name:<xx>`
 * for many languages, `name_en`/`name:en`, `name_int` and `name:latin` (the name in the Latin
 * alphabet, transliterated when OSM has none) and `name:nonlatin`. The label of a name is then
 * `["coalesce", name:<lang>, name:latin, name_int, name:en, name]`: "Μιρμιτζέλι" is shown
 * "Mirmitzeli", Ελλάδα "Grèce" in French. With the setting off, a style keeps its own labels (ours
 * and our overlays show the local name, `name`).
 *
 * Every label of a style that shows a name (`["get", "name…"]`, or a legacy `"{name:latin}\n
 * {name:nonlatin}"` template) has its names replaced by that label: a label that showed two
 * forms (Latin, then the local script) shows one; what else it shows (an elevation, a ref) stays.
 * Labels without a name (house numbers, road shields) are left alone. Pure, unit-tested; applied
 * by Map.web.tsx after each style load (and when the setting or the language changes), and by
 * Map.native.tsx to the style JSON it hands MapLibre Native.
 */
export interface LabelOptions {
  /** The app's language (`en`, `fr`). */
  lang: string;
  /** Names in the Latin alphabet (default) or in their own script. */
  latin: boolean;
}

export const DEFAULT_LABELS: LabelOptions = { lang: 'en', latin: true };

type Expr = unknown[];

/** The label of a name for the options. */
export function nameLabel(o: LabelOptions = DEFAULT_LABELS): Expr {
  if (!o.latin) return ['coalesce', ['get', 'name'], ['get', 'name:latin']];
  const lang = (o.lang || 'en').slice(0, 2).toLowerCase();
  return ['coalesce', ['get', `name:${lang}`], ['get', 'name:latin'], ['get', 'name_int'], ['get', 'name:en'], ['get', 'name']];
}

/** `name`, `name:latin`, `name_en`, `name:fr`, `name_int`… */
export function isNameKey(key: unknown): boolean {
  return typeof key === 'string' && /^name(?:[:_][A-Za-z0-9_:-]+)?$/.test(key);
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
const blank = (v: unknown): boolean => typeof v === 'string' && v.trim() === '';

/** Does the text field show a name? */
export function showsName(field: unknown): boolean {
  if (typeof field === 'string') return /\{name(?:[:_][^}]*)?\}/.test(field);
  if (!Array.isArray(field)) return false;
  if (field[0] === 'literal') return false;
  if (field[0] === 'get' && field.length === 2 && isNameKey(field[1])) return true;
  return field.some((x) => showsName(x));
}

/** A legacy `{token}` template as an expression (names replaced by the label). */
function fromTemplate(template: string, label: Expr): unknown {
  const parts: unknown[] = [];
  let named = false;
  const re = /\{([^}]+)\}/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(template))) {
    const before = template.slice(last, m.index);
    last = re.lastIndex;
    const key = m[1]!;
    if (isNameKey(key)) {
      // A second name (`{name:latin}\n{name:nonlatin}`): dropped, with what separates it.
      if (named) continue;
      named = true;
      if (before) parts.push(before);
      parts.push(label);
    } else {
      if (before) parts.push(before);
      parts.push(['to-string', ['get', key]]);
    }
  }
  const rest = template.slice(last);
  if (rest) parts.push(rest);
  if (parts.length === 1 && parts[0] === label) return label;
  return ['concat', ...parts.map((p) => (p === label ? ['to-string', label] : p))];
}

function rewrite(e: unknown, label: Expr): unknown {
  if (!Array.isArray(e)) return e;
  const op = e[0];
  if (op === 'literal') return e;
  if (op === 'get' && e.length === 2 && isNameKey(e[1])) return label;
  const args = e.slice(1).map((x) => rewrite(x, label));
  const isLabel = (x: unknown) => same(x, label) || same(x, ['to-string', label]);
  if (op === 'coalesce') {
    // coalesce(label, label…) is the label.
    const kept = args.filter((x, i) => !isLabel(x) || args.findIndex(isLabel) === i);
    return kept.length === 1 && isLabel(kept[0]) ? kept[0] : ['coalesce', ...kept];
  }
  if (op === 'concat') {
    // Two names in one label: the first stays, the second and its separator go.
    const out: unknown[] = [];
    let named = false;
    for (const x of args) {
      if (isLabel(x)) {
        if (named) {
          if (out.length && blank(out[out.length - 1])) out.pop();
          continue;
        }
        named = true;
      }
      out.push(x);
    }
    return out.length === 1 && isLabel(out[0]) ? out[0] : ['concat', ...out];
  }
  if (op === 'format') {
    // Pairs of (text, options): as concat.
    const out: unknown[] = [];
    let named = false;
    for (let i = 0; i < args.length; i++) {
      const x = args[i];
      const opts = args[i + 1] && typeof args[i + 1] === 'object' && !Array.isArray(args[i + 1]) ? args[++i] : undefined;
      if (isLabel(x)) {
        if (named) {
          // Drop the preceding separator pair too.
          if (out.length >= 2 && blank(out[out.length - 2])) out.splice(out.length - 2, 2);
          continue;
        }
        named = true;
      }
      out.push(x, opts ?? {});
    }
    return ['format', ...out];
  }
  return [op, ...args];
}

/**
 * A text field with its names replaced by the label (as is when it shows no name, or when the
 * setting is off: a style's labels are then its own).
 */
export function localizeTextField(field: unknown, o: LabelOptions = DEFAULT_LABELS): unknown {
  if (!o.latin || !showsName(field)) return field;
  const label = nameLabel(o);
  if (typeof field === 'string') return fromTemplate(field, label);
  return rewrite(field, label);
}

type Layer = { id: string; type?: string; layout?: Record<string, unknown>; [k: string]: unknown };

/** A layer with its text field localized (the same layer when it shows no name). */
export function localizeLayer<L extends Layer>(layer: L, o: LabelOptions = DEFAULT_LABELS): L {
  const field = layer.layout?.['text-field'];
  if (layer.type !== 'symbol' || field === undefined || !showsName(field)) return layer;
  return { ...layer, layout: { ...layer.layout, 'text-field': localizeTextField(field, o) } };
}

interface StyleLike {
  name?: unknown;
  layers?: unknown;
  sources?: unknown;
  sprite?: unknown;
  glyphs?: unknown;
  [k: string]: unknown;
}

/** A style with every name label localized (a copy; the input is not changed). */
export function localizeStyle<S extends StyleLike>(style: S, o: LabelOptions = DEFAULT_LABELS): S {
  if (!Array.isArray(style.layers)) return style;
  return { ...style, layers: (style.layers as Layer[]).map((l) => (l && typeof l === 'object' ? localizeLayer(l, o) : l)) };
}

/**
 * A style loaded from an address, made self-contained: its relative addresses (sources, sprite,
 * glyphs) made absolute against the style's own address, so that it can be handed over as JSON.
 */
export function absolutizeStyle<S extends StyleLike>(style: S, base: string): S {
  const abs = (u: unknown): unknown => {
    if (typeof u !== 'string' || !u || /^[a-z][a-z0-9+.-]*:/i.test(u)) return u;
    try {
      const b = new URL(base);
      if (u.startsWith('//')) return `${b.protocol}${u}`;
      if (u.startsWith('/')) return `${b.origin}${u}`;
      // Not through URL(): `{fontstack}` and `{z}` must stay as they are.
      return `${b.origin}${b.pathname.replace(/[^/]*$/, '')}${u}`;
    } catch {
      return u;
    }
  };
  const sources: Record<string, unknown> = {};
  for (const [k, v] of Object.entries((style.sources as Record<string, unknown>) ?? {})) {
    if (!v || typeof v !== 'object') {
      sources[k] = v;
      continue;
    }
    const s = { ...(v as Record<string, unknown>) };
    if (s.url !== undefined) s.url = abs(s.url);
    if (Array.isArray(s.tiles)) s.tiles = s.tiles.map(abs);
    if (typeof s.data === 'string') s.data = abs(s.data);
    sources[k] = s;
  }
  const sprite = Array.isArray(style.sprite)
    ? style.sprite.map((x) => (x && typeof x === 'object' ? { ...(x as object), url: abs((x as { url?: unknown }).url) } : x))
    : abs(style.sprite);
  return {
    ...style,
    sources,
    ...(style.sprite !== undefined ? { sprite } : {}),
    ...(style.glyphs !== undefined ? { glyphs: abs(style.glyphs) } : {}),
  };
}

