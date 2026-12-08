// The design system's primitives. Nothing outside this
// folder renders a <button> or an <input>, makes a pill, a spinner or a tooltip of its own, or
// imports bits-ui (eslint `monolith/ui-classes` and the rules beside it). Icons: `./icons`.

import TooltipProvider from './TooltipProvider.svelte';

export { default as Button } from './Button.svelte';
export { default as CopyButton } from './CopyButton.svelte';
export { default as IconButton } from './IconButton.svelte';
export { default as PanelButton } from './PanelButton.svelte';
export { default as Plate } from './Plate.svelte';
export { default as Pressable } from './Pressable.svelte';
export { default as Spinner } from './Spinner.svelte';
export { default as SplitButton } from './SplitButton.svelte';

export { default as Calendar } from './Calendar.svelte';
export { default as Checkbox } from './Checkbox.svelte';
export { default as ChoiceTiles } from './ChoiceTiles.svelte';
export { default as ChipButton } from './ChipButton.svelte';
export { default as Chips } from './Chips.svelte';
export { default as ChipToggle } from './ChipToggle.svelte';
export { default as ColorDots } from './ColorDots.svelte';
export { default as GlyphTiles } from './GlyphTiles.svelte';
export { default as Radio } from './Radio.svelte';
export { default as RadioGroup } from './RadioGroup.svelte';
export { default as Segmented } from './Segmented.svelte';
export { default as Select } from './Select.svelte';
export { default as Slider } from './Slider.svelte';
export { default as Switch } from './Switch.svelte';
export { default as Timeline } from './Timeline.svelte';

export { default as Field } from './Field.svelte';
export { default as FieldToggle } from './FieldToggle.svelte';
export { default as FilePick } from './FilePick.svelte';
export { default as FolderField } from './FolderField.svelte';
export { default as InlineInput } from './InlineInput.svelte';
export { default as Input } from './Input.svelte';
export { default as SearchField } from './SearchField.svelte';
export { default as Textarea } from './Textarea.svelte';

export { default as Tip } from './Tip.svelte';
export const Tooltip = { Provider: TooltipProvider };

export { default as AccountAvatar } from './AccountAvatar.svelte';
export { default as AvatarRing } from './AvatarRing.svelte';
export { default as BrandMark } from './BrandMark.svelte';
export { default as BrowserProfileMark } from './BrowserProfileMark.svelte';
export { default as CountBadge } from './CountBadge.svelte';
export { default as HostAccount } from './HostAccount.svelte';
export { default as HostLogo } from './HostLogo.svelte';
export { default as IconBadge } from './IconBadge.svelte';
export { default as IdentityPicture } from './IdentityPicture.svelte';
export { default as ProfileRing } from './ProfileRing.svelte';
export { ringFit } from './letters';
export { default as ProjectMark } from './ProjectMark.svelte';
export { default as IconEditor } from './icon-editor/IconEditor.svelte';
export { default as MarkEdit } from './MarkEdit.svelte';
export { default as MarkPen } from './MarkPen.svelte';
export type { IconEditorProps, MarkKind, UsedColor } from './icon-editor/types';
export { default as RefPill } from './RefPill.svelte';
export { default as StateMark, markName } from './StateMark.svelte';
export { default as StatusLetter } from './StatusLetter.svelte';
export { default as StepDots } from './StepDots.svelte';
export { default as TabClose } from './TabClose.svelte';
export { default as Tag } from './Tag.svelte';

export { default as CodeText } from './CodeText.svelte';
export { default as CutParts } from './CutParts.svelte';
export { default as CutText } from './CutText.svelte';
export { default as Divider } from './Divider.svelte';
export { default as Keys } from './Keys.svelte';
export { default as KeysText } from './KeysText.svelte';
export { default as MonoText } from './MonoText.svelte';
export { default as PieMeter } from './PieMeter.svelte';
export { default as ProgressBar } from './ProgressBar.svelte';

