<script lang="ts">
  // What a row of a menu holds: a mark, the name over a second line, and at
  // the right the dot of unsaved edits, a state mark, the check of what is picked, keys, or the way
  // to a next step.
  import type { Snippet } from 'svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '$lib/utils';
  import { Check, ChevronRight, FileTypeIcon } from '../icons';
  import Spinner from '../Spinner.svelte';
  import StateMark from '../StateMark.svelte';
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
    tone?: Tone | 'faint';
    mark?: MarkState;
    markLabel?: string;
    checked?: boolean;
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
    tone = 'muted',
    mark,
    markLabel,
    checked = false,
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
  <Icon size={iconSize} class="shrink-0 text-muted" />
{/if}
{#snippet line()}{#if typeof detail === 'string'}{detail}{:else if detail}{@render detail()}{/if}{/snippet}

<span class={menuLines}>
  <span class="truncate" use:fullText>{@render children()}</span>
  {#if detail && working}
    <span class={cn('flex min-w-0 items-center gap-1.5', menuSecond, menuDetail[tone])}>
      <Spinner />
      <span class="truncate" use:fullText>{@render line()}</span>
    </span>
  {:else if detail}
    <span class={cn('truncate', menuSecond, menuDetail[tone])} use:fullText>{@render line()}</span>
  {/if}
</span>
{#if busy && leading}<Spinner />{/if}
{#if unsaved}
  <span class="mx-1 size-2 shrink-0 rounded-full bg-current" role="img" aria-label={i18n.t('ui.unsaved')}
  ></span>
{/if}
{#if mark && mark !== 'none'}<StateMark state={mark} label={markLabel} />{/if}
{#if checked}<Check size={16} class="shrink-0" />{/if}
{#if keys}<span class="shrink-0 text-label text-faint" aria-hidden="true">{keys}</span>{/if}
{#if more}<ChevronRight size={14} class="shrink-0 text-faint" />{/if}
