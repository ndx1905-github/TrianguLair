/**
 * The curated icon set of the tag editor, grouped like the spec's library
 * (eat, drink, go out, culture, nature, wellness, shopping, services, travel). Paths are
 * in theme/icons.ts and theme/iconsExtra.ts (Material Design Icons, Apache-2.0).
 */
import type { IconName } from '../theme/icons';

export const ICON_GROUPS: { id: string; icons: IconName[] }[] = [
  { id: 'eat', icons: ['restaurant', 'pizza', 'noodles', 'rice', 'pasta', 'burger', 'taco', 'steak', 'fish', 'egg', 'chili', 'carrot', 'cheese'] },
  { id: 'sweet', icons: ['bakery', 'croissant', 'cupcake', 'cake', 'iceCream'] },
  { id: 'drink', icons: ['cafe', 'tea', 'mug', 'bar', 'beer', 'wine', 'bottleWine'] },
  { id: 'out', icons: ['music', 'microphone', 'dance', 'theatre', 'cinema', 'ticket', 'ferrisWheel'] },
  { id: 'culture', icons: ['museum', 'palette', 'book', 'monument', 'castle', 'church', 'mosque', 'synagogue', 'templeBuddhist', 'lighthouse'] },
  { id: 'nature', icons: ['park', 'pine', 'flower', 'leaf', 'mountain', 'view', 'beach', 'island', 'hiking', 'tent', 'swim', 'kayak', 'bike', 'ski', 'activity', 'sport', 'dumbbell'] },
  { id: 'wellness', icons: ['lotus', 'scissors', 'lipstick', 'pharmacy', 'hospital'] },
  { id: 'shopping', icons: ['shop', 'storefront', 'cart', 'tshirt', 'gift', 'sofa'] },
  { id: 'services', icons: ['laundry', 'wrench', 'cash', 'gasStation', 'paw', 'kids', 'school', 'briefcase'] },
  { id: 'travel', icons: ['hotel', 'home', 'city', 'train', 'bus', 'car', 'parking', 'airplane', 'boat', 'friends', 'camera', 'star', 'heart', 'fallback'] },
];

export const ALL_TAG_ICONS: IconName[] = ICON_GROUPS.flatMap((g) => g.icons);
