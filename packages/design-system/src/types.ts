// What the primitives take. Every component also
// takes `class` (layout only: margins, flex, width); other attributes go to its root element, or
// to the control inside a field.
//
// A value is either bound (`bind:value={x}`) or given with a listener (`value={x}
// onchange={pick}`). With a listener the parent decides: the control shows what `value` says, so
// a choice that was refused or could not be saved never looks made. Not both
// (`monolith/ui-classes`).

import type { Component, Snippet } from 'svelte';
import type {
  HTMLAttributes,
  HTMLButtonAttributes,
  HTMLInputAttributes,
  HTMLTextareaAttributes,
} from 'svelte/elements';
import type { Span } from './base/diffWords';
import type { Gate, UserEvent } from './base/gate.svelte';
import type { Params } from './words';
import type { ColumnWidths } from './columns.svelte';
import type { CutPart } from './cutParts';
import type { HostMark } from './icons/hosts';
import type { PickControl } from './pick.svelte';
import type { SteadyOf } from './hold.svelte';
import type { SideEdge } from './sideRoom.svelte';

export type IconComponent = Component<{ size?: number; class?: string }>;
/** What a colour of words says: plain, second, asks for the user, done, failed, or tells without asking. */
export type Tone = 'fg' | 'muted' | 'attention' | 'ok' | 'error' | 'info';
export type Side = 'top' | 'bottom' | 'left' | 'right';
export type Align = 'start' | 'center' | 'end';
/** A mark means one thing. */
export type MarkState =
  'working' | 'needsYou' | 'result' | 'done' | 'failed' | 'stopped' | 'available' | 'off' | 'none';

/** What goes to the root element. `title` never does: tooltips are `Tip`'s. */
type Root = Omit<HTMLAttributes<HTMLElement>, 'title' | 'children' | 'onchange' | 'role'>;
type RootButton = Omit<HTMLButtonAttributes, 'title' | 'children' | 'onchange' | 'value'>;

/** One of the values of a control that picks. */
export interface Choice<V extends string = string> {
  value: V;
  label: string;
  detail?: string;
  icon?: IconComponent;
  leading?: Snippet;
  /** The font its name is written in, where that is what is chosen (`Select`). */
  font?: string;
  disabled?: boolean;
  /** Why it cannot be picked: it stays reachable and says so. */
  why?: string;
}

// ---- Buttons ----

export interface PressableProps extends HTMLButtonAttributes {
  ref?: HTMLButtonElement | null;
  /** Disabled with a reason: the tooltip and the description say it, a click does nothing. */
  why?: string;
  busy?: boolean;
  /** A toggle: `aria-pressed`. */
  pressed?: boolean;
  /** The focus ring inside, for controls in clipped containers. */
  inset?: boolean;
}

export interface SpinnerProps {
  size?: 9 | 12 | 16 | 22;
  class?: string;
}

export interface ButtonProps extends Omit<PressableProps, 'inset' | 'title'> {
  /**
   * `select`: the button of a select (`Select`, and the selects built on `Menu`); `softDanger`: the
   * answer of a dialog that loses something; `words`: a control that reads as words (a chat's
   * account), its plate under the pointer only; `ok`: what was just done, for a moment. A step of a
   * head's path ("Context / Overview") is a `Crumb`.
   */
  variant?:
    | 'primary'
    | 'quiet'
    | 'ghost'
    | 'outline'
    | 'select'
    | 'danger'
    | 'softDanger'
    | 'ghostDanger'
    | 'ok'
    | 'words'
    | 'link';
  /**
   * `lg`: the one action a dialog is about, across its width; `head`: a strip's words, 32 high, in an
   * island's head of 44.
   */
  size?: 'lg' | 'md' | 'sm' | 'strip' | 'head' | 'chip';
  /**
   * Before the label. A running button has its spinner there; without an icon or a mark it stands in
   * the chevron's place, or over the words. The width stays.
   */
  icon?: IconComponent;
  leading?: Snippet;
  /** It opens a menu. */
  chevron?: boolean;
  /**
   * The keys that do the same, after the label: "Ctrl Enter". In a dialog's foot they show while it
   * can be used.
   */
  hint?: string;
  full?: boolean;
  /** Round, for a `leading` round mark (the account of a chat's header). */
  pill?: boolean;
  /** A ghost one keeps its look at rest while its menu is open (the browser's bar, webp). */
  steady?: boolean;
  /**
   * Where it stands in a corner of a rounded box: the box's radius less its inset there, so its
   * corners follow the box's (`2xs` 3 px, `xs` 4, `sm` 6; `nested` as its place says, theme.css
   * `nested-*`: in a pane's head, the island's 14 less the 6 it stands in).
   */
  corner?: '2xs' | 'xs' | 'sm' | 'nested';
  /**
   * 8 px after its words, not its size's 10: a ghost whose words end on the line of what stands over
   * them while its box runs on to an edge 8 px past it (the context figure under Send, its box at
   * the composer's card's edge).
   */
  tight?: boolean;
}

export interface SplitButtonProps extends Omit<
  PressableProps,
  'inset' | 'pressed' | 'title' | 'children' | 'why' | 'disabled'
> {
  /** Its menu is open. */
  open?: boolean;
  icon: IconComponent;
  /** What it does; while it runs, what runs ("Committing…"); done, what it did. */
  label: string;
  /** Quieter words after the label: "· no hooks". */
  note?: string;
  /** Why it cannot run: an outline that says it in the label's place. The chevron stays on. */
  off?: string;
  /** The icon while it is off, where it says what to do ("Write a message"). */
  offIcon?: IconComponent;
  busy?: boolean;
  /** It went: green, with a check, for a moment. */
  done?: boolean;
  /** Its tooltip while it can run. */
  tip?: { text: string; note?: string };
  /** Key caps in the tooltip. */
  keys?: readonly string[];
  /** The chevron's name, and its tooltip. */
  more: string;
  /** Something is on for the next run: an amber dot on the chevron (its name says what). */
  marked?: boolean;
  /** The menu: a `Menu.Content` of picks and switches, which only choose. */
  menu: Snippet;
}

export interface IconButtonProps extends Omit<PressableProps, 'inset' | 'pressed' | 'title' | 'children'> {
  /** Its name, and its tooltip. */
  label: string;
  /** Key caps in the tooltip. */
  keys?: readonly string[];
  icon: IconComponent;
  iconSize?: number;
  /**
   * `row`: 24 square, in a plate as high as a row (Find's over the Git graph). `pop`: beside a
   * popover's field, as high and as round (30, 6).
   */
  size?: 'xs' | 'row' | 'sm' | 'md' | 'lg' | 'pop';
  /**
   * `toggle`: a ghost one with a ground while it is `active`; `switch`: a ghost one among ghosts
   * whose plate is the pointer's, while it is `active` the tint of the ink and its ring, which no
   * pointer gives; `danger`: a ghost one that loses something, red under the pointer.
   */
  variant?: 'ghost' | 'outline' | 'primary' | 'toggle' | 'switch' | 'danger';
  /** On: the icon in `fg`, and `aria-pressed`. */
  active?: boolean;
  /** A ghost one has no ground while its menu is open; `active` says that it is (the browser's bar, webm). */
  steady?: boolean;
  /** A circle (the chat's "to the end"). */
  round?: boolean;
  /**
   * An outlined one over what is not its ground (a picture, the transcript's words): its own opaque
   * ground under its veils, so nothing shows through it.
   */
  solid?: boolean;
  /**
   * Where it stands in a corner of a rounded box: the box's radius less its inset there, so its
   * corners follow the box's (`2xs` 3 px, `xs` 4, `sm` 6, `md` 8; `nested` as its place says,
   * theme.css `nested-*`: a pane's head, the composer's row, a tab, a row with actions).
   */
  corner?: '2xs' | 'xs' | 'sm' | 'md' | 'nested';
  /**
   * Inside a field or a row (a field's clear, a row's action): its veils only, never a plate under
   * glass. The 20 px one always is.
   */
  flat?: boolean;
  tip?: Side | false;
}

/**
 * Every Copy: an icon button, a button with its label in words (`words`), or the value it copies
 * shown as it is (`children`: a hash, a path). After a click its icon is a check for a moment and a
 * tooltip at it says "Copied", or that the clipboard could not be used.
 */
export interface CopyButtonProps extends Omit<
  PressableProps,
  'inset' | 'pressed' | 'title' | 'children' | 'busy' | 'why' | 'onclick'
> {
  /** What it copies; a function makes it at the click (null: nothing, and its caller says why). */
  text?: string | (() => string | null | Promise<string | null>);
  /** Copies what is no text (a picture), within the click: whether the clipboard took it. */
  copy?: () => Promise<boolean>;
  /** Its name and tooltip, what it copies: "Copy command"; `ui.copy` without one. */
  label?: string;
  /** IconButton's sizes; with words, `sm` or `md`. */
  size?: 'xs' | 'sm' | 'md' | 'lg';
  /** Without words, in a box's corner: IconButton's `corner`, the box's radius less the inset. */
  corner?: '2xs' | 'xs' | 'sm' | 'md' | 'nested';
  /** The label in words, on a button of this look. */
  words?: 'ghost' | 'outline' | 'quiet';
  /** Where its tooltips go; `false`: only the one after a click, under it. */
  tip?: Side | false;
  /** The value it copies, shown in its place; pressed, it copies. */
  children?: Snippet;
  /** With `children`: a Copy icon after the value, a check for a moment after a click. */
  mark?: boolean;
  /**
   * With `children`: the value in a chip of 24, quiet, a plate under the pointer as a ghost button
   * has (a commit's hash in a head), not words underlined.
   */
  chip?: boolean;
}

