/**
 * LAB ONLY (never merged): which Wrap icon the Guide shows, picked by `?guideWrapIcon=B|C|D` for the options page.
 * A (or no flag) is the live icon: the perimeter edge diamond. The real change keeps only the pick.
 */
export type GuideWrapIconVariant = 'A' | 'B' | 'C' | 'D';

export const resolveGuideWrapIconVariant = (search?: string): GuideWrapIconVariant => {
  let text = search;
  if (text === undefined) {
    try {
      text = (globalThis as { location?: { search?: string } }).location?.search ?? '';
    } catch {
      text = '';
    }
  }
  const value = new URLSearchParams(text).get('guideWrapIcon')?.toUpperCase();
  return value === 'B' || value === 'C' || value === 'D' ? value : 'A';
};
