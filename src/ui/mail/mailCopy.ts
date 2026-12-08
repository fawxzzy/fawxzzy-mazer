/**
 * Mail copy (MAZER-MSG-003). Every player-facing word of the Mail sheet lives here so Zac can edit one file.
 * Plain words, no markup, never a red-error voice (a problem is a calm in-flow notice). "Clear", never "Delete": we hide
 * an update on this device only.
 */
export const MAIL_COPY = Object.freeze({
  kicker: 'Mail',
  rowLabel: 'Mail',
  close: 'Close',
  back: 'Back',
  inboxTitle: 'Your mail',
  listUpdates: 'Updates',
  listHelp: 'Help',
  listsLabel: 'Mail lists',
  emptyUpdates: 'Nothing here yet. News about each new version will show up here.',
  emptyHelp: 'Nothing here yet. Replies to your Help messages will show up here.',
  updateKicker: 'New in this build',
  updateTitle: "What's new",
  updateChip: 'Update',
  helpChip: 'Help',
  newTag: 'New',
  clear: 'Clear',
  clearAll: 'Clear all',
  keep: 'Keep them',
  confirmUpdates: 'Clear every update from this device? They will not come back here.',
  confirmHelp: 'Clear every Help message from your mail? Anything still open stays open with us.',
  clearedOne: 'Cleared from this device.',
  clearedAll: 'Cleared from this device.',
  loadFailed: 'Mail could not load just now. Close it and open it again in a moment.'
});
