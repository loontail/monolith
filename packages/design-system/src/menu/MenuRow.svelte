<script lang="ts">
  // What a row of a menu holds: a mark, the name over a second line (or beside it, on the row's one
  // line), and at the right the dot of unsaved edits, a state mark, the check of what is picked (or a
  // switch), keys, or the way to a next step. An `iconAttention` row's mark is the calm amber; a
  // `danger` row's mark is its red.
  import type { Snippet } from 'svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '../base/utils';
  import { Check, ChevronRight, FileTypeIcon } from '../icons';
  import Keys from '../Keys.svelte';
  import Spinner from '../Spinner.svelte';
  import StateMark from '../StateMark.svelte';
  import SwitchMark from '../SwitchMark.svelte';
  import CutText from '../CutText.svelte';
  import { fullText } from '../text';
  import type { IconComponent, MarkState, Tone } from '../types';
  import { menuDetail, menuLines, menuSecond } from './look';

  interface Props {
    icon?: IconComponent;
    iconSize?: number;
    file?: { name: string; folder?: boolean };
    leading?: Snippet;
    children: Snippet;
    detail?: string | Snippet;
    /** The second line stands beside the name, on one line: it is cut first. */
    beside?: boolean;
    tone?: Tone | 'faint';
    /**
     * Only the icon in the calm amber: a setting that never asks (Bypass), a switch that leaves a
     * check out (Skip hooks).
     */
    iconAttention?: boolean;
    /** What deletes or loses something: its mark is the row's red, as its words are. */
    danger?: boolean;
    mark?: MarkState;
    markLabel?: string;
    checked?: boolean;
    /** What says it is checked: a check while it is, or a switch, on or off. */
    look?: 'check' | 'switch';
    /** A switch picked on that cannot be on here: off, with a dot. */
    held?: boolean;
    keys?: string;
    more?: boolean;
    unsaved?: boolean;
    busy?: boolean;
    working?: boolean;
  }

  let {
    icon: Icon,
    iconSize = 16,
    file,
    leading,
    children,
    detail,
    beside = false,
    tone = 'muted',
    iconAttention = false,
    danger = false,
    mark,
    markLabel,
    checked = false,
    look = 'check',
    held = false,
    keys,
    more = false,
    unsaved = false,
    busy = false,
    working = false,
  }: Props = $props();
</script>

{#if leading}
  {@render leading()}
{:else if busy}
  <!-- In the icon's place: the words do not move. -->
  <span class="grid shrink-0 place-items-center" style={Icon ? `width: ${iconSize}px` : undefined}>
    <Spinner />
  </span>
{:else if file}
  <FileTypeIcon name={file.name} folder={file.folder} />
{:else if Icon}
  <Icon size={iconSize} class={cn('shrink-0', iconAttention ? 'text-attention' : !danger && 'text-muted')} />
{/if}
{#snippet line()}{#if typeof detail === 'string'}{detail}{:else if detail}{@render detail()}{/if}{/snippet}

{#if beside}
  <!-- The name keeps its width; the line beside it takes what is left and is cut. -->
  <span class="min-w-0 truncate" use:fullText>{@render children()}</span>
  {#if typeof detail === 'string'}
    <CutText text={detail} tip class={cn('flex-1', menuSecond, menuDetail[tone])} />
  {:else}
    <span class={cn('min-w-0 flex-1 truncate', menuSecond, menuDetail[tone])} use:fullText>
      {@render line()}
    </span>
  {/if}
{:else}
  <span class={menuLines}>
    <span class="truncate" use:fullText>{@render children()}</span>
    {#if detail && working}
      <span class={cn('flex min-w-0 items-center gap-1.5', menuSecond, menuDetail[tone])}>
        <Spinner />
        {#if typeof detail === 'string'}<CutText text={detail} tip />{:else}<span
            class="truncate"
            use:fullText
          >
            {@render line()}
          </span>{/if}
      </span>
    {:else if typeof detail === 'string'}
      <CutText text={detail} tip class={cn(menuSecond, menuDetail[tone])} />
    {:else if detail}
      <span class={cn('truncate', menuSecond, menuDetail[tone])} use:fullText>{@render line()}</span>
    {/if}
  </span>
{/if}
{#if busy && leading}<Spinner />{/if}
{#if unsaved}
  <span class="mx-1 size-2 shrink-0 rounded-full bg-current" role="img" aria-label={i18n.t('ui.unsaved')}
  ></span>
{/if}
{#if mark && mark !== 'none'}<StateMark state={mark} label={markLabel} />{/if}
{#if look === 'switch'}<SwitchMark on={checked} {held} />{:else if checked}<Check
    size={16}
    class="shrink-0"
  />{/if}
{#if keys}<Keys keys={keys.split(' ')} size="sm" tone="muted" aria-hidden="true" />{/if}
{#if more}<ChevronRight size={14} class="shrink-0 text-faint" />{/if}