export interface PanelButtonProps extends Omit<RootButton, 'onclick'> {
  label: string;
  icon: IconComponent;
  on: boolean;
  mark?: 'working' | 'needsYou' | 'failed' | null;
  onclick: () => void;
}

// ---- Choices ----

export interface SwitchProps extends RootButton {
  ref?: HTMLButtonElement | null;
  checked?: boolean;
  label?: string;
  labelledby?: string;
  describedby?: string;
  why?: string;
  busy?: boolean;
  /** `event`: the click or key that moved it (one a script made is not `isTrusted`). */
  onchange?: (on: boolean, event: UserEvent) => void;
}

export interface CheckboxProps extends RootButton {
  ref?: HTMLButtonElement | null;
  checked?: boolean | 'mixed';
  size?: 'sm' | 'md';
  /** Its name where it has no visible label. */
  label?: string;
  why?: string;
  onchange?: (on: boolean) => void;
  /** The label: the whole of it is the target. */
  children?: Snippet;
}

export interface RadioGroupProps<V extends string> extends Root {
  value?: V | null;
  label: string;
  items?: readonly Choice<V>[];
  disabled?: boolean;
  onchange?: (value: V) => void;
  /** `Radio`s, where `items` is not enough. */
  children?: Snippet;
}

export interface RadioProps<V extends string> extends RootButton {
  value: V;
  detail?: string;
  why?: string;
  children: Snippet;
}

export interface ChoiceTilesProps<V extends string> extends Root {
  value?: V | null;
  label: string;
  /** With a `preview` the tile is a picture over its name; the picture is given the tile's value. */
  items: readonly (Choice<V> & { preview?: Snippet<[V]> })[];
  columns?: 1 | 2 | 3 | 4;
  onchange?: (value: V) => void;
}

export interface SegmentedProps<V extends string> extends Root {
  value?: V;
  label: string;
  items: readonly Choice<V>[];
  disabled?: boolean;
  /** `sm`: as high as a row of pills beside it. */
  size?: 'md' | 'sm';
  /** Only the choices' icons, at the head of a card (List or Tree); each label is its name and tooltip. */
  icons?: boolean;
  onchange?: (value: V) => void;
}

export interface ChipsProps<V extends string> extends Root {
  value?: V;
  label: string;
  items: readonly Choice<V>[];
  /** `tabs` switch what is shown (`controls` is its id), `radio` picks a value. */
  role?: 'tabs' | 'radio';
  controls?: string;
  /** No room for the row: the chosen one alone, with `down`, opens a pick menu of all of them. */
  one?: boolean;
  onchange?: (value: V) => void;
}

export interface ChipButtonProps extends RootButton {
  ref?: HTMLButtonElement | null;
  /** Its words. */
  label: string;
  /** Before the words, 14 px: what it filters by (an author, a time). */
  icon?: IconComponent;
  /** After the words, 12 px: a chevron where it opens a menu, which it shows on while open. */
  trailing?: IconComponent;
  /** It is set: the selected ground, the strong line. */
  on?: boolean;
  /** A × at its end that takes it out: its name, what it does, and marks for it (`data-*`). */
  clear?: { label: string; onclick: () => void } & { [mark: `data-${string}`]: string | true | undefined };
}

export interface ChipToggleProps extends RootButton {
  pressed?: boolean;
  /** Its words. */
  label: string;
  /** Key caps in its tooltip. */
  keys?: readonly string[];
  onchange?: (pressed: boolean) => void;
}

export interface PlateProps extends Omit<PressableProps, 'inset' | 'title' | 'pressed'> {
  /**
   * After the name, each after a dot, quieter: the model's effort level and Ultracode
   * ("Opus 5.5 · Extra high · Ultracode").
   */
  detail?: string | readonly string[];
  /** A dot after the words: the change applies with the next message (the caller's tooltip says so). */
  later?: boolean;
  /** `attention`: a setting that never asks (Bypass). */
  tone?: 'attention';
  /** It opens a menu. */
  chevron?: boolean;
  /** Bound: its words show less than they hold (the caller's tooltip says them). */
  cut?: boolean;
}

export interface ColorDotsProps extends Root {
  /** #rrggbb */
  value?: string;
  label: string;
  /** Each colour, and its name. */
  items: readonly { value: string; label: string }[];
  onchange?: (value: string) => void;
}

export interface GlyphTilesProps extends Root {
  /** One of `MARK_GLYPHS`, or of the pictures offered. */
  value?: string;
  label: string;
  /**
   * Each sign, and its name; `caption`: the name drawn under it (a Git profile's integrations);
   * `why`: it cannot be chosen, for this reason.
   */
  items: readonly { value: string; label: string; caption?: string; why?: string }[];
  /** A sign as it looks on the mark it is for. */
  mark: Snippet<[glyph: string]>;
  /** The marks are circles (AI accounts): the ring of the chosen one is round too. */
  round?: boolean;
  /** The tile's side: 42 holds a 34 px picture. */
  tile?: 34 | 42;
  onchange?: (value: string) => void;
}

export interface SelectProps<V extends string> extends RootButton {
  ref?: HTMLButtonElement | null;
  value?: V | null;
  open?: boolean;
  label: string;
  items?: readonly Choice<V>[];
  groups?: readonly { label: string; items: readonly Choice<V>[] }[];
  placeholder?: string;
  /** What it shows is a problem ("Not found": the chosen one is gone): said in that tone, and named. */
  tone?: 'attention';
  /** What the menu says when there is nothing to choose. */
  empty?: string;
  /**
   * The button's width in px, where there is room; `full`: the width and height of a field, in a
   * form's row.
   */
  width?: number | 'full';
  /** The menu's width in px, where the design gives one; else it fits its rows. */
  menuWidth?: number;
  /**
   * The mark of a choice (an account's avatar), at the size of its place: 18 on the button and in a
   * row of one line, 24 in a row of two, as every menu has it. It stands in place of the choices' own
   * `leading`.
   */
  mark?: Snippet<[value: V, size: 18 | 24]>;
  why?: string;
  busy?: boolean;
  /** The last row: "Link an AI account". */
  add?: { label: string; onselect: () => void };
  onchange?: (value: V) => void;
}

export interface SliderProps extends Omit<
  HTMLInputAttributes,
  'title' | 'children' | 'onchange' | 'value' | 'type'
> {
  value?: number;
  min: number;
  max: number;
  step?: number;
  label: string;
  /** The value in words, for screen readers. */
  format?: (value: number) => string;
  onchange?: (value: number) => void;
  /** Upright, the least at the foot (a player's volume over its button). */
  vertical?: boolean;
}

export interface TimelineProps extends Omit<HTMLAttributes<HTMLDivElement>, 'title' | 'children'> {
  /** Seconds played. */
  value: number;
  /** Seconds in all; 0 while that is not known (nothing to go to then). */
  max: number;
  /** What is read already: from and to, in seconds. */
  buffered?: readonly (readonly [number, number])[];
  label: string;
  /** A time as it is shown: under the pointer, and in words for screen readers. */
  format: (seconds: number) => string;
  /** The user goes to a time: a click, a drag, a key. */
  onseek: (seconds: number) => void;
  disabled?: boolean;
}

// ---- Fields ----

export interface FieldProps extends Root {
  label: string;
  error?: string | null;
  hint?: string;
  /** Gets what the control inside needs: its id, what describes it, and whether it is invalid. */
  children: Snippet<[{ id: string; describedby: string | undefined; invalid: boolean }]>;
}

export interface FolderFieldProps extends Omit<Root, 'children'> {
  label: string;
  /** The folder; empty while there is none. */
  path: string;
  /** What stands in the field while there is no folder. */
  empty: string;
  /** The button's words: "Choose…". */
  choose: string;
  /** What the folder makes: "Into C:\src\lighthouse". */
  hint?: string;
  disabled?: boolean;
  onchoose: () => void;
}

export interface InputProps extends Omit<HTMLInputAttributes, 'size' | 'title' | 'children' | 'value'> {
  ref?: HTMLInputElement | null;
  value?: string;
  /** `row`: 24 high, as `xs` else, in a plate as high as a row (Find's over the Git graph). */
  size?: 'md' | 'sm' | 'xs' | 'row';
  mono?: boolean;
  /**
   * Without a box: in a strip that is the field and shows its focus. `line`: without a box among
   * other controls (a card's reason, a choice's own words), a line under the text while it has the
   * focus.
   */
  bare?: boolean | 'line';
  /**
   * On frost (the field of a popup's list): its placeholder in the secondary tone, which reads there
   * over whatever is under the popup; the faintest does not. A field with no box always is.
   */
  frost?: boolean;
  invalid?: boolean;
  leading?: Snippet;
  trailing?: Snippet;
}

export interface InlineInputProps extends Omit<
  HTMLInputAttributes,
  'size' | 'title' | 'children' | 'value' | 'type' | 'autofocus'
> {
  ref?: HTMLInputElement | null;
  value?: string;
  /** What is typed cannot be used: the text says so in the error colour, the reason stands beside. */
  invalid?: boolean;
}

export interface SearchFieldProps extends Omit<
  HTMLInputAttributes,
  'size' | 'title' | 'children' | 'value' | 'type'
