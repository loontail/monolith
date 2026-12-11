// What the interface must measure, in CSS px, by the `data-measure` names in the page.
// One pixel of tolerance: text is not laid out on whole pixels.
//
// An entry is `{ w?, h?, radius?, pad?, inner?, text?, lines?, edges?, at?, x?, right?, of?, min? }`:
// the element's border box, its top left corner and its padding, or with `inner` those of the first
// element inside it that matches. `text` marks a width that its words make and `lines` a height that
// they make, which hold at the normal text size only; `edges` is how many 1 px lines stand in the
// width, where they are more than two. `at` is a selector for what has no `data-measure`. `x` and
// `right` are how far it stands from the left and the right edge of what matches `of` around it, and
// `min` the least width.

/** The primitives (apps/desktop/src/lib/components/ui), as the gallery shows them (`?gallery`). */
export const PRIMITIVE_SIZES = {
  'button-lg': { h: 40, radius: 8 },
  'button-md': { h: 32, radius: 8 },
  // Their words 10 from their edges in either look (under glass the padding takes the border's pixel).
  'button-sm': { h: 26, radius: 8, pad: '0px 10px' },
  'button-strip': { h: 30, radius: 8, pad: '0px 10px' },
  'button-chip': { h: 30, radius: 8 },
  // A pill that starts with a round mark, 4 px from its edge; its words end 10 from its other, as a
  // small button's.
  'button-pill': { h: 26, radius: 13, pad: '0px 10px 0px 4px' },
  'icon-xs': { w: 20, h: 20, radius: 6 },
  // Inside a field or a row: 24, 6 round.
  'icon-row': { w: 24, h: 24, radius: 6 },
  'icon-sm': { w: 26, h: 26, radius: 6 },
  'icon-md': { w: 30, h: 30, radius: 8 },
  'icon-lg': { w: 32, h: 32, radius: 8 },
  // In its tab's corner, 5 px into the gallery's tab of 6: the scale's least.
  'tab-close': { w: 20, h: 20, radius: 3 },
  'panel-button': { w: 30, h: 30, radius: 8 },
  // The frame's row, and an island set into the frame.
  'frame-row': { h: 44 },
  island: { radius: 14 },
  'spinner-9': { w: 9, h: 9, inner: 'span' },
  'spinner-12': { w: 12, h: 12, inner: 'span' },
  'spinner-16': { w: 16, h: 16, inner: 'span' },
  'spinner-22': { w: 22, h: 22, inner: 'span' },
  switch: { w: 34, h: 20 },
  'checkbox-md': { w: 17, h: 17, inner: '[data-box]', radius: 4 },
  'checkbox-sm': { w: 15, h: 15, inner: '[data-box]', radius: 3 },
  radio: { w: 16, h: 16, inner: '[data-box]' },
  // A groove of 8, its segments 6 round 2 px in.
  segmented: { h: 30, radius: 8 },
  chips: { h: 22 },
  'chip-toggle': { h: 22 },
  'chip-button': { h: 22 },
  'segmented-sm': { h: 22 },
  tag: { h: 22, radius: 4 },
  select: { h: 26, radius: 8 },
  'input-md': { h: 32, radius: 8 },
  'input-sm': { h: 30, radius: 8 },
  'input-xs': { h: 26, radius: 6 },
  'search-md': { h: 30, radius: 8 },
  'search-pop': { h: 30, radius: 6 },
  toggle: { w: 24, h: 22, radius: 4 },
  textarea: { h: 84, radius: 8 },
  'textarea-rows': { radius: 8 },
  // The composer (the Glass section's, in every place and state): its card 16 round, the rail of its
  // plates under it 28 high.
  composer: { min: 300 },
  'composer-field': { radius: 16 },
  'composer-rail': { h: 28 },
  'mark-working': { w: 12, h: 12, inner: 'span' },
  'mark-needsYou': { w: 8, h: 8, inner: 'span' },
  'mark-result': { w: 8, h: 8, inner: 'span' },
  'mark-done': { w: 8, h: 8, inner: 'span' },
  'mark-failed': { w: 8, h: 8, inner: 'span' },
  'mark-stopped': { w: 8, h: 8, inner: 'span' },
  'mark-available': { w: 8, h: 8, inner: 'span' },
  'mark-off': { w: 8, h: 8, inner: 'span' },
  'mark-none': { w: 8, h: 8, inner: 'span' },
  'mark-badge-working': { w: 9, h: 9 },
  'mark-badge-dot': { w: 7, h: 7 },
  'mark-lg': { w: 22, h: 22 },
  // Circles.
  'avatar-16': { w: 16, h: 16, radius: 8 },
  'avatar-18': { w: 18, h: 18, radius: 9 },
  'avatar-20': { w: 20, h: 20, radius: 10 },
  'avatar-22': { w: 22, h: 22, radius: 11 },
  'avatar-26': { w: 26, h: 26, radius: 13 },
  'avatar-28': { w: 28, h: 28, radius: 14 },
  'avatar-34': { w: 34, h: 34, radius: 17 },
  'avatar-44': { w: 44, h: 44, radius: 22 },
  // An icon in a round frame, between two things.
  'icon-badge': { w: 28, h: 28, radius: 14 },
  'color-dots': { w: 222, h: 26 },
  // An account's signs: a circle around each, as the account's mark is one.
  'glyph-tiles': { inner: '[role="radio"]', w: 34, h: 34, radius: 17 },
  // A project is a rounded square, by 28 % of its side; an account in its ring is 24 for 16.
  'project-16': { w: 16, h: 16, radius: 4 },
  'project-20': { w: 20, h: 20, radius: 6 },
  'project-24': { w: 24, h: 24, radius: 7 },
  'project-28': { w: 28, h: 28, radius: 8 },
  'project-32': { w: 32, h: 32, radius: 9 },
  'project-40': { w: 40, h: 40, radius: 11 },
  'project-badge-needsYou': { w: 32, h: 32, radius: 9 },
  'project-badge-failed': { w: 32, h: 32, radius: 9 },
  'project-badge-working': { w: 32, h: 32, radius: 9 },
  'project-badge-result': { w: 32, h: 32, radius: 9 },
  'avatar-ring-none': { w: 24, h: 24 },
  'avatar-ring-working': { w: 24, h: 24 },
  'avatar-ring-needsYou': { w: 24, h: 24 },
  'avatar-ring-failed': { w: 24, h: 24 },
  // A place, as a project: a rounded square, its corners 28 % of its side.
  'browser-mark-18': { w: 18, h: 18, radius: 5 },
  'browser-mark-20': { w: 20, h: 20, radius: 6 },
  'browser-mark-24': { w: 24, h: 24, radius: 7 },
  'ring-18': { w: 18, h: 18 },
  'ring-20': { w: 20, h: 20 },
  'ring-22': { w: 22, h: 22 },
  'ring-24': { w: 24, h: 24 },
  'ring-28': { w: 28, h: 28 },
  'ring-44': { w: 44, h: 44 },
  'host-16': { w: 16, h: 16 },
  'host-18': { w: 18, h: 18 },
  count: { w: 20, h: 18, radius: 9 },
  ref: { h: 20 },
  'ref-cut': { w: 124, h: 20, radius: 4 },
  status: { w: 14 },
  keys: { h: 20, inner: 'kbd', radius: 4 },
  // Beside the words of a row, a tooltip or a button.
  'keys-sm': { h: 18, inner: 'kbd', radius: 4 },
  bar: { w: 110, h: 5, radius: 3 },
  // On a selected ground, thinner, the width of its column.
  'bar-selected': { w: 216, h: 5, radius: 3 },
  divider: { h: 1 },
  // Between the groups of a bar: 12 px of space, no line.
  'divider-vertical': { w: 12 },
  // A row of a box that scrolls is as wide as one of a box that does not: the bar is drawn over it.
  // Each box is 240 px with its 1 px edges.
  'scroll-row': { w: 238 },
  'scroll-row-fits': { w: 238 },
};

