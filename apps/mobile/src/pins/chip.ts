/**
 * Markers that are not pins, shared by the web and native maps (pure): a round marker with a
 * number (the review's candidates) and a small white label (the distance on the review's line);
 * and the caption over a pin ("Mine"). Sizes in points.
 */
import type { MapPin } from '../components/map/types';

export const CHIP_TEXT_COLOR = '#FFFFFF';
export const LABEL_TEXT_COLOR = '#1F2937';
/** The outline of a round marker (dark, so it shows on light and dark base maps). */
export const CHIP_OUTLINE = 'rgba(15,23,42,0.55)';

export interface ChipBox {
  width: number;
  height: number;
  fontSize: number;
  /** Ring of the selected round marker (its own colour around a white gap), in points. */
  ring: number;
}

/** Size of a chip: a round marker grows when selected; a label fits its text. */
export function chipBox(chip: NonNullable<MapPin['chip']>, selected: boolean): ChipBox {
  if (chip.label) {
    const fontSize = 11;
    return { width: Math.round(12 + chip.text.length * fontSize * 0.6), height: 18, fontSize, ring: 0 };
  }
  const d = selected ? 32 : 26;
  const fontSize = chip.text.length > 1 ? (selected ? 13 : 11) : selected ? 16 : 13;
  return { width: d, height: d, fontSize, ring: selected ? 3 : 0 };
}

/** Height of a pin's caption, drawn over its head. */
export const CAPTION_HEIGHT = 18;
export const CAPTION_FONT = 11;

/** Width of a caption (estimated from its length: it is centred over the pin). */
export function captionWidth(text: string): number {
  return Math.round(14 + text.length * CAPTION_FONT * 0.62);
}