export * as ContextMenu from './menu/context-menu';
export * as Menu from './menu/menu';
export * as PickList from './pick-list-parts';
export * as Popover from './popover-parts';
export { PickControl, type PickOptions } from './pick.svelte';
export { sectioned, setLayerRoot } from './around';

export { default as ConfirmDialog } from './ConfirmDialog.svelte';
export { default as Dialog } from './Dialog.svelte';
export { default as MediaViewer } from './MediaViewer.svelte';
export { default as Window } from './Window.svelte';

export { default as AddRow } from './AddRow.svelte';
export { default as BarRow } from './BarRow.svelte';
export { default as CardList } from './CardList.svelte';
export { default as DetailRow } from './DetailRow.svelte';
export { default as FileRow } from './FileRow.svelte';
export { default as ItemRow } from './ItemRow.svelte';
export { default as KeyValueRow } from './KeyValueRow.svelte';
export { default as KidList } from './KidList.svelte';
export { default as KidRow } from './KidRow.svelte';
export { default as LogRow } from './LogRow.svelte';
export { default as MasterRow } from './MasterRow.svelte';
export { default as NavRow } from './NavRow.svelte';
export { default as PageRow } from './PageRow.svelte';
export { default as SettingRow } from './SettingRow.svelte';
export { default as TreeLines } from './TreeLines.svelte';
export { default as TreeRow } from './TreeRow.svelte';
export { FADE_PX, fadeUnder, type Over } from './fadeUnder';

export { default as Bar } from './Bar.svelte';
export { default as Crumb } from './Crumb.svelte';
export { default as Crumbs } from './Crumbs.svelte';
export { default as ColumnEdges } from './ColumnEdges.svelte';
export { default as ColumnHeads } from './ColumnHeads.svelte';
export { default as Island } from './Island.svelte';
export { default as IslandGap } from './IslandGap.svelte';
export { default as IslandSide } from './IslandSide.svelte';
export { islandRoom } from './sideRoom.svelte';
export { default as PageBody } from './PageBody.svelte';
export { default as PanelBody } from './PanelBody.svelte';
export { default as ResizeHandle } from './ResizeHandle.svelte';
export { default as StickyFoot } from './StickyFoot.svelte';
export { default as Tabs } from './Tabs.svelte';

export { default as DecisionBox } from './DecisionBox.svelte';
export { default as DecisionFrame } from './DecisionFrame.svelte';
export { default as EmptyState } from './EmptyState.svelte';
export { default as ErrorState } from './ErrorState.svelte';
export { default as LoadingState, LATE_MS } from './LoadingState.svelte';
export { default as Notice } from './Notice.svelte';
export { default as NoticeCard } from './NoticeCard.svelte';
export { default as QuestionStrip } from './QuestionStrip.svelte';
export { default as StatusCard } from './StatusCard.svelte';
export { default as Steady } from './Steady.svelte';
export { Held, Latest, type SteadyOf } from './hold.svelte';
export { default as Handover, GIVE_MS } from './Handover.svelte';
export { handoverPlace, type HandoverPlace, type HandoverState } from './handover';
export { default as LateLine } from './LateLine.svelte';
export { default as Strip } from './Strip.svelte';

export { default as CodeBlock } from './CodeBlock.svelte';
export { default as DiffRow } from './DiffRow.svelte';
export { default as DiffRows } from './DiffRows.svelte';

export { ColumnStore, ColumnWidths, ruledGround, type ColumnSpec } from './columns.svelte';
export { scrollStop } from './scroll';
export { scrollEdge, sideScroll } from './scrollEdge';
export { scrollFade } from './scrollFade';
export { focusInstead } from './focus';
export { choosesOnPress, choseOnPress, pressOpen, pressPick, sameChoice } from './press-pick';
export { fullText } from './text';
export { inlinePlace } from './inline';
export type * from './types';
export type { CutPart } from './cutParts';
export { ELLIPSIS } from './cut';