/**
 * The same controls with the words the reference draws on them, and the widths measured there; a
 * pixel off where the icons' even sizes changed them (16 in a chip, 12 in a ref, 12 for a chevron),
 * and where a button's words stand 10 from its edges and 6 from its icon (a small one's 2 wider, a
 * gap a pixel narrower).
 */
export const DRAWN_SIZES = {
  'drawn-account-chip': { w: 204, h: 26, text: true },
  'drawn-chat-menu': { w: 30, h: 30 },
  'drawn-panel-button': { w: 30, h: 30 },
  'drawn-stop-all': { w: 64.6, h: 26, text: true },
  'drawn-project': { w: 86, h: 30, text: true },
  'drawn-new-account': { w: 160.6, h: 30, text: true },
  // The composer's row of plates (round two, 11 C; stage four, 24 C): the model with its level and
  // Ultracode, the mode, Bypass.
  'drawn-model': { w: 145.8, h: 28, radius: 8, text: true },
  'drawn-model-ultracode': { w: 225.5, h: 28, radius: 8, text: true },
  'drawn-mode': { w: 83.8, h: 28, radius: 8, text: true },
  'drawn-bypass': { w: 95.7, h: 28, radius: 8, text: true },
  // In the card's corner, 8 px into its 16.
  'drawn-stop': { w: 32, h: 32, radius: 8 },
  'drawn-send': { w: 32, h: 32, radius: 8 },
  // Its keys as two caps after its words.
  'drawn-allow': { w: 168.2, h: 32, text: true },
  'drawn-always': { w: 113.3, h: 32, text: true },
  'drawn-deny': { w: 56.3, h: 32, text: true },
  'drawn-branch': { w: 86.6, h: 26, text: true },
  'drawn-pull': { w: 42.1, h: 26, text: true },
  'drawn-push': { w: 49.1, h: 26, text: true },
  'drawn-profile': { w: 114.9, h: 26, text: true },
  'drawn-amend': { w: 15, h: 15, inner: '[data-box]' },
  'drawn-commit': { w: 335, h: 32 },
  'drawn-remember': { w: 15, h: 15, inner: '[data-box]' },
  'drawn-block': { w: 53.6, h: 30, text: true },
  'drawn-allow-strip': { w: 52.6, h: 30, text: true },
  'drawn-switch-off': { w: 34, h: 20 },
  'drawn-switch-on': { w: 34, h: 20 },
  'drawn-select': { w: 87.8, h: 26, text: true },
  'drawn-select-font': { w: 105, h: 26, text: true },
  'drawn-segmented': { w: 170.2, h: 30, text: true },
  'drawn-segmented-two': { w: 123.1, h: 30, text: true },
  // A picture tile is 10 px round its picture and name; a tile of words 12 over and under them.
  'drawn-themes': { h: 140, inner: '[role="radio"]', radius: 8, text: true },
  'drawn-tiles': { w: 193, h: 44, inner: '[role="radio"]', radius: 8, text: true },
  'drawn-name': { w: 200, h: 32 },
  // A host's logo and its name, as high as any tile of an icon.
  'drawn-hosts': { w: 233, h: 44, inner: '[role="radio"]', radius: 8, lines: true },
  'drawn-chips': { w: 147, h: 22, text: true, edges: 6 },
  // A ref's mark stands 5 px in; after the name where the branch is, a computer here and a cloud on
  // its remote. HEAD's branch is in bold, with a check before its name.
  'drawn-ref-head': { w: 76.9, h: 20, text: true },
  'drawn-ref-local': { w: 114.7, h: 20, text: true },
  'drawn-ref-remote': { w: 54.9, h: 20, text: true },
  'drawn-ref-tag': { w: 63.6, h: 20, radius: 10, text: true },
  'drawn-filter': { w: 207, h: 30 },
  'drawn-keys': { w: 37, h: 20, inner: 'kbd', text: true },
  'drawn-bar': { w: 120, h: 5 },
  'drawn-mark': { w: 12, h: 12, inner: 'span' },
  'drawn-avatar': { w: 44, h: 44 },
  'drawn-ring': { w: 44, h: 44 },
};

