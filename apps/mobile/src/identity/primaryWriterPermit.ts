import { withBrowserWriterPermit, type BrowserWriterPermit } from '../data/browserWriteFence';
import type { BrowserWriterGeneration } from '../data/browserWriterDrain';

/** Preserve the public optional-phrase position while supplying the internal write permit. */
export function withPrimaryWriterPermit(
  setPrimary: (on: boolean, typedPhrase?: string, permit?: BrowserWriterPermit) => Promise<void>,
  generation: BrowserWriterGeneration | null,
): (on: boolean, typedPhrase?: string) => Promise<void> {
  return (on, typedPhrase) =>
    withBrowserWriterPermit((permit) => setPrimary(on, typedPhrase, permit), generation);
}
