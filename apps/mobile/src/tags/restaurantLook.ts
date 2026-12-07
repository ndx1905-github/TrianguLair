/**
 * How my restaurant tag looks when the cuisine sub-tags (cuisine.ts) have to create it: the
 * starter tag's name in my language, its color and icon (theme/tags.ts).
 */
import { TAGS } from '../theme/tags';
import { NEW_PARENT_ID, type NewParentLook, type TagLike } from './cuisine';

export function restaurantLook(t: (key: string) => string): NewParentLook & { name: string } {
  return { name: t('demoTag.restaurant'), color: TAGS.restaurant.color, icon: TAGS.restaurant.icon };
}

/** The restaurant tag's name as shown (the one to create: in my language). */
export function parentName(parent: TagLike, t: (key: string) => string): string {
  return parent.id === NEW_PARENT_ID ? restaurantLook(t).name : parent.name;
}