/** Cards, rows, bars, states and messages: 28 to 62 high, a setting's line between them counted. */
export const ROW_SIZES = {
  'a card': { at: '[data-measure="card"] [data-card]', w: 335, radius: 8 },
  'a panel card’s label': { at: '[data-measure="card"] > :first-child', h: 26 },
  'a page card’s label': { at: '[data-measure="card-page"] > :first-child', h: 30 },
  'a settings card’s label': { at: '[data-measure="card-settings"] > :first-child', h: 20, lines: true },
  'a folding card’s label': { at: '[data-measure="fold"] > :first-child', h: 26 },
  // A card's rows: their words 14 px in (under glass the card has no border: the padding takes the
  // pixel), 10 past a mark; a name's line of 20 over a second of 18; one line 36 high.
  'row-two': { h: 56, lines: true, pad: '8px 14px' },
  'row-one': { h: 36, pad: '8px 14px' },
  'row-compact': { h: 36, pad: '0px 14px' },
  kid: { h: 36, pad: '0px 14px 0px 40px' },
  'kid-2': { h: 36, pad: '0px 14px 0px 66px' },
  // A kid's mark stands on the words of the row above it, 26 px on for every level; the line of the
  // next level hangs under its middle.
  'a kid’s mark': { at: '[data-measure="kid"] [data-mark]', w: 16, of: '[data-measure="kid"]', x: 40 },
  'a kid’s name': { at: '[data-measure="kid"] .truncate.flex-1', of: '[data-measure="kid"]', x: 66 },
  'a mark of the second level': { at: '[data-measure="kid-2"] [data-mark]', w: 16, of: '[data-measure="kid-2"]', x: 66 },
  // Its corner runs to 3 px before the child's mark (TreeLines).
  'a line of the second level': { at: '[data-measure="kid-2"] .corner', of: '[data-measure="kid-2"]', w: 18, x: 47 },
  detail: { pad: '12px 13px' },
  // Its action as far from its end as from its top and foot: a 30 px button in a row of 36.
  'file-row': { h: 36, pad: '0px 3px 0px 0px' },
  'a file’s letter': { at: '[data-measure="file-row"] [role="img"]', of: '[data-measure="file-row"]', x: 14 },
  'a file’s action': { at: '[data-measure="file-row"] > :last-child', of: '[data-measure="file-row"]', w: 30, right: 4 },
  'file-row-plain': { h: 36, pad: '0px' },
  'a file’s counts': {
    at: '[data-measure="file-row-plain"] .whitespace-nowrap',
    of: '[data-measure="file-row-plain"]',
    right: 14,
  },
  'kv-row': { h: 36, pad: '0px 13px' },
  'kv-row-settings': { h: 40, pad: '0px 14px' },
  'bar-row': { h: 36, pad: '0px 13px' },
  'log-row': { pad: '8px 13px' },
  'state-row': { h: 36, pad: '0px 13px' },
  // A setting of one line is 40 whatever ends it, 41 with the line over it; of two lines 56 (57),
  // its lines of 20 and 18 in its middle. Its words 14 in; the last control at its end 8 from its edge, as far as
  // from the row's top and foot, a switch 10.
  setting: { h: 40, lines: true, pad: '4px 10px 4px 14px' },
  'setting-select': { h: 41, pad: '4px 8px 4px 14px' },
  'setting-two': { h: 57, lines: true, pad: '8px 10px 8px 14px' },
  'setting-icon': { h: 41, pad: '4px 8px 4px 14px' },
  'add-row': { h: 41, lines: true, pad: '4px 14px' },
  // What ends it ends 8 px in, where the side bar's marks and counts end.
  nav: { h: 30, radius: 6, pad: '0px 8px 0px 10px' },
  master: { w: 224, h: 48, radius: 6 },
  'master-add': { w: 224, h: 40, radius: 6 },
  // In the menu it is where the page is narrow: a menu's rows.
  // In a panel of 260 with no border under glass, 8 px in; its words 10 from its start, 8 from its end.
  'master-menu': { w: 244, h: 30, radius: 6, pad: '2px 8px 2px 10px' },
  'master-menu-add': { w: 244, h: 30, radius: 6, pad: '2px 8px 2px 10px' },
  tree: { h: 28, pad: '0px 8px' },
  // Its last ghost in the pane's corner, 6 px from its end as from its top and foot.
  header: { h: 44, pad: '0px 6px 0px 20px' },
  tabs: { h: 41, pad: '0px 6px' },
  // A tab of the window's strip, as the gallery's rows on glass draw it.
  tab: { h: 32, radius: 8 },
  resize: { w: 6 },
  strip: { h: 48, pad: '8px 12px 8px 18px' },
  // Its words have room where it is narrow.
  'strip-narrow': { w: 358, pad: '8px 12px 8px 18px' },
  'the words of a narrow strip': { at: '[data-measure="strip-narrow"] [id$="-text"]', min: 200 },
  // Under glass a card has no border: its padding takes the pixel, so its words stay where they were.
  // Its icon 14 px in, as every box's words; its last button as far from the end as from the top and
  // the foot, 12.
  notice: { radius: 8, pad: '12px 12px 12px 14px' },
  'notice-narrow': { radius: 8, pad: '12px 12px 12px 14px' },
  'the words of a narrow notice': { at: '[data-measure="notice-narrow"] .wrap-anywhere', min: 150 },
  // A toast's cross 4 px into its 10; a toast's and a status card's words 12 from their top and foot,
  // a notice's.
  'notice-card': { radius: 10, pad: '12px 4px 12px 14px' },
  'status-card': { radius: 14, pad: '12px 12px 12px 14px' },
  'a status card’s bar': { at: '[data-measure="status-card"] [role="progressbar"]', h: 4 },
  // Its words 18 px in, on the composer's.
  decision: { radius: 14, pad: '14px 18px 18px' },
  'state-page': { pad: '0px 24px 60px' },
  'state-panel': { pad: '12px 16px 16px' },
  code: { radius: 8 },
  'the code in a block': { at: '[data-measure="code"] pre', pad: '10px 13px' },
  'a row of a diff': { at: '[data-measure="diff"] [data-diff]', h: 21, lines: true, pad: '0px 13px' },
};

