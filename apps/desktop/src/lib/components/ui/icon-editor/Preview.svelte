<script lang="ts">
  // The icon editor's preview: the mark in the places it stands in, at their sizes, on their grounds
  // (an AI account: the head of its page 44, a menu 26, a chat's header 18, the side bar 16; a project:
  // its page 44, the switcher 28, a menu 26, New chat 16; a browser profile: its row 24, the browser's
  // bar 18, a menu 26). It follows what is under the pointer before anything is kept.
  import { colorName } from '$lib/glyphNames';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { MarkLook } from '$lib/identity';
  import { Check, ChevronDown, ChevronsUpDown, RotateCw } from '../icons';
  import SwitchMark from '../SwitchMark.svelte';
  import MarkOf from './MarkOf.svelte';
  import type { MarkKind } from './types';

  let {
    kind,
    look,
    name,
    sub = null,
    mono = false,
    made,
    trying,
    chats = [],
  }: {
    kind: MarkKind;
    look: MarkLook;
    name: string;
    sub?: string | null;
    mono?: boolean;
    made: string;
    /** What is shown is under the pointer, not chosen. */
    trying: boolean;
    chats?: readonly string[];
  } = $props();

  const t = i18n.t;
  let colour = $derived(colorName(t, look.color));
  let rows = $derived(
    chats.length > 0
      ? chats.slice(0, 2)
      : [t('mark.preview.chat', { name }), t('mark.preview.otherChat', { name })],
  );
</script>

{#snippet caption(place: string, size: number)}
  <div class="mt-1.5 flex justify-between px-0.5 text-caption text-faint">
    <span>{place}</span><span class="tabular-nums">{size}</span>
  </div>
{/snippet}

{#snippet menuRow()}
  <div class="overflow-hidden rounded-md border border-line surface-card">
    <div class="flex min-h-[38px] items-center gap-2.5 px-2.5">
      <MarkOf {kind} {look} {name} {made} size={26} />
      <span class="min-w-0 flex-1 truncate">{name}</span>
      <Check size={16} class="shrink-0 text-fg" />
    </div>
  </div>
{/snippet}

<div
  class="flex min-w-0 flex-col gap-[5px] border-r border-line px-3.5 py-3 surface-side"
  aria-hidden="true"
  data-mark-preview
>
  <div class="flex items-baseline gap-1.5 px-0.5 pb-0.5 text-label text-faint">
    <span>{t('mark.editor.preview')}</span>
    {#if colour}<b class="font-medium text-fg">{colour}</b>{/if}
  </div>

  {#if kind === 'browser'}
    {@render caption(t('mark.place.settings'), 24)}
    <div class="overflow-hidden rounded-md border border-line surface-card">
      <div class="flex min-h-11 items-center gap-3 px-2.5">
        <MarkOf {kind} {look} {name} {made} size={24} />
        <span class="min-w-0 flex-1 truncate">{name}</span>
        <SwitchMark on={false} />
      </div>
    </div>
    {@render caption(t('mark.place.browserBar'), 18)}
    <div class="overflow-hidden rounded-md border border-line surface-ground">
      <div class="flex h-[42px] items-center gap-1.5 px-2.5 whitespace-nowrap">
        <RotateCw size={16} class="shrink-0 text-muted" />
        <span
          class="h-7 min-w-0 flex-1 truncate rounded-sm bg-selected px-2 text-row leading-7 font-semibold"
        >
          {t('mark.preview.address')}
        </span>
        <span class="flex h-[26px] min-w-0 items-center gap-1.5 rounded-sm pr-1.5 pl-1 text-row font-medium">
          <MarkOf {kind} {look} {name} {made} size={18} />
          <span class="truncate">{name}</span>
          <ChevronDown size={12} class="shrink-0 text-muted" />
        </span>
      </div>
    </div>
    {@render caption(t('mark.place.menus'), 26)}
    {@render menuRow()}
  {:else}
    {@render caption(t('mark.place.settings'), 44)}
    <div class="overflow-hidden rounded-md border border-line surface-ground">
      <div class="flex items-center gap-2.5 px-3 py-2.5">
        <MarkOf {kind} {look} {name} {made} size={44} />
        <div class="grid min-w-0 flex-1 leading-[1.3]">
          <span class="truncate text-title font-semibold">{name}</span>
          {#if sub}
            <span class={['truncate text-label text-muted', mono && 'font-mono']}>{sub}</span>
          {/if}
        </div>
      </div>
    </div>

    {#if kind === 'project'}
      {@render caption(t('mark.place.sideBar'), 28)}
      <div class="overflow-hidden rounded-md border border-line surface-side">
        <div class="flex h-[50px] items-center gap-2.5 px-2.5">
          <MarkOf {kind} {look} {name} {made} size={28} />
          <span class="min-w-0 flex-1 truncate font-semibold">{name}</span>
          <ChevronsUpDown size={14} class="shrink-0 text-muted" />
        </div>
      </div>
      {@render caption(t('mark.place.menus'), 26)}
      {@render menuRow()}
      {@render caption(t('mark.place.newChat'), 16)}
      <div class="overflow-hidden rounded-md border border-line surface-ground">
        <div class="flex h-[42px] items-center gap-1.5 px-2.5 whitespace-nowrap">
          <span class="font-semibold">{t('mark.preview.newChat')}</span>
          <span class="text-muted">{t('mark.preview.in')}</span>
          <span class="flex h-[26px] min-w-0 items-center gap-1.5 rounded-sm px-1 text-row">
            <MarkOf {kind} {look} {name} {made} size={16} />
            <span class="truncate">{name}</span>
            <ChevronDown size={12} class="shrink-0 text-muted" />
          </span>
        </div>
      </div>
    {:else}
      {@render caption(t('mark.place.menus'), 26)}
      {@render menuRow()}
      {@render caption(t('mark.place.chatHeader'), 18)}
      <div class="overflow-hidden rounded-md border border-line surface-ground">
        <div class="flex h-[42px] items-center px-2.5 whitespace-nowrap">
          <span
            class="flex h-[26px] min-w-0 items-center gap-1.5 rounded-sm bg-selected pr-1.5 pl-1 text-row font-medium"
          >
            <MarkOf {kind} {look} {name} {made} size={18} />
            <span class="truncate">{name}</span>
            <ChevronDown size={12} class="shrink-0 text-muted" />
          </span>
        </div>
      </div>
      {@render caption(t('mark.place.sideBar'), 16)}
      <div class="overflow-hidden rounded-md border border-line surface-side">
        {#each rows as row, i (i)}
          <div class="flex h-[30px] items-center gap-2 pr-2 pl-2.5 text-nav">
            <span class="min-w-0 flex-1 truncate">{row}</span>
            <MarkOf {kind} {look} {name} {made} size={16} />
          </div>
        {/each}
      </div>
    {/if}
  {/if}

  <p class="mt-auto px-0.5 pt-2.5 text-caption leading-[1.45] text-faint" data-trying={trying || undefined}>
    {t('mark.editor.hint')}
  </p>
</div>