> {
  ref?: HTMLInputElement | null;
  value?: string;
  placeholder: string;
  /**
   * 30, 32 (an island's head, in its corner), 30 (popovers), 48 px over the whole width (Search);
   * `line`: 40 px, the top line of a popover's list without a box or a line of its own (the line under
   * it is its head's, which runs from the popover's one edge to the other).
   */
  size?: 'md' | 'head' | 'pop' | 'bar' | 'line';
  /**
   * The width of the place its glyph is centred in, px, where it heads a list whose rows have their
   * icons in a place of that width: as far in as their icons and as far from its words as they are
   * from theirs, so its glyph and its words stand on the rows' lines. A popover's is 16 unless given;
   * without one it keeps the field's own padding and gap.
   */
  lead?: 14 | 16 | 20;
  /**
   * With `lead`, how far in its glyph stands, px: 10 as the rows of a menu, a pick list, Git's refs
   * and the Files panel's tree; 8 over rows whose own padding is 8.
   */
  inset?: 8 | 10;
  /**
   * With `lead`, px from its glyph's place to its words, as the rows' from their icon's: 10, 8 after
   * Git's refs' group heads.
   */
  gap?: 8 | 10;
  /** `FieldToggle`s: Aa, ab, .* */
  toggles?: Snippet;
  busy?: boolean;
  /** What is typed cannot be used: the border says so. */
  invalid?: boolean;
  /** Key caps in the clear button's tooltip: the key that clears too. */
  clearKeys?: readonly string[];
  onclear?: () => void;
}

export interface FieldToggleProps extends RootButton {
  pressed?: boolean;
  label: string;
  /** What it shows: "Aa". */
  text?: string;
  /** What it shows instead of `text`: the icon of case, of a regular expression. */
  icon?: IconComponent;
  keys?: readonly string[];
  onchange?: (pressed: boolean) => void;
  /** `sm`: 20 high and 22 wide, 2 px into a field of 24 (`Input` `row`). */
  size?: 'md' | 'sm';
  /**
   * Beside ghosts whose plate is the pointer's: on, the tint of the ink and its ring (IconButton's
   * `switch`), not the chosen plate.
   */
  tint?: boolean;
}

export interface TextareaProps extends Omit<HTMLTextareaAttributes, 'title' | 'children' | 'value'> {
  ref?: HTMLTextAreaElement | null;
  value?: string;
  /** Neither border nor ground: its card has them. */
  bare?: boolean;
  mono?: boolean;
  /** It grows with its text between these heights in px. */
  minHeight?: number;
  maxHeight?: number;
  /** It grows to this many lines, then scrolls (where `maxHeight` is not given). */
  maxRows?: number;
  invalid?: boolean;
}

export interface FilePickProps {
  accept?: string;
  multiple?: boolean;
  onpick: (files: File[]) => void;
  children: Snippet<[{ open: () => void }]>;
}

// ---- Tooltips ----

export interface TipProps {
  text: string;
  /** A word after the text, fainter: what the mark of an element that is only a mark says. */
  note?: string;
  keys?: readonly string[];
  side?: Side;
  /** Its line breaks are kept (a text that the caller made, never one from data alone). */
  lines?: boolean;
  /** No tooltip for now. */
  off?: boolean;
  /** It is the name of an element that has no words of its own (its label says the same): no description. */
  names?: boolean;
  /** Spread `props` on the element that has the tooltip. */
  children: Snippet<[{ props: Record<string, unknown> }]>;
}

// ---- Identity and marks ----

export interface StateMarkProps extends Root {
  state: MarkState;
  size?: 'md' | 'badge' | 'lg';
  /** Another name than the state's: "Interrupted: Monolith closed during its turn". */
  label?: string;
}

export interface AccountAvatarProps extends Root {
  letter: string;
  color: string;
  /** The sign chosen for it (`MARK_GLYPHS`); without one, or with `initial`, its letter. */
  glyph?: string | null;
  /** The emoji chosen for it (lib/emoji), instead of the sign. */
  emoji?: string | null;
  /** One or two letters chosen for it, instead of its first letter. */
  letters?: string | null;
  size?: 16 | 18 | 20 | 22 | 24 | 26 | 28 | 34 | 40 | 44;
  /** Without it the avatar is decoration: the name stands beside it. */
  label?: string;
}

/** What the ring around an avatar says: a chat's status (`TILE_STATUS`), or nothing. */
export type AvatarRingState = 'none' | 'working' | 'needsYou' | 'failed';

export interface AvatarRingProps extends Root {
  state?: AvatarRingState;
  /** Without it the ring is decoration: what carries it says what it means. */
  label?: string;
  /** The avatar, 16 px. */
  children: Snippet;
}

/** The mark a project's tile carries at its corner: the strongest of its chats'. */
export type ProjectBadge = 'working' | 'needsYou' | 'result' | 'failed';

export interface ProjectMarkProps extends Root {
  /** `initial`: its letters (`MARK_GLYPHS`). */
  glyph: string;
  /** One or two letters; one under 26 px. */
  letters: string;
  /** #rrggbb; null: no colour. */
  color: string | null;
  /** The emoji chosen for it (lib/emoji), instead of the sign and letters. */
  emoji?: string | null;
  size?: 16 | 18 | 20 | 24 | 26 | 28 | 32 | 40 | 44;
  badge?: ProjectBadge | null;
  /** Without it the mark is decoration: the name stands beside it. */
  label?: string;
}

export interface ProfileRingProps extends Root {
  /** Its letters where it has no picture. */
  initials: string;
  color: string;
  /** The e-mail whose made picture it holds (`identityPicture`); without one, or a colour, its letters. */
  picture?: string | null;
  /** A `data:` address of an account's picture it holds instead (a Git profile's integration). */
  photo?: string | null;
  /**
   * An author who is none of the user's profiles, by e-mail (or name): the ring and the made picture
   * take the hue their address has; `color` and `picture` stand aside.
   */
  author?: string | null;
  size?: 16 | 18 | 20 | 22 | 24 | 28 | 32 | 44;
  label?: string;
}

export interface BrowserProfileMarkProps extends Root {
  /** The profile's name: its first letter is drawn. */
  label: string;
  color: string;
  /** The sign chosen for it (`MARK_GLYPHS`); without one, or with `initial`, its letter. */
  glyph?: string | null;
  /** The emoji chosen for it (lib/emoji), instead of the sign. */
  emoji?: string | null;
  /** One or two letters chosen for it, instead of its first letter. */
  letters?: string | null;
  size?: 16 | 18 | 20 | 24 | 26 | 28 | 40 | 44;
  /** Its name does not stand beside it: the mark says it. */
  alone?: boolean;
}

export interface MarkPenProps extends Omit<PressableProps, 'children' | 'title'> {
  /** Its name and tooltip: "Change the picture". */
  label: string;
  /** What it opened is open: it stays lit. */
  open?: boolean;
}

export interface HostLogoProps extends Root {
  kind: HostMark;
  size?: 10 | 12 | 14 | 16 | 18;
  /** On a 26 px square of the selected ground: a row's or a choice's leading mark. */
  tile?: boolean;
  /** In the colour of the words beside it, not the host's: on a filled button. */
  plain?: boolean;
  /** Its name where no words beside it say it; else it is not read out. */
  label?: string;
}

export interface HostAccountProps extends Root {
  /** The account's or the owner's name: its first letter where there is no picture. */
  name: string;
  /** A `data:` address of its picture. */
  picture?: string | null;
  /** The host whose mark stands at its corner; none: no mark. */
  kind?: HostMark | null;
  size?: 18 | 22 | 34 | 40;
  /** An organization or a group: a rounded square. */
  square?: boolean;
  label?: string;
}

export interface IconBadgeProps extends Root {
  icon: IconComponent;
  /** What it means, where the words around it do not say it; else it is not read out. */
  label?: string;
}

export interface CountBadgeProps extends Root {
  value: number;
  label: string;
}

export interface RefPillProps extends Root {
  kind: 'head' | 'local' | 'remote' | 'tag' | 'worktree';
  /** A branch's name without its remote's, a tag's, `HEAD`. */
  name: string;
  /** HEAD's branch: a check before its name. */
  current?: boolean;
  /** HEAD at a commit, on no branch: a commit's mark before it. */
  detached?: boolean;
  /** Where the branch is, after its name: here (a computer), on its remote (a cloud), checked out in another worktree. */
  places?: { local?: boolean; remote?: boolean; worktree?: boolean };
  /** The tooltip: only what the pill does not show (how it stands with its upstream, which remote). */
  tip?: string;
  /**
   * On the graph: the colour of its commit's line (`line`), which it takes instead of its kind's,
   * filled with it; `off`: a row Find does not keep, a grey outline.
   */
  lane?: { line: string } | 'off';
  /** What runs on it, or how that ended a moment ago (`RefPillLive`). */
  live?: RefPillLive;
  /** What runs on it can be stopped: × in its tail under the pointer. */
  oncancel?: () => void;
}

/**
 * What a pill shows of what runs on it: `running` a spinner where its check stands (`pill`), in its
 * cloud's place (`cloud`: what goes to or comes from its remote) or before a paler name (`leave`: it
 * goes away), and with `percent` it shades itself up to that in its words' colour, a 2 px line along
 * its foot and the figure in its tail; `done` one ring of its colour that spreads and goes, `news`
 * (commits a fetch brought) in its tail for a moment; `failed` a red rim and an alert before its name.
 * `label` says what runs, for a screen reader.
 */
export type RefPillLive =
  | { state: 'running'; how: 'pill' | 'cloud' | 'leave'; percent: number | null; label: string }
  | { state: 'done'; news?: number | null }
  | { state: 'failed' };

/** Git's letters: modified, type changed, added, deleted, renamed, copied, untracked, conflict. */
export type FileStatus = 'M' | 'T' | 'A' | 'D' | 'R' | 'C' | '?' | '!';