/** Everything the gallery names before a layer is open. */
export const GALLERY_SIZES = { ...PRIMITIVE_SIZES, ...DRAWN_SIZES, ...ROW_SIZES };

/** The layers the gallery opens (`data-open`), as the glass draws them. */
export const LAYER_SIZES = {
  card: {
    'the account menu of a chat': { at: '[data-overlay="menu"]', w: 340, radius: 14, pad: '8px' },
    'the card at its head': { at: '[data-overlay="menu"] [aria-description]', w: 324, radius: 6, pad: '12px 10px 12px 12px' },
    'a bar on it': { at: '[data-overlay="menu"] [role="meter"]', h: 5 },
    'a row of another account': { at: '[data-overlay="menu"] [role="menuitemradio"]', w: 324, h: 30, radius: 6 },
  },
  acc: {
    // 8 + its label 28 + three rows of two lines and one of one, 2 apart + the line's 13 + the row
    // that adds + 8.
    'the account menu': { at: '[data-overlay="menu"]', w: 344, h: 267, radius: 14, pad: '8px' },
    'a row of two lines': { at: '[role="menuitemradio"]:has(.text-label)', h: 48, radius: 6 },
    // Its marks are 24, as in every menu, and a row of one line is a row's 30 with one.
    'a mark': { at: '[role="menuitemradio"] [data-identity]', w: 24, h: 24 },
    'a row of one line': { at: '[role="menuitemradio"]:not(:has(.text-label))', h: 30, radius: 6 },
    'the row that adds': { at: '[role="menuitem"]', h: 30 },
  },
  // A popover's own rows, each of which does something: a menu's rows.
  pact: {
    'the popover of actions': { at: '[data-overlay="popover"]', w: 260, radius: 14, pad: '8px' },
    'an action': { at: '[data-overlay="popover"] [role="group"] button', h: 30, radius: 6, pad: '2px 8px 2px 10px' },
  },
  webm: {
    // 8 + two rows, 2 apart + the line's 13 + three rows, 2 apart + 8.
    'the menu of a page': { at: '[data-overlay="menu"]', w: 250, h: 185, radius: 14, pad: '8px' },
    'a row': { at: '[role="menuitem"]:not([aria-label])', h: 30, radius: 6 },
    // A row as high as the others, its buttons 26.
    'the zoom': { at: '[role="menuitem"][aria-label^="Zoom"]', h: 30, radius: 6 },
  },
  // Round two, 11 C: the model menu's effort switch, a row of levels on the ground in the menu,
  // where its rows stand: 6 round in the panel's 14, a row high, its levels 2 px in, 4 round in its 6.
  effort: {
    'the model menu': { at: '[data-overlay="menu"]', w: 390, radius: 14, pad: '8px' },
    'the effort switch': { at: '[data-menu-segments]', h: 30, radius: 6, pad: '2px' },
    'a level': { at: '[data-menu-segments] [role="menuitemradio"]', h: 26, radius: 4 },
  },
  action: {
    'a menu': { at: '[data-overlay="menu"]', radius: 14, pad: '8px' },
    'a row of two lines': { at: '[role="menuitem"]:has(.text-label.text-error)', h: 48 },
  },
  plusf: {
    'the popover': { at: '[data-overlay="popover"]', w: 330, radius: 14, pad: '8px' },
    'its field': { at: '[data-overlay="popover"] [role="combobox"]', h: 30 },
    'a row': { at: '[data-pick-row]:not(:last-child)', h: 30, radius: 6 },
  },
  context: {
    'the context menu': { at: '[data-overlay="menu"]', w: 230, radius: 14, pad: '8px' },
    'a row': { at: '[role="menuitem"]', h: 30, radius: 6, pad: '2px 8px 2px 10px' },
  },
  cont: {
    dialog: { w: 480, h: 249.9, radius: 14, pad: '16px 20px 20px' },
    move: { w: 440, h: 64.4, radius: 8, pad: '13px 16px' },
  },
  // Round one of review 4, 6 A: one card for every dialog, its width by kind.
  confirm: {
    'a question': { at: '[data-overlay="dialog"] [role="alertdialog"]', w: 420, radius: 14, pad: '16px 20px 20px' },
  },
  'names-ask': { 'a question about a long name': { at: '[data-overlay="dialog"] [role="alertdialog"]', w: 420 } },
  long: { 'a long dialog': { at: '[data-overlay="dialog"] [role="dialog"]', w: 420, h: 852, radius: 14 } },
  words: { 'a dialog of long words': { at: '[data-overlay="dialog"] [role="alertdialog"]', w: 420, radius: 14 } },
  names: { 'a menu of long names': { at: '[data-overlay="menu"]', w: 230, radius: 14 } },
  info: { 'a popover of long words': { at: '[data-overlay="popover"]', w: 330, radius: 14, pad: '14px' } },
  search: { 'the search': { at: '[data-overlay="dialog"] [role="dialog"]', w: 640, radius: 16 } },
  set: { window: { w: 1040, h: 720, radius: 22 } },
  media: {
    'a picture as large as it is': { at: '[data-overlay="dialog"] img[data-media-image]', w: 480, h: 300, radius: 6 },
    // The floating plate of tools: 10 round, its 30 px buttons and 56 px pictures 2 px in.
    'what can be done with it': { at: '[data-media-actions]', h: 34, radius: 10, pad: '2px' },
    'the zoom': { at: '[data-overlay="dialog"] [role="toolbar"]', h: 34, radius: 10, pad: '2px' },
    'the strip of all of them': { at: '[data-media-strip]', h: 60, radius: 10, pad: '2px' },
  },
};

