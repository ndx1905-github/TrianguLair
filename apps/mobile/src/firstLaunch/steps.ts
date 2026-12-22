/**
 * The first launch (spec "Standard flow"), after the welcome screen: the first name, then where to
 * keep the places (Nextcloud first; "later" keeps them on this device). The former lock, location
 * and import steps are gone: the app lock stays in Settings (off by default), the location is
 * asked on the first map view (one system prompt), import is offered from the empty list.
 *
 * Inside the Nextcloud app the storage is automatic: one welcome screen (first name from the
 * Nextcloud account), then the map.
 */
export const FLOW_STEPS = ['profile', 'storage'] as const;
export type FlowStep = (typeof FLOW_STEPS)[number];

/** Where the first launch stands once the identity exists. */
export type OnboardingStep = 'storage' | 'done';

/** [n, total] for "Step n of total". */
export function stepOf(step: FlowStep): [number, number] {
  return [FLOW_STEPS.indexOf(step) + 1, FLOW_STEPS.length];
}

/**
 * The saved step. A first launch left half-way on a removed step (lock, location, import: before
 * 0.9.0-beta.44) counts as finished: those steps were optional and the identity already exists.
 */
export function onboardingFromSetting(v: string | null): OnboardingStep {
  return v === 'storage' ? 'storage' : 'done';
}