export interface StatusLetterProps extends Root {
  status: FileStatus;
  /** Where a renamed or copied file came from, and its name now: the tooltip and the description. */
  from?: string;
  to?: string;
}

export interface KeysProps extends Root {
  /** One cap each: `['Ctrl', 'Shift', 'G']`. */
  keys: readonly string[];
  /** `md` on a row of its own; `sm` beside words (a menu row, a button, a line); `xs` in a tooltip. */
  size?: 'md' | 'sm' | 'xs';
  /** `muted` where they only add to a row's name; `inherit` in the colour of the words around them. */
  tone?: 'plain' | 'muted' | 'inherit';
}

export interface KeysTextProps {
  /**
   * A message as written, translated without values so its placeholders stay, whose placeholders of
   * keys are `keys`' names: "Saved only with {save}."
   */
  message: string;
  /** Its other placeholders. */
  params?: Params;
  /** The caps of each placeholder of keys; an empty list (an action without a chord) draws none. */
  keys: Readonly<Record<string, readonly string[]>>;
}

export interface ProgressBarProps extends Root {
  /** 0 to 100. */
  value: number;
  /** When not given: `muted`, and `attention` from 80. */
  tone?: 'muted' | 'attention';
  width?: 46 | 110 | 120 | 'full';
  /** What it stands on: on a selected ground (the card at a menu's head) its track is the window's ground. */
  on?: 'card' | 'selected';
  label: string;
}

export interface PieMeterProps {
  /** 0 to 100. */
  value: number;
  /** When not given: `muted`, and `attention` from 80. */
  tone?: 'muted' | 'attention';
  /** Its name; without one it is a mark beside words that say the same. */
  label?: string;
  class?: string;
}

export interface TabCloseProps extends Omit<Root, 'onclick' | 'onclose' | 'aria-hidden'> {
  /** The mark was pressed; the tab does not hear it. */
  onclose: (event: MouseEvent) => void;
  /** Unsaved edits: a dot stands in the cross's place until the pointer is over the tab (`group/tab`). */
  dirty?: boolean;
}

export interface TagProps extends Root {
  text: string;
  /** `attention`: what runs on its own or could not be checked. */
  tone?: 'muted' | 'attention' | 'error';
}

export interface StepDotsProps extends Root {
  /** One per step: whether it is done. */
  done: readonly boolean[];
  /** The step shown now. */
  current: number;
  /** What the dots say: "Question 2 of 3". */
  label: string;
}

export interface DividerProps extends Root {
  vertical?: boolean;
  label?: string;
}

export interface BrandMarkProps {
  /** Its height, px: the slab's, top to foot; its width follows. */
  size?: number;
  class?: string;
}

// ---- Text ----

export interface CodeTextProps extends Root {
  children: Snippet;
}

export interface CutPartsProps extends Root {
  /** The line in parts that look apart (`cutParts.ts`); a run of whitespace shows as one space. */
  parts: readonly CutPart[];
  /** Bindable, out only: it shows less than its text now. */
  cut?: boolean;
  /** Its whole text is its tooltip while it is cut; for a line inside nothing that has a tooltip of its own. */
  tip?: boolean;
  /** Its spaces as they are, not one for a run: a line of code. */
  pre?: boolean;
}

export interface CutTextProps extends Root {
  /** The whole text; a run of whitespace shows as one space, as on any line that does not wrap. */
  text: string;
  /** Where it gives way when it does not fit: its end, or its start (a path's tail, "…/docs/ai"). */
  at?: 'end' | 'start';
  /**
   * With `at="start"`: cut, it stands at its box's start, the ellipsis first ("…/chat/dock" right
   * after a file's name), not at its end. Only for a box whose width is the room it is given (`flex-1`,
   * `flex-[1_1_0%]`), never its content's: the cut would make its own room, unless `room` gives it.
   */
  align?: 'start';
  /**
   * With `align="start"`: the room it is cut to, px, for a box as wide as what it shows (`shrink`),
   * so what follows it stands right after its words, not after the room a cut by whole names leaves
   * (a worktree's folder after its parent's path). Measured by its owner: what the row leaves it.
   */
  room?: number;
  /** Bindable, out only: it shows less than its text now. */
  cut?: boolean;
  /** Its whole text is its tooltip while it is cut; for a text inside nothing that has a tooltip of its own. */
  tip?: boolean;
  /** Its spaces as they are, not one for a run: a line of code, its indentation kept. */
  pre?: boolean;
}

export interface MonoTextProps extends Root {
  text: string;
  /** Cut from the left: the end of a path says most. */
  path?: boolean;
}

// ---- Menus and popovers ----

export interface MenuRootProps {
  open?: boolean;
  /** `pick`: it only picks; a part that does something else throws in development. */
  kind: 'pick' | 'action';
  children: Snippet;
}

export interface MenuTriggerProps {
  /** The id of what opens it. */
  id?: string;
  disabled?: boolean;
  /** Spread `props` on what opens the menu. */
  child: Snippet<[{ props: Record<string, unknown> }]>;
}

export interface MenuContentProps {
  /** Px; without it as wide as its rows, at least 200. */
  width?: number;
  /** Where it opens when nothing opened it (a right click or Shift+F10 on a part of a list): px. */
  at?: { x: number; y: number };
  /** The box it opens beside instead of its trigger's (a composer's picker: the composer). */
  over?: () => DOMRect;
  /** More picks than these are scrolled to. No menu is higher than 60 % of the window. */
  maxPicks?: number;
  side?: Side;
  align?: Align;
  offset?: number;
  alignOffset?: number;
  /** Its name, where the trigger does not say it. */
  label?: string;
  /**
   * Asked as it closes: false where the caller gives the focus to what a pick showed; otherwise the
   * focus goes back to where it was.
   */
  focusBack?: () => boolean;
  class?: string;
  children: Snippet;
}

export interface MenuItemProps {
  icon?: IconComponent;
  /** 16; repositories 18. */
  iconSize?: number;
  /** A file's or a folder's name: the icon of its type stands in the icon's place. */
  file?: { name: string; folder?: boolean };
  /** A mark (an avatar, a ring): its row is higher. */
  leading?: Snippet;
  children: Snippet;
  /** A second line, in `tone`; a snippet gives parts of it a tone of their own. */
  detail?: string | Snippet;
  tone?: Tone | 'faint';
  /** The keys that do the same: "Ctrl F". */
  keys?: string;
  /** It leads to a next step. */
  more?: boolean;
  /** What it stands for has unsaved edits: a dot at its end, which its name says too. */
  unsaved?: boolean;
  danger?: boolean;
  disabled?: boolean;
  /** Off, with the reason: it stays reachable and says it. */
  why?: string;
  /** More about the row, in a tooltip (where it saves). */
  tip?: string;
  /** Shown as off, though it still acts: it leads to where it is switched on. */
  dim?: boolean;
  busy?: boolean;
  /**
   * What the row stands for is at work elsewhere ("Signing in"): a 12 px spinner before its second
   * line. Unlike `busy` the row stays usable: it leads there.
   */
  working?: boolean;
  /** `user`: whether the user's own pointer or key chose it (a click a store may take). */
  onselect: (event: Event, user: UserEvent) => void;
}

export interface MenuPicksProps {
  value?: string | null;
  /** Names the group where no `Menu.Label` stands before it. */
  label?: string;
  onchange?: (value: string) => void;
  children: Snippet;
}

export interface MenuPickProps extends Omit<MenuItemProps, 'keys' | 'more' | 'danger' | 'onselect'> {
  value: string;
  mark?: MarkState;
  /** What the mark means here, where that is not its usual name. */
  markLabel?: string;
  /** Also when the current one is picked again. */
  onselect?: () => void;
  /** The pick leaves the menu open: what stands under the picks changes with it. */
  stay?: boolean;
  /** The second line stands beside the name, on the row's one line (30 high): it is cut first. */
  beside?: boolean;
  /** Its icon in the calm amber, its words not: a setting that never asks (Bypass). */
  iconAttention?: boolean;
}

export interface MenuToggleProps extends Omit<MenuItemProps, 'more' | 'danger' | 'onselect'> {
  checked?: boolean;
  onchange?: (on: boolean) => void;
  /** A check while it is on, or a switch at the row's end, on or off ("Ultracode"). */
  look?: 'check' | 'switch';
  /** A switch picked on that cannot be on here: off, with a dot in its thumb; it still acts. */
  held?: boolean;
  /** Its icon in the calm amber, its words not: it leaves a check out (Skip hooks). */
  iconAttention?: boolean;
  /** Switching it leaves the menu open: the switches beside it may be wanted too. */
  stay?: boolean;
}

export interface MenuStepperProps {
  label: string;
  value: string;
  /** The names of its two buttons. */
  less: string;
  more: string;
  onless: () => void;
  onmore: () => void;
  /** The value is a button that puts it back (100 %). */
  reset?: { label: string; onselect: () => void };
  disabled?: boolean;
}

export interface MenuSegmentsProps<V extends string> {
  value: V;
  /** Its name, where no `Menu.Label` stands before it. */
  label?: string;
  /** Short words, one row of them; one with `why` stays in the row, faded, its tooltip says why. */
  items: readonly Pick<Choice<V>, 'value' | 'label' | 'why'>[];
  /** What each one does: its tooltip and its description. No line under the row repeats it. */
  hint?: (value: V) => string;
  /** Why none of them can be had now: the row stays, faded, and each one's tooltip says this. */
  why?: string;
  onchange: (value: V) => void;
}