/** What a `Select` of three accounts opens, with a row at the end that links another. */
export const MENU_SIZES = {
  'the menu': { at: '[data-overlay="menu"]', radius: 14 },
  'a row of two lines': { at: '[role="menuitemradio"]:has(.text-label)', h: 48, radius: 6 },
  // The marks of accounts and Git profiles beside their two lines.
  'its mark': { at: '[role="menuitemradio"]:has(.text-label) [data-identity]', w: 24, h: 24 },
  'a row of one line': { at: '[role="menuitemradio"]:not(:has(.text-label))', h: 30, radius: 6 },
  'the row that adds': { at: '[role="menuitem"]', h: 30 },
};

/**
 * Where the page differs from `sizes` by more than `tolerance`; also a name the page does not have.
 * `words`: compare the widths that words make, too. `complete`: every name in the page is in `sizes`.
 * @param {import('playwright-core').Page} page
 * @returns {Promise<string[]>}
 */
export function checkSizes(page, sizes, { tolerance = 1, words = true, complete = false } = {}) {
  return page.evaluate(
    ([table, slack, withWords, all]) => {
      const problems = [];
      if (all) {
        const named = new Set(Object.keys(table));
        for (const { at } of Object.values(table))
          for (const [, name] of (at ?? '').matchAll(/data-measure="([^"]+)"/g)) named.add(name);
        for (const el of document.querySelectorAll('[data-measure]'))
          if (!named.has(el.dataset.measure)) problems.push(`${el.dataset.measure}: not in the table`);
      }
      // A line is a whole number of the display's pixels: at 150 % it is one, two thirds of a CSS px.
      const line = document.createElement('div');
      line.style.borderLeft = '1px solid';
      document.body.append(line);
      const lost = 1 - parseFloat(getComputedStyle(line).borderLeftWidth);
      line.remove();
      for (const [name, want] of Object.entries(table)) {
        const found = [...document.querySelectorAll(want.at ?? `[data-measure="${name}"]`)]
          .map((el) => (want.inner ? el.querySelector(want.inner) : el))
          .filter((el) => el && el.getClientRects().length > 0);
        if (found.length === 0) {
          problems.push(`${name}: not on the page`);
          continue;
        }
        for (const el of found) {
          // Not the bounding box: a spinner turns, and menus grow in.
          const style = getComputedStyle(el);
          const inline = style.display === 'inline';
          const box = el.getBoundingClientRect();
          const size = {
            w: inline ? box.width : parseFloat(style.width),
            h: inline ? box.height : parseFloat(style.height),
          };
          const off = (what, is, should) => {
            if (should !== undefined && Math.abs(is - should) > slack)
              problems.push(`${name}: ${what} ${is.toFixed(2)}, not ${should}`);
          };
          if (!want.text || withWords)
            off('width', size.w, want.edges === undefined ? want.w : want.w - want.edges * lost);
          if (!(want.lines || (want.text && want.inner)) || withWords) off('height', size.h, want.h);
          if (want.pad !== undefined && style.padding !== want.pad)
            problems.push(`${name}: padding ${style.padding}, not ${want.pad}`);
          off('radius', Math.min(parseFloat(style.borderTopLeftRadius), size.h / 2 + slack), want.radius);
          const of = want.of === undefined ? undefined : el.closest(want.of)?.getBoundingClientRect();
          if (of) {
            off('from the left', box.left - of.left, want.x);
            off('from the right', of.right - box.right, want.right);
          }
          if (want.min !== undefined && size.w < want.min - slack)
            problems.push(`${name}: width ${size.w.toFixed(2)}, less than ${want.min}`);
        }
      }
      return [...new Set(problems)];
    },
    [sizes, tolerance, words, complete],
  );
}

