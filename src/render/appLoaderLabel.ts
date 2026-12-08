/**
 * One label for the whole life of the loader cover.
 *
 * A cold launch shows the static HTML splash ("Opening Mazer…") and then the in-game cover over it. The cover used to
 * pick its own label ("Signing in…" when a stored session was found), so the two labels cross-faded on screen at the
 * hand-off: that was one of the two different loading screens. The rule here: while the cover is up its label never
 * changes, and a cover that starts over the splash starts with the splash's own text. A later wait (a fresh cover)
 * picks fresh copy.
 */

export interface LoaderLabelLatch {
  label: string | null;
}

export const createLoaderLabelLatch = (): LoaderLabelLatch => ({ label: null });

export interface LoaderLabelInput {
  /** The cover is waiting on something or still has any opacity (fading in, holding or fading out). */
  readonly coverInUse: boolean;
  /** What the HTML splash is showing right now, or null when it is gone (read from the DOM so the cover copies it). */
  readonly splashLabel: string | null;
  /** What the loader would say for a brand-new wait with no splash. */
  readonly freshLabel: string;
}

/** The label to show this frame. Latches on the first frame the cover is in use; releases once it is fully gone. */
export const resolveLatchedLoaderLabel = (latch: LoaderLabelLatch, input: LoaderLabelInput): string => {
  if (!input.coverInUse) {
    latch.label = null;
    return input.freshLabel;
  }
  if (latch.label === null) {
    const splash = input.splashLabel?.trim();
    latch.label = splash ? splash : input.freshLabel;
  }
  return latch.label;
};