export interface MenuAddProps {
  onselect: () => void;
  /**
   * The rows above it lead with marks this wide (an account's avatar, a Git profile's ring): its plus
   * stands in the middle of as much room, so its words start where theirs do.
   */
  lead?: 20;
  children: Snippet;
}

interface MenuCardLook {
  /** The picture and the lines beside it. */
  head: Snippet;
  /** What stands under them. */
  children?: Snippet;
  [key: `data-${string}`]: unknown;
}

/** Where a card leads, or (all three left out) nowhere: it only shows. */
export type MenuCardLead =
  | {
      /** Where choosing it goes: "Account settings". */
      label: string;
      /** Its sign, in the corner. */
      icon: IconComponent;
      onselect: () => void;
    }
  | { label?: undefined; icon?: undefined; onselect?: undefined };

export type MenuCardProps = MenuCardLook & MenuCardLead;

export interface MenuEmptyProps {
  /** "Nothing to choose" */
  text?: string;
}

export interface MenuFailedProps {
  text: string;
  onretry: () => void;
}

export interface PopoverRootProps {
  open?: boolean;
  children: Snippet;
}

export interface PopoverTriggerProps extends MenuTriggerProps {
  /** ArrowDown opens it (by default); false where the arrows move along a list it stands in. */
  arrows?: boolean;
}

export interface PopoverContentProps extends Omit<HTMLAttributes<HTMLDivElement>, 'title' | 'children'> {
  /** Px, or as wide as what it hangs from. */
  width?: number | 'anchor';
  pad?: 'list' | 'info';
  side?: Side;
  align?: Align;
  offset?: number;
  alignOffset?: number;
  label: string;
  /** `none`: the focus stays where it is (a field outside that the rows belong to). */
  initialFocus?: 'first' | 'none';
  /** What it hangs from, where that is not the trigger. It only places it, unless it is `keep`. */
  anchor?: HTMLElement | null;
  /** The box it opens beside instead of its trigger's (the icon editor, by its pencil). */
  over?: () => DOMRect;
  /** What it stays inside (a tab's view, under the tab strip); null: the window. */
  boundary?: Element | null;
  /**
   * What a press does not close it from: the field its rows belong to (with `initialFocus="none"`
   * that is the anchor), or a button that opens and closes it and is not its trigger.
   */
  keep?: HTMLElement | null;
  /** Escape closes it: what the caller makes of that (the icon editor: Cancel, where a press outside is Done). */
  onescape?: () => void;
  ref?: HTMLElement | null;
  children: Snippet;
}

export interface PopoverHeadProps {
  title: string;
  /** The way back to the step before. */
  onback?: () => void;
  right?: Snippet;
}

export interface PopoverActionProps extends Omit<
  PressableProps,
  'children' | 'class' | 'inset' | 'title' | 'pressed'
> {
  label: string;
  icon?: IconComponent;
  /** What it is set to, at its end in the text's colour (a filter's "Kim"); '' or none: nothing. */
  value?: string;
  /** The chevron of a next step while nothing is set: it opens a popover of its own beside it. */
  more?: boolean;
  /** With `more`: how many that step holds, muted before its chevron ("Tags  12 ›"). */
  count?: string;
  /** A toggle: on or off, its switch at its end (`aria-pressed`). */
  on?: boolean;
  /** A × at its end while it is set, lit with the row, that takes that out: its name, its click, its marks. */
  clear?: { label: string; onclick: () => void } & { [mark: `data-${string}`]: string | true | undefined };
}

// ---- Pick lists ----

export interface PickListProps extends Omit<HTMLAttributes<HTMLDivElement>, 'title' | 'children'> {
  /** What is typed. */
  value?: string;
  label: string;
  /** `none`: no row is highlighted until an arrow asks for one, Enter stays the field's. */
  highlight?: 'first' | 'none';
  /** For a field outside the list: it takes `{@attach control.field}`. */
  control?: PickControl;
  /**
   * The value of the row that is the choice now (its check at the right): it is lit and in sight when
   * the list opens, and again while nothing is typed.
   */
  current?: string | null;
  children: Snippet;
}

export interface PickFieldProps extends Omit<HTMLInputAttributes, 'size' | 'title' | 'type' | 'value'> {
  ref?: HTMLInputElement | null;
  placeholder: string;
  /** `bar`: the first row of a dialog (Search). */
  size?: 'pop' | 'bar';
  /** The rows' place for their icons, px (`SearchFieldProps.lead`): 20 where they have marks or avatars. */
  lead?: 16 | 20;
  toggles?: Snippet;
  busy?: boolean;
}

export interface PickListBodyProps extends Omit<HTMLAttributes<HTMLDivElement>, 'title' | 'children'> {
  /** It scrolls from this height, px (`listPx`; nine rows if not given); null: as high as there is room. */
  max?: number | null;
  /** In a dialog, which has no padding of its own (Search). */
  inset?: boolean;
  children: Snippet;
  /**
   * The rows that add (`PickList.Add`), under the rows: they stay in view while the rows scroll, on
   * the panel's own ground.
   */
  adds?: Snippet;
}

export interface PickGroupProps {
  label: string;
  right?: Snippet;
  children: Snippet;
}

export interface PickItemProps {
  value: string;
  label: string;
  /** The parts of the label that match what is typed, [start, end): in weight 600. */
  match?: readonly (readonly [number, number])[];
  /** After the label, faint: an argument, an engine. */
  hint?: string;
  /** After the label, muted: a branch, a description. */
  detail?: string;
  /** After the label, faint: a folder. */
  path?: string;
  /**
   * A second line: a text, a text in parts that look apart (what a search found in it, marked), or
   * a snippet whose text is a CutText.
   */
  sub?: string | readonly CutPart[] | Snippet;
  icon?: IconComponent;
  /** 16; 18 in the + menu's first step. */
  iconSize?: number;
  /** A file's or a folder's name: the icon of its type stands in the icon's place. */
  file?: { name: string; folder?: boolean };
  leading?: Snippet;
  right?: Snippet;
  /** It leads to a next step. */
  more?: boolean;
  /** It is no match ("Show more"). */
  muted?: boolean;
  /** The label is code, a query or a pattern: in the mono face. */
  mono?: boolean;
  disabled?: boolean;
  /** One of several picks: a box at its start, checked or not (`aria-checked`). */
  checked?: boolean;
  /** A switch it turns on and off: drawn at its end as a menu's row has it (`aria-checked`). */
  on?: boolean;
  /** The id of what says more of the row: why the rows could not be read, for Try again. */
  describedby?: string;
  onselect: () => void;
}

export interface PickEmptyProps {
  text?: string;
  /** Nothing matches, though rows of another kind stand there; without it, while there are none. */
  shown?: boolean;
}

export interface PickFailedProps {
  /** Must differ from the rows' values and from that of another failure in the list. */
  value?: string;
  text: string;
  onretry: () => void;
}

export interface PickAddProps {
  /** Must differ from the rows' values. */
  value?: string;
  label: string;
  disabled?: boolean;
  /** Why it is disabled: its tooltip. */
  why?: string;
  /** What it makes, where a plus does not say it (rows that make one thing in different ways). */
  icon?: IconComponent;
  /**
   * The rows above it lead with marks this wide (a project's square): its icon stands in the middle
   * of as much room, so its words start where theirs do.
   */
  lead?: 20;
  onselect: () => void;
}

// ---- Dialogs and the window ----

/** What asked an overlay to close: Esc, a click outside it, or a button of its own. */
export type CloseReason = 'esc' | 'outside' | 'button';

export interface DialogProps extends Omit<HTMLAttributes<HTMLDivElement>, 'title' | 'children' | 'onclose'> {
  /** May be bound; only the parent changes it, when `onclose` asks. */
  open: boolean;
  title: string;
  /** One line under the title: what it is about, or what it asks; a snippet where a part of it acts. */
  description?: string | Snippet;
  /**
   * 420 a question, 434 the icon editor, 480 a form (the default), 560 a list, 640 what is read,
   * 720 two panes, 820 a terminal; px.
   */
  size?: 'sm' | 'md' | 'lg' | 'xl' | 'icon' | 'wide' | 'terminal';
  /** An alert: a click outside does nothing. */
  kind?: 'dialog' | 'alert';
  /** `top`: 96 px under the window's edge, without a title of its own (Search). */
  placement?: 'centre' | 'top';
  /**
   * Centred when it opens, then its top stays where it is while its content grows or shrinks (an
   * error under a field comes and goes, another kind of a form); it rises only as far as content
   * that no longer fits under it needs, and stays there. A new `size` centres it again.
   */
  steady?: boolean;
  /**
   * The first control of the content; the safe button (`data-safe`, else the footer's first), also
   * where the content has no control; or the footer's last.
   */
  initialFocus?: 'first' | 'safe' | 'primary';
  /** Nothing closes it. */
  busy?: boolean;
  /** How long the action must be on screen before it takes a click, ms. */
  settleMs?: number;
  /**
   * What the action applies to (a list that arrives or changes while it is open): a new value is a
   * new question, and the action settles again before it takes a click. Null: nothing to apply to
   * yet, the action is held.
   */
  settleOn?: string | null;
  /** What it holds under its title; a band has none. */
  children?: Snippet;
  /**
   * A band instead of a card: this sign, the title with its line under it, and the buttons, all in one
   * row 576 px wide, with no close mark (Esc and Cancel close it) and no room for more. Only a short
   * question that its title and line say whole is one (the opt-in to Bypass).
   */
  sign?: Snippet;
  /**
   * Cancel, then the action. An action that waits for something has its `why`, its own tooltip (the
   * foot says nothing of it); one that Enter presses has the hint "Enter".
   */
  actions?: Snippet<[Gate]>;
  /** A control of its own at the footer's left (a check, Copy); never words about the action. */
  aside?: Snippet;
  onclose: (reason: CloseReason) => void;
  /**
   * Asked as it closes: false where the caller gives the focus to what it opened; otherwise the focus
   * goes back to where it was.
   */
  focusBack?: () => boolean;
}

