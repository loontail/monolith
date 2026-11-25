// The design system's primitives (docs/design/redesign/design-system.md 2.10). Nothing outside this
// folder renders a <button> or an <input>, makes a pill, a spinner or a tooltip of its own, or
// imports bits-ui (eslint `monolith/ui-classes` and the rules beside it). Icons: `./icons`.

import TooltipProvider from './TooltipProvider.svelte';

export { default as Button } from './Button.svelte';
export { default as IconButton } from './IconButton.svelte';
export { default as PanelButton } from './PanelButton.svelte';
export { default as Pressable } from './Pressable.svelte';
export { default as Spinner } from './Spinner.svelte';

export { default as Checkbox } from './Checkbox.svelte';
export { default as ChoiceTiles } from './ChoiceTiles.svelte';
export { default as Chips } from './Chips.svelte';
export { default as ColorDots } from './ColorDots.svelte';
export { default as Radio } from './Radio.svelte';
export { default as RadioGroup } from './RadioGroup.svelte';
export { default as Segmented } from './Segmented.svelte';
export { default as Select } from './Select.svelte';
export { default as Slider } from './Slider.svelte';
export { default as Switch } from './Switch.svelte';

export { default as Field } from './Field.svelte';
export { default as FieldToggle } from './FieldToggle.svelte';
export { default as FilePick } from './FilePick.svelte';
export { default as Input } from './Input.svelte';
export { default as SearchField } from './SearchField.svelte';
export { default as Textarea } from './Textarea.svelte';

export { default as Tip } from './Tip.svelte';
export const Tooltip = { Provider: TooltipProvider };

export { default as AccountAvatar } from './AccountAvatar.svelte';
export { default as BrandMark } from './BrandMark.svelte';
export { default as BrowserProfileMark } from './BrowserProfileMark.svelte';
export { default as CountBadge } from './CountBadge.svelte';
export { default as HostBadge } from './HostBadge.svelte';
export { default as ProfileRing } from './ProfileRing.svelte';
export { default as RefPill } from './RefPill.svelte';
export { default as StateMark, markName } from './StateMark.svelte';
export { default as StatusLetter } from './StatusLetter.svelte';

export { default as CodeText } from './CodeText.svelte';
export { default as Divider } from './Divider.svelte';
export { default as Keys } from './Keys.svelte';
export { default as MonoText } from './MonoText.svelte';
export { default as ProgressBar } from './ProgressBar.svelte';
export { default as Skeleton } from './Skeleton.svelte';

export { fullText } from './text';
export type * from './types';
