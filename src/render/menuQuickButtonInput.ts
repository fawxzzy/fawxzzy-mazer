import {
  LEGACY_MENU_DIVIDER_BEFORE_ROW_ID,
  LEGACY_MENU_QUICK_IDS,
  LEGACY_MENU_ROW_LABELS,
  LEGACY_MENU_ROW_SEMANTIC_ACTIONS,
  LEGACY_MENU_SOUND_OFF_LABEL,
  LEGACY_MENU_SOUND_ON_LABEL,
  type LegacyMenuRowId
} from '../legacy-runtime/legacyMenuRows';
import type { MenuDropdownQuickInput } from './menuDropdownButtons';

/**
 * The header quick buttons (Guide, then Sound, left to right) and the hairline row for a dropdown. One place builds the
 * words QA sees, so the main menu and the in-game menu cannot differ.
 */
export const buildMenuQuickInput = <TId extends LegacyMenuRowId>(
  state: { readonly soundEnabled: boolean }
): MenuDropdownQuickInput<TId> => ({
  dividerBeforeId: LEGACY_MENU_DIVIDER_BEFORE_ROW_ID as TId,
  items: LEGACY_MENU_QUICK_IDS.map((id) => ({
    id: id as TId,
    label: id === 'sound'
      ? `${LEGACY_MENU_ROW_LABELS.sound}: ${state.soundEnabled ? LEGACY_MENU_SOUND_ON_LABEL : LEGACY_MENU_SOUND_OFF_LABEL}`
      : LEGACY_MENU_ROW_LABELS[id],
    on: id === 'sound' ? state.soundEnabled : null,
    semanticAction: LEGACY_MENU_ROW_SEMANTIC_ACTIONS[id]
  }))
});