export interface ConfirmDialogProps {
  /** May be bound; only the parent changes it, on `oncancel` or after `onconfirm`. */
  open: boolean;
  title: string;
  text?: string;
  confirm: { label: string; danger?: boolean; busy?: boolean; why?: string };
  cancelLabel?: string;
  settleMs?: number;
  onconfirm: (event: UserEvent) => void;
  oncancel: () => void;
  children?: Snippet;
}

/** One of the media a `MediaViewer` goes through. */
export interface MediaViewerItem {
  key: string;
  /** What it is: its name in the strip and over it. */
  label: string;
}

export interface MediaViewerProps {
  open: boolean;
  /** What all of them are ("Images of the chat"). */
  label: string;
  items: readonly MediaViewerItem[];
  /** The one shown, an index of `items`. */
  at: number;
  /** Its address; null while it is found. */
  src: string | null;
  /** Why there is none. */
  failed?: string | undefined;
  /**
   * Over what: the nearest positioned parent (`area`, a chat's column), or the whole window. In an
   * area a click elsewhere in the app closes it and goes on to what it pressed.
   */
  scope?: 'area' | 'window';
  onchange: (at: number) => void;
  onclose: () => void;
  /** A small picture of one in the strip, which is shown while there are several. */
  thumb?: Snippet<[MediaViewerItem]>;
  /** What can be done with the one shown: icon buttons beside the close mark. */
  actions?: Snippet;
}

export interface WindowProps extends Omit<HTMLAttributes<HTMLDivElement>, 'title' | 'children' | 'onclose'> {
  /** May be bound; only the parent changes it, when `onclose` asks. */
  open: boolean;
  title: string;
  label: string;
  /** The name of its close button, in the sentence case of the app ("Close settings"); else "Close". */
  closeLabel?: string;
  nav: Snippet;
  /** The menu's width, px; else its own. */
  navWidth?: number;
  /** Between the menu and the page: what moves the menu's edge. */
  navEdge?: Snippet;
  children: Snippet;
  onclose: (reason: CloseReason) => void;
}

// ---- Cards and rows ----

type Plain = Omit<HTMLAttributes<HTMLElement>, 'title' | 'children' | 'onclick' | 'class'> & {
  class?: string;
};

export interface CardListProps extends Plain {
  label?: string;
  /** Strong in panels and the Inbox, plain in settings (as drawn). */
  labelTone?: 'strong' | 'plain';
  /** Right of the label: a ghost small button. */
  action?: Snippet;
  /** Right of the label: the head of a column ("tokens"). */
  hint?: string;
  /** Beside the label, quieter: what it holds in figures ("6 · +114 −10"). */
  beside?: Snippet;
  /** Under the label: a line about all of it. */
  note?: Snippet;
  /** The label folds the card away. */
  fold?: boolean;
  open?: boolean;
  onfold?: (open: boolean) => void;
  mark?: MarkState;
  /** The rows are read again: they stay, and the label row has a spinner. */
  busy?: boolean;
  /**
   * It fills the height it is given, down to its head and this much of its rows, px (all of them
   * where they take less): its rows scroll in the card's child marked `data-fill`.
   */
  fill?: number;
  /**
   * It is a section (`group-section`): its head inside it, over its rows, on the island's ground, a
   * line between it and a section before it. By default where it stands in a panel's body with
   * sections (`PanelBody` `sections`).
   */
  section?: boolean;
  density?: 'panel' | 'page' | 'settings';
  children: Snippet;
}

export interface SettingRowProps extends Plain {
  label: string;
  /**
   * What the name's tooltip says, when that is more than the name. Its line breaks are kept: the
   * caller makes it of visible text (`visibleLine`), one line per part.
   */
  tip?: string;
  /** `error`: the name is a reason, and wraps instead of being cut. */
  tone?: Tone | 'faint';
  /** The name of what was taken out. */
  struck?: boolean;
  detail?: string | Snippet;
  detailTone?: Tone;
  /** Its two lines close together, as a host of a Git profile has them. */
  tight?: boolean;
  icon?: IconComponent;
  leading?: Snippet;
  value?: string;
  mono?: boolean;
  /** The name is a path: cut, it gives way at its start, where it says least ("…/docs/ai"). */
  path?: boolean;
  disabled?: boolean;
  why?: string;
  onclick?: (event: MouseEvent) => void;
  /** The controls, in a row without `onclick`; one without a name of its own is called as the row. */
  children?: Snippet;
}

export interface ItemRowProps extends Plain {
  size?: 'two' | 'one' | 'compact' | 'popover';
  mark?: MarkState;
  icon?: IconComponent;
  iconSize?: number;
  /** A file's or a folder's name: the icon of its type stands in the icon's place. */
  file?: { name: string; folder?: boolean };
  leading?: Snippet;
  title: string | Snippet;
  mono?: boolean;
  /** Where it comes from, after the title. */
  source?: string;
  detail?: string | Snippet;
  detailTone?: Tone;
  /** The lines the second line may take before it is cut (a result's description: 2). */
  detailLines?: 1 | 2;
  value?: string;
  /** A faint word about the value (an agent's tokens beside its time): under it in a row of two lines, after it in one. */
  valueNote?: string;
  status?: { text: string; tone: Tone };
  /** Marks at the right; controls only in a row without `onclick`. */
  trailing?: Snippet;
  chevron?: 'right' | 'down';
  selected?: boolean;
  /** Children hang off it (`KidList`). */
  hasKids?: boolean;
  /** One of a `RadioGroup`, which has to be around it: the value it stands for. */
  option?: string;
  disabled?: boolean;
  why?: string;
  busy?: boolean;
  onclick?: (event: MouseEvent) => void;
}

export interface KidRowProps extends Plain {
  mark?: MarkState;
  title: string | Snippet;
  value?: string;
  /** 1 hangs off the card's row, 2 off a kid, … */
  level?: number;
  /** For each level above its own: that line goes on below. */
  bars?: readonly boolean[];
  /** The last of its level. */
  last?: boolean;
  hasKids?: boolean;
  selected?: boolean;
  disabled?: boolean;
  onclick?: (event: MouseEvent) => void;
}

export interface TreeLinesProps {
  level: number;
  bars: readonly boolean[];
  last: boolean;
}

export interface KidListProps extends Plain {
  children: Snippet;
}

export interface DetailRowProps extends Plain {
  children: Snippet;
}

export interface KeyValueRowProps extends Plain {
  name: string;
  value?: string;
  mono?: boolean;
  tone?: Tone;
  /** `settings`: a row of a card in Settings, as high and as wide as a `SettingRow`. */
  density?: 'panel' | 'settings';
  children?: Snippet;
}

export interface BarRowProps extends Plain {
  name: string;
  /** Where it comes from, muted after its name ("project", "plugin issue-kit"). */
  source?: string | null;
  /** Null: no bar. */
  percent: number | null;
  value: string;
  tone?: 'muted' | 'attention';
  /** The tooltip of the row. */
  title?: string;
  /** The row opens a page of what it names: it is pressed, with a chevron at its end. */
  onclick?: () => void;
  /** With `onclick`, the row opens its detail under it instead: no chevron, lit while open. */
  expanded?: boolean;
}

export interface FileRowProps extends Plain {
  status: FileStatus;
  /** Where a renamed or copied file came from. */
  from?: string;
  name: string;
  path?: string;
  added?: number | null;
  removed?: number | null;
  binary?: boolean;
  selected?: boolean;
  /** A row of a grid whose rows are selected (`role="row"`, `aria-selected`); its container is the `grid`. */
  grid?: boolean;
  /** In a grid, the row's name for a screen reader: "session.rs, crates/runtime/src, modified, 42 added". */
  label?: string;
  /** -1 in a list whose rows are reached with the arrows. */
  tab?: number;
  action?: { label: string; icon: IconComponent; busy?: boolean; why?: string; onclick: () => void };
  /** More actions before `action` (Edit), shown on the row pointed at or that the keys are on. */
  extra?: FileRowProps['action'] | readonly NonNullable<FileRowProps['action']>[];
  /** 28 px high, as a tree's rows, instead of 36: a list of files with no actions of its own. */
  compact?: boolean;
  onclick: (event: MouseEvent) => void;
}

export interface LogRowProps extends Plain {
  time: string;
  kind: string;
  text: string | Snippet;
  tone?: Tone;
}

export interface AddRowProps extends Plain {
  label: string;
  /**
   * The width of the place its plus is centred in, px: 18 as a setting's icon, 26 under rows that lead
   * with a mark that wide (a host's logo), so its plus stands in their column and its words where
   * theirs start.
   */
  lead?: 18 | 26;
  busy?: boolean;
  disabled?: boolean;
  why?: string;
  onclick: () => void;
}

export interface NavRowProps extends Plain {
  icon?: IconComponent;
  /** 16; 15 in the settings menu. */
  iconSize?: number;
  mark?: MarkState;
  leading?: Snippet;
  label: string;
  trailing?: Snippet;
  /** The keys that go there: "Ctrl K". */
  keys?: string;
  /** Only the Inbox counts. */
  count?: number;
  /** It is the place on screen; a row that says so at all (false too) is chosen on the press. */
  selected?: boolean;
  /** Px from the row's left edge to its first thing. */
  indent?: number;
  tone?: 'fg' | 'muted' | 'faint' | 'error';
  /** In a box's corners: its radius less the inset there, as the place says (`nested`). */
  corner?: 'nested';
  why?: string;
  onclick: (event: MouseEvent) => void;
}