/**
 * What of the composer's card and rail stands outside its box (Send and Stop never leave): the
 * names of Send, Stop, the context figure and the chips that run out of a composer on screen.
 * @param {import('playwright-core').Page} page
 * @returns {Promise<string[]>}
 */
export function checkComposer(page) {
  return page.evaluate(() => {
    const out = [];
    for (const card of document.querySelectorAll('[data-measure="composer"]')) {
      if (card.getClientRects().length === 0) continue;
      const box = card.getBoundingClientRect();
      for (const el of card.querySelectorAll('[data-send], [data-stop], [data-context-meter], [data-chip]')) {
        const at = el.getBoundingClientRect();
        if (at.width > 0 && (at.left < box.left - 0.5 || at.right > box.right + 0.5))
          out.push(`${el.getAttribute('aria-label') ?? el.textContent.trim()} runs out of the composer`);
      }
    }
    return out;
  });
}

/**
 * Where what must be equally wide is not (`data-same`), where something runs out of its box
 * (`data-narrow`), where a state does not start at its top, and where the letters of a mark leave it
 * (`data-letters`, drawn by `::before`).
 * @param {import('playwright-core').Page} page
 * @returns {Promise<string[]>}
 */
export function checkFit(page) {
  return page.evaluate(() => {
    const problems = [];
    const groups = Map.groupBy(document.querySelectorAll('[data-same]'), (el) => el.dataset.same);
    for (const [name, all] of groups) {
      const widths = all.map((el) => el.getBoundingClientRect().width);
      if (all.length < 2) problems.push(`${name}: only once on the page`);
      if (Math.max(...widths) - Math.min(...widths) > 0.5)
        problems.push(`${name}: ${widths.map((w) => w.toFixed(1)).join(', ')} wide`);
    }
    for (const box of document.querySelectorAll('[data-narrow]')) {
      const { left, right } = box.getBoundingClientRect();
      const texts = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
      const lines = [];
      for (let n = texts.nextNode(); n; n = texts.nextNode()) {
        if (n.parentElement.closest('.truncate')) continue;
        const range = document.createRange();
        range.selectNodeContents(n);
        lines.push(...range.getClientRects());
      }
      // Not the boxes of words in a sentence: the ground of code stands a little over its line.
      const boxes = [...box.querySelectorAll('*')].filter((el) => getComputedStyle(el).display !== 'inline');
      const out = [...lines, ...boxes.map((el) => el.getBoundingClientRect())].some(
        (at) => at.width > 0 && (at.right > right + 1 || at.left < left - 1),
      );
      if (out) problems.push(`"${box.textContent.trim().slice(0, 40)}" runs out of its box`);
    }
    for (const state of document.querySelectorAll('[data-state-view]')) {
      const top = state.firstElementChild?.getBoundingClientRect().top;
      // A spinner turns: its box is a few pixels larger than it is.
      if (top < state.getBoundingClientRect().top - 6)
        problems.push(`"${state.textContent.trim().slice(0, 40)}" starts above its box`);
    }
    for (const mark of document.querySelectorAll('[data-letters]')) {
      const drawn = getComputedStyle(mark, '::before');
      const fit = parseFloat(getComputedStyle(mark).getPropertyValue('--fit')) || 1;
      const size = parseFloat(getComputedStyle(mark).width);
      const ring = parseFloat(getComputedStyle(mark).borderTopWidth) > 1;
      const wide = parseFloat(drawn.width) * fit;
      // They may touch a ring, not leave it.
      if (!(wide <= (ring ? size - 2 : size) + 0.5)) problems.push(`${mark.dataset.letters}: ${wide} px in ${size}`);
      if (!(parseFloat(drawn.height) < 2 * parseFloat(drawn.fontSize)))
        problems.push(`${mark.dataset.letters}: more than one line`);
    }
    return [...new Set(problems)];
  });
}
