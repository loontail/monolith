// What the primitives take (docs/design/redesign/design-system.md 2.10). Every component also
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

export type IconComponent = Component<{ size?: number; class?: string }>;
export type Tone = 'fg' | 'muted' | 'attention' | 'ok' | 'error';
export type Side = 'top' | 'bottom' | 'left' | 'right';
/** A mark means one thing (2.1 rule 6). */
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
  variant?: 'primary' | 'quiet' | 'ghost' | 'outline' | 'danger' | 'link';
  size?: 'md' | 'sm' | 'strip' | 'chip';
  /**
   * Before the label. A running button has its spinner there; without an icon or a mark it stands in
   * the chevron's place, or over the words. The width stays.
   */
  icon?: IconComponent;
  leading?: Snippet;
  /** It opens a menu. */
  chevron?: boolean;
  /** The keys that do the same, after the label: "Ctrl Enter". */
  hint?: string;
  full?: boolean;
}

export interface IconButtonProps extends Omit<PressableProps, 'inset' | 'pressed' | 'title' | 'children'> {
  /** Its name, and its tooltip. */
  label: string;
  /** Key caps in the tooltip. */
  keys?: readonly string[];
  icon: IconComponent;
  iconSize?: number;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  variant?: 'ghost' | 'outline' | 'primary';
  /** On: the icon in `fg`, and `aria-pressed`. */
  active?: boolean;
  tip?: Side | false;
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
  onchange?: (on: boolean) => void;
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
  /** With a `preview` the tile is a picture over its name. */
  items: readonly (Choice<V> & { preview?: Snippet })[];
  columns?: 1 | 2 | 3;
  onchange?: (value: V) => void;
}

export interface SegmentedProps<V extends string> extends Root {
  value?: V;
  label: string;
  items: readonly Choice<V>[];
  disabled?: boolean;
  onchange?: (value: V) => void;
}

export interface ChipsProps<V extends string> extends Root {
  value?: V;
  label: string;
  items: readonly Choice<V>[];
  /** `tabs` switch what is shown (`controls` is its id), `radio` picks a value. */
  role?: 'tabs' | 'radio';
  controls?: string;
  onchange?: (value: V) => void;
}

export interface ColorDotsProps extends Root {
  /** #rrggbb */
  value?: string;
  label: string;
  /** Each colour, and its name. */
  items: readonly { value: string; label: string }[];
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
  /** What the menu says when there is nothing to choose. */
  empty?: string;
  /** The button's width in px, where there is room. */
  width?: number;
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
}

// ---- Fields ----

export interface FieldProps extends Root {
  label: string;
  error?: string | null;
  hint?: string;
  /** Gets what the control inside needs: its id, what describes it, and whether it is invalid. */
  children: Snippet<[{ id: string; describedby: string | undefined; invalid: boolean }]>;
}

export interface InputProps extends Omit<HTMLInputAttributes, 'size' | 'title' | 'children' | 'value'> {
  ref?: HTMLInputElement | null;
  value?: string;
  size?: 'md' | 'sm' | 'xs';
  mono?: boolean;
  invalid?: boolean;
  leading?: Snippet;
  trailing?: Snippet;
}

export interface SearchFieldProps extends Omit<
  HTMLInputAttributes,
  'size' | 'title' | 'children' | 'value' | 'type'
> {
  ref?: HTMLInputElement | null;
  value?: string;
  placeholder: string;
  size?: 'md' | 'pop';
  /** `FieldToggle`s: Aa, ab, .* */
  toggles?: Snippet;
  busy?: boolean;
  onclear?: () => void;
}

export interface FieldToggleProps extends RootButton {
  pressed?: boolean;
  label: string;
  /** What it shows: "Aa". */
  text: string;
  keys?: readonly string[];
  onchange?: (pressed: boolean) => void;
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
  keys?: readonly string[];
  side?: Side;
  /** No tooltip for now. */
  off?: boolean;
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
  size?: 16 | 18 | 20 | 22 | 26 | 28 | 34 | 44;
  /** Without it the avatar is decoration: the name stands beside it. */
  label?: string;
}

export interface ProfileRingProps extends Root {
  initials: string;
  color: string;
  size?: 18 | 20 | 22 | 24 | 28 | 44;
  label?: string;
}

export interface BrowserProfileMarkProps extends Root {
  /** The profile's name: its first letter is drawn. */
  label: string;
  color: string;
  size?: 18 | 20 | 24;
  /** Its name does not stand beside it: the mark says it. */
  alone?: boolean;
}

export interface HostBadgeProps extends Root {
  letter: string;
  size?: 26 | 32;
  label?: string;
}

export interface CountBadgeProps extends Root {
  value: number;
  label: string;
}

export interface RefPillProps extends Root {
  kind: 'head' | 'local' | 'remote' | 'tag' | 'worktree';
  name: string;
}

/** Git's letters: modified, type changed, added, deleted, renamed, copied, untracked, conflict. */
export type FileStatus = 'M' | 'T' | 'A' | 'D' | 'R' | 'C' | '?' | '!';

export interface StatusLetterProps extends Root {
  status: FileStatus;
  /** Where a renamed or copied file came from, and its name now: the tooltip and the description. */
  from?: string;
  to?: string;
}

export interface KeysProps extends Root {
  keys: readonly string[];
  look?: 'caps' | 'plain';
}

export interface ProgressBarProps extends Root {
  /** 0 to 100. */
  value: number;
  /** When not given: `muted`, and `attention` from 80. */
  tone?: 'muted' | 'attention';
  width?: 46 | 110 | 120 | 'full';
  label: string;
}

export interface DividerProps extends Root {
  vertical?: boolean;
  label?: string;
}

export interface BrandMarkProps {
  size?: number;
  class?: string;
}

// ---- Text ----

export interface CodeTextProps extends Root {
  children: Snippet;
}

export interface MonoTextProps extends Root {
  text: string;
  /** Cut from the left: the end of a path says most. */
  path?: boolean;
}

export interface SkeletonProps extends Root {
  lines: number;
  /** What is loading, for screen readers. */
  label: string;
}