export interface PageRowProps extends Omit<PressableProps, 'children' | 'class' | 'title'> {
  icon: IconComponent;
  label: string;
  /** What the page holds, in one muted line. */
  detail?: string;
  /** How full what the page is about is: a meter across the row under the words. */
  meter?: { value: number; tone?: 'muted' | 'attention' } | null;
  /** A figure at the row's end ("21%", "3 problems"). */
  value?: string;
  valueTone?: Tone;
  mark?: MarkState;
  class?: string;
}

export interface MasterRowProps extends Omit<NavRowProps, 'indent' | 'keys' | 'count' | 'corner'> {
  detail?: string;
  /** The last row, which adds one. */
  add?: boolean;
  busy?: boolean;
  /** In the list that opens where the page is too narrow for both: a menu's row, checked if chosen. */
  menu?: boolean;
  /** With `menu` and `add`: a line over it, between it and the rows before it (none where it is alone). */
  line?: boolean;
  /**
   * With `add`: how wide its plus's place is, px, the rows' pictures' (by default their icons', 20,
   * in a menu 16), so its words start where theirs do.
   */
  lead?: number;
}

export interface TreeRowProps extends Plain {
  depth: number;
  kind: 'folder' | 'file';
  open?: boolean;
  name: string;
  status?: FileStatus | null;
  /** The name in the row's own colour: in a list of changes the letter alone says what changed. */
  plain?: boolean;
  /**
   * It reaches from one edge of its card to the other, as a list's row in a card does: no corners of
   * its own (the card rounds it where it meets the card's), what ends it as far in as a list's counts.
   */
  flush?: boolean;
  /**
   * How far in its chevron and what ends it stand, px: 8; 10 where its rows stand 6 into an island
   * of 14, 6 round at the list's end (no rounder than its 14 less 6; the Files panel), so they stay on its lines.
   */
  inset?: 8 | 10;
  selected?: boolean;
  /** It has the tree's focus, where that is not the document's. */
  focused?: boolean;
  ignored?: boolean;
  /** Unsaved edits. */
  dirty?: boolean;
  icon?: IconComponent;
  /** Its children are read. */
  busy?: boolean;
  /**
   * A drag over the tree: `target` is the folder a drop goes into (ringed), `inside` a row in it
   * (tinted), `moving` a row that is dragged (dimmed).
   */
  drop?: 'target' | 'inside' | 'moving' | null;
  /** The name box, in place of the name. */
  edit?: Snippet;
  trailing?: Snippet;
  onclick: (event: MouseEvent) => void;
}

// ---- Panels, pages, bars ----

export interface PanelBodyProps extends Plain {
  ref?: HTMLElement | null;
  /** Its labelled groups of rows are sections (`CardList`), 6 px from its sides, a line between two. */
  sections?: boolean;
  children: Snippet;
}

export interface PageBodyProps extends Omit<PanelBodyProps, 'sections'> {
  /** Of its column, px. */
  width: number;
}

export interface StickyFootProps extends Plain {
  /**
   * Its pane is too short to keep it: it stands in the flow and scrolls with the rest, on no ground of
   * its own (under glass the pane's frost painted there would stand out of place, a band).
   */
  flow?: boolean;
  children: Snippet;
}

export interface BarProps extends Plain {
  inset: 'chat' | 'file' | 'panel' | 'browser' | 'transcript' | 'tools';
  /**
   * What is seen ends 16 px from its right edge: a chip's edge or a word. Where a ghost icon ends it
   * (`data-icon-button="ghost"`, or a group of them marked `data-bar-icons`), or a ghost with words
   * marked `data-bar-end`, that button stands in its island's corner, 6 px from its end as from its
   * top: 32 high (`size="lg"`) and the island's 14 less those 6 round (`corner="nested"`).
   */
  ends?: boolean;
  /**
   * A 1 px line at its foot outside a pane too (the merge tool's, a file's in Git's centre, the
   * browser's): every head in a pane (`data-pane`) has it anyway.
   */
  line?: boolean;
  /**
   * It stands over its pane's scroller, which runs to the pane's top and keeps the head's height free
   * there (`--head-room`): opaque at rest, frost while something scrolled under it.
   */
  over?: boolean;
  gap?: number;
  title?: string;
  subtitle?: string;
  children?: Snippet;
}

export interface CrumbsProps extends Plain {
  children: Snippet;
}

/** What goes to its button where it is a link, to its words where it is not. */
export interface CrumbProps extends Root {
  ref?: HTMLButtonElement | null;
  /**
   * The separator before it, none before the first step: `/` between a view and what it shows
   * ("Context / Loaded"), `›` between the steps of a path ("crates › runtime").
   */
  sep?: '/' | '›';
  /** Its name, cut at its end where the row is short of room. */
  text: string;
  /**
   * The step a path ends on: plain words in the text's colour, a link in it and bold (Git's branch).
   * Else quiet.
   */
  current?: boolean;
  /** Before its name: a worktree's sign. */
  icon?: IconComponent;
  /** It opens a picker, whose trigger's props it takes: a chevron after its name. */
  chevron?: boolean;
  /** Its icon alone, short of room, without its chevron: its name is its label's and its tooltip's. */
  bare?: boolean;
}

export interface TabsProps<V extends string> extends Root {
  value?: V;
  label: string;
  items: readonly Choice<V>[];
  /**
   * What they stand over, so that the first tab's words start where its content does: a panel's
   * (16 px in, as its bar's title), or a dialog's (20 px in, the row reaching the dialog's edges).
   */
  inset?: 'panel' | 'dialog';
  /** The id of what they switch. */
  controls?: string;
  onchange?: (value: V) => void;
}

export interface ColumnHeadsProps extends Root {
  /** The table's columns (`ColumnWidths`). */
  columns: ColumnWidths;
  /** Each column's name, in the order they stand. */
  heads: readonly { id: string; label: string; class?: string }[];
  /** More in a column's head, after its name. */
  cell?: Snippet<[id: string]>;
  /**
   * A table's head drawn as one: lines along its top and foot, a rule at the right edge of every
   * column but the last. Its look only.
   */
  ruled?: boolean;
}

export interface ColumnEdgesProps extends Root {
  /** The table's columns (`ColumnWidths`). */
  columns: ColumnWidths;
  /** Each column's name, in the order they stand, as ColumnHeads takes them: it names an edge. */
  heads: readonly { id: string; label: string; class?: string }[];
  /**
   * Its edges take the keys (a Tab stop each); false: the pointer's only, where a head row over the
   * table has the same edges for the keys.
   */
  keys?: boolean;
}

export interface ResizeHandleProps extends Omit<Plain, 'onchange'> {
  axis: 'x' | 'y';
  value: number;
  min: number;
  max: number;
  default: number;
  label: string;
  /** The part it sizes stands after it: dragging towards the start makes it larger. */
  reverse?: boolean;
  /** How far an arrow moves it, px: 16, or a row of what it sizes where that goes in whole rows. */
  step?: number;
  onchange?: (value: number) => void;
  /** After a drag, a key or a double click that changed it: the value to keep. */
  onend?: (value: number) => void;
  /**
   * A double click, in place of going to `default`: the part takes the size its view gives it again,
   * though that is more than the room it has now.
   */
  onreset?: () => void;
  /** On the frame between two islands: its line in the frame's own tone, seen on its drawing. */
  frame?: boolean;
}

export interface IslandProps extends Plain {
  /** The view's main island: the terminal, open, stands in its foot and its content ends over it. */
  main?: boolean;
  /** Its foot is a page's native view with nothing of its own under it: square corners there. */
  native?: boolean;
  /**
   * A part of its view may stand beside it as an island of its own (IslandSide); fixed from the
   * start.
   */
  split?: boolean;
  /** Its view is on screen: a main island split says where its own sheet stands (`islands`). */
  shown?: boolean;
  children: Snippet;
}

export interface IslandSideProps extends Plain {
  /** The side of the view's island it stands on. */
  at?: 'start' | 'end';
  /** The least room the view's island keeps beside it, px. */
  rest: number;
  /** Its width, given the most the room leaves it (`paneSide` in shell/PaneEdge). */
  width: (max: number) => number;
  edge: SideEdge;
  children: Snippet;
}

export interface IslandGapProps extends Omit<ResizeHandleProps, 'class' | 'onkeydown'> {
  class?: string;
  /** The keys that reach the frame from its edge (Esc of what it sizes). */
  onkeydown?: (event: KeyboardEvent) => void;
}

// ---- States and messages ----

export interface LoadingStateProps extends Plain {
  /** `page`, `panel`: in the middle of its room; `row`: at the start of its line. */
  scale?: 'page' | 'panel' | 'row';
  /** Only where the room it stands in does not say what comes. */
  text?: string | Snippet;
  /** False: it repeats a state beside it that is told already, so it is no live region. */
  live?: boolean;
  /** Ms before it shows (`LATE_MS`); 0 where it takes the place of what showed (`GRACE_MS` passed). */
  after?: number;
}

