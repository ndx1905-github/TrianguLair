import { getSetting, setSetting } from '../data/deviceSettings';

export type SharingDefault = 'friends' | 'private';
export const SHARING_PREFERENCE_KEY = 'sharing-default';
export const SHARING_ENABLED_NOTICE_KEY = 'sharing-enabled-notice';

/** Missing/invalid values retain the established friends-by-default behavior. */
export function sharingDefault(): SharingDefault {
  return getSetting(SHARING_PREFERENCE_KEY) === 'private' ? 'private' : 'friends';
}

export function setSharingDefault(value: SharingDefault): void {
  setSetting(SHARING_PREFERENCE_KEY, value);
}