/** What stays while the next is on its way (`Steady`). */
export interface SteadyProps<T> extends Plain {
  /** A `Held` or a `Latest` (hold.svelte.ts). */
  of: SteadyOf<T>;
  /**
   * Of its spinner, LoadingState's: `page`, `panel` in the middle of its box; `row` a line in place of
   * what showed, its box sized by what it holds.
   */
  scale?: 'page' | 'panel' | 'row';
  /**
   * Past `GRACE_MS` it hides what showed and stands its spinner in its place (default). False where
   * what it shows is an island with a frame of its own: the view does so in that island from `late`,
   * so the frame stays; and while the same thing is read again (a new version of it), which keeps it.
   */
  hides?: boolean;
  /** Bound: what showed waited past `GRACE_MS` for the next and gave way to the spinner. */
  late?: boolean;
  /** What shows, given the value that shows. */
  children: Snippet<[T]>;
}

/** What shows until a view switched to has something to show (`Handover`). */
export interface HandoverProps<T> extends Plain {
  /** Which view shows: another key is another view, made unseen behind the one that shows. */
  key: string;
  /** What the view is made of: given to the view of the same key as it changes, kept by one that goes. */
  value: T;
  /** The view of a value. */
  children: Snippet<[T]>;
  /** The classes of each view's box (`flex min-h-0 min-w-0 flex-1 flex-col`). */
  layer?: string;
}

export interface StateViewProps extends Plain {
  scale?: 'page' | 'panel' | 'row';
  title?: string;
  text?: string | Snippet;
  /** The raw message, unfolded on request. */
  details?: string;
  actions?: readonly { label: string; busy?: boolean; why?: string; onclick: () => void }[];
  /** False: it repeats a state beside it that is told already, so it is no live region. */
  live?: boolean;
  /** A row in a narrow column: its words wrap, never cut, and its actions go under them. */
  wrap?: boolean;
}

export interface NoticeProps extends Plain {
  icon: IconComponent;
  tone?: Tone;
  action?: { label: string; busy?: boolean; onclick: () => void };
  /** Several actions: small buttons. */
  actions?: Snippet;
  onclose?: () => void;
  role?: 'status' | 'alert';
  children: Snippet;
}

export interface NoticeCardProps extends Omit<NoticeProps, 'actions' | 'role'> {
  onclose: () => void;
  /** On the frame (the side bar's foot): a piece of the sheet, in its tone, not a darker card. */
  ground?: boolean;
}

export interface StripProps extends Plain {
  icon: IconComponent;
  tone?: Tone;
  role?: 'status' | 'alert' | 'alertdialog';
  actions?: Snippet;
  onclose?: () => void;
  /** The close button's name where strips of a kind stand together (its tooltip stays "Close"). */
  closeLabel?: string;
  /**
   * It is a band of an island of its own (the app's problems, over the row of islands): on the
   * islands' tone, a line only between two of them. Else a card's tone over a view.
   */
  band?: boolean;
  children: Snippet;
}

export interface QuestionStripProps extends Omit<StripProps, 'role' | 'actions'> {
  /** Not given: nothing to remember. */
  remember?: boolean;
  settleMs?: number;
  /** 0 to 1: a hairline at the bottom. */
  progress?: number | null;
  actions: Snippet<[Gate]>;
}

export interface StatusCardProps extends Plain {
  /** Its mark; without one it runs, and a spinner stands there. */
  icon?: IconComponent;
  tone?: Tone;
  role?: 'status' | 'alert';
  /** What it is about, in one line. */
  title: string;
  /** Quieter words under the title. */
  children?: Snippet;
  /** At the end of the quieter line: how far it is ("87%"). */
  figure?: string;
  /** 0 to 100: a bar under the words; null: none. */
  progress?: number | null;
  /** The bar's name for a screen reader. */
  progressLabel?: string;
  /** Small buttons under the words. */
  actions?: Snippet;
  /** The mark at its corner: it closes the card, or stops what runs (`closeLabel`). */
  onclose?: () => void;
  /** Its name and tooltip; "Close" when not given. */
  closeLabel?: string;
  /** It cannot be pressed now (what runs cannot be stopped, or is stopping). */
  closeOff?: boolean;
  /** It stands among the notices (the app's update), not over a view: a toast's look, as theirs. */
  notice?: boolean;
  /** On the frame (the side bar's foot): a piece of the sheet, in its tone, not a darker card. */
  ground?: boolean;
}

export interface DecisionFrameProps extends Plain {
  title: string;
  /** A word over the title (a question's header). */
  label?: string;
  context?: string;
  tone?: 'attention' | 'plain';
  /** In the title's row, before the context: the way to the other questions. */
  before?: Snippet;
  /** In the title's row, after the context: the time left. */
  after?: Snippet;
  /** Lines right under the title, 12.5: who asks, why. */
  sub?: Snippet;
  children: Snippet;
  actions: Snippet;
}

export interface DecisionBoxProps extends Plain {
  mono?: boolean;
  /** It scrolls from this height, px. */
  max?: number;
  children: Snippet;
}

// ---- Code and diffs ----

export interface CodeBlockProps extends Plain {
  code: string;
  language?: string;
  /** The code's lines in coloured runs; their text is the code. */
  runs?: readonly (readonly { text: string; cls: string | null }[])[];
}

export type DiffLine =
  | { kind: 'context' | 'add' | 'del'; old: number | null; new: number | null; text: string }
  | { kind: 'hunk' | 'note'; text: string }
  /** `count` unchanged lines from `from` are folded away. */
  | { kind: 'fold'; from: number; count: number; text?: string };

/** A run of a line's text with its syntax token (`keyword`, `string` …; null: plain). */
export interface DiffRun {
  readonly text: string;
  readonly token: string | null;
}

export interface DiffRowProps {
  row: DiffLine;
  /**
   * The numbers drawn: one column of both sides (the new number, a removed line's old one), one
   * side's (a half of a split diff), or none.
   */
  gutter?: 'both' | 'old' | 'new' | 'none';
  /** Picked to be staged: its number cell is filled and the row lit a little. */
  selected?: boolean;
  /** What an action of the view applies to (`aria-current`); it is not drawn. */
  current?: boolean;
  /** The line's text in its syntax colours; without them it is plain. */
  runs?: readonly DiffRun[] | null;
  /**
   * The stretches of a changed line's text that changed from the line it takes the place of
   * (lib/diff/words.ts): on the strong tint, in the text's colour.
   */
  changed?: readonly Span[] | null;
  /**
   * The line is code (its file has a grammar): unchanged, it is in the text's colour as in the editor,
   * not quiet, also before its colours come.
   */
  code?: boolean;
  /** Renders the text of a line (hidden characters shown). */
  text?: Snippet<[string]>;
  onunfold?: () => void;
}

/** One line of a diff as its colours read it (Git's lines are these). */
export interface DiffSyntaxLine {
  /** Its place among all lines. */
  readonly at: number;
  readonly kind: 'context' | 'add' | 'del';
  readonly old: number | null;
  readonly new: number | null;
  readonly text: string;
  /** The file ends here without a line break. */
  readonly noNewline: boolean;
  /** The run of changed lines it is one of; -1 for an unchanged line. */
  readonly block: number;
}

/** The colours of a file's lines, each side read as one text, given as they come. */
export interface DiffPainter {
  readonly path: string;
  /** Reads the lines with `parser` until `job` stops; `ready` after each side it coloured. */
  parse(parser: unknown, job: { stopped: boolean }, ready: () => void): Promise<unknown>;
  /** A line's runs, where it is coloured. */
  runs(line: DiffSyntaxLine): readonly DiffRun[] | null;
}

/** The module of the editor's colours for diffs, which the app loads at its first diff of code. */
export interface DiffSyntax {
  /** The grammar of a file; null: it has none. */
  grammarOf(path: string, lines: readonly DiffSyntaxLine[]): unknown;
  /** A grammar's parser, its chunk loaded; null where it does not load. */
  parserOf(grammar: unknown): Promise<unknown>;
  DiffColours: new (path: string, lines: readonly DiffSyntaxLine[]) => DiffPainter;
}

export interface DiffRowsProps extends Plain {
  rows: readonly DiffLine[];
  label: string;
  /**
   * The file the rows are of: where `syntax` has a grammar for it, they are code in its colours.
   * Without one they are plain.
   */
  path?: string | null;
  /** Loads the colours of code (the app's editor grammars); without it the rows are plain. */
  syntax?: () => Promise<DiffSyntax>;
  gutter?: 'both' | 'none';
  /** So many rows, then "Show all". */
  cap?: number;
  text?: Snippet<[string]>;
  onunfold?: (row: number) => void;
}

export interface CalendarProps {
  /** Months side by side. */
  months?: number;
  /** The first day of the first month shown. */
  shown?: number;
  /** The range drawn: its first and its last day; either side may be open (null). */
  from?: number | null;
  to?: number | null;
  /**
   * The first end of a range that is being picked: the days from it to the one under the pointer
   * or the keys are drawn lighter, until the second end is picked.
   */
  anchor?: number | null;
  /** The last day that can be picked (today); those after it are off. */
  last: number;
  /** The first month that can be shown (‹ stops there); null: any. */
  first?: number | null;
  /** The days drawn paler (no commits that day), and the months. */
  faint?: (day: number) => boolean;
  faintMonth?: (month: number) => boolean;
  /** What a screen reader hears of a day besides its date ("no commits"). */
  dayWords?: (day: number) => string;
  /** The first day of a week, 0 Sunday. */
  weekStart?: number;
  label: string;
  /** A day was clicked, or chosen with Enter or Space (`keys`). */
  onpick: (day: number, keys: boolean) => void;
  /** The day under the pointer or the keys while `anchor` waits; null: none. */
  onpreview?: (day: number | null) => void;
  class?: string;
}
