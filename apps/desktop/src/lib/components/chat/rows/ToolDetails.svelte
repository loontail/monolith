<script lang="ts">
  // What an expanded tool row shows: edits as the diff view, a command with its output,
  // other tools' input and result. Long output is cut to a preview with "Show more". Images
  // the result carried (a screenshot, a Read of an image) show as thumbnails first (W2-09).
  // A denial without a card says who denied it and why; a web search lists its result
  // links and a fetch its address (cli-features D6), each opened through the link dialog.
  import CircleX from '@lucide/svelte/icons/circle-x';
  import AttachmentImage from '$lib/components/chat/AttachmentImage.svelte';
  import DiffView from '$lib/components/cards/DiffView.svelte';
  import { formatBytes } from '$lib/chat/composer';
  import { todosOf } from '$lib/chat/events';
  import type { ToolItem } from '$lib/chat/timeline.svelte';
  import { denialLabel, hostOf, inputText, preview, relativePath, webLinks } from '$lib/chat/tools';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { Value } from '$lib/ipc/client';
  import { safeHref } from '$lib/markdown';
  import { links as linkDialog } from '$lib/stores';
  import VisibleText from '../../cards/VisibleText.svelte';

  let { tool, cwd }: { tool: ToolItem; cwd: string | null } = $props();
  const t = i18n.t;

  let full = $state(false);
  // Paths as the row shows them: relative to the chat's folder.
  let diffs = $derived(tool.diffs?.map((d) => ({ ...d, file: relativePath(d.file, cwd) })) ?? null);
  let input = $derived(inputText({ kind: tool.toolKind, name: tool.name, input: tool.input }));
  // A failed call's error text is its output (the CLI reports it in place of a result).
  let body = $derived(tool.result?.text || tool.error || '');
  let shown = $derived(preview(body));
  let todos = $derived(
    tool.toolKind === 'todo' ? todosOf((tool.input as Record<string, Value> | null)?.todos) : [],
  );
  let images = $derived(tool.result?.images ?? []);
  let results = $derived(
    tool.toolKind === 'web' && tool.result && (tool.name === 'WebSearch' || tool.name === 'web_search')
      ? webLinks(tool.result.text)
      : [],
  );
  let address = $derived.by(() => {
    if (tool.toolKind !== 'web' || tool.name === 'WebSearch' || tool.name === 'web_search') return null;
    const f = tool.input as Record<string, Value> | null;
    return f && typeof f === 'object' && typeof f.url === 'string' ? safeHref(f.url) : null;
  });
  let large = $state(false);
</script>

{#snippet outputBlock()}
  <!-- A denied call has no output: its denial above says what happened. -->
  {#if tool.phase !== 'running' && !tool.denial}
    {#if tool.error}
      <p
        class="flex items-center gap-1.5 border-b border-state-error/15 bg-state-error/[0.07] px-3.5 py-1.5 text-[11.5px] font-medium text-state-error"
      >
        <CircleX class="size-3.5" />{t('tool.error')}
      </p>
    {/if}
    {#if body.trim() === ''}
      <p class="px-3.5 py-2 text-[12px] text-faint">{t('tool.noOutput')}</p>
    {:else}
      <pre
        class="max-h-[420px] overflow-auto px-3.5 py-2.5 font-mono text-[12px] leading-[1.6] whitespace-pre-wrap text-body select-text [overflow-wrap:anywhere]">{full
          ? body
          : shown.text}</pre>
      {#if shown.more || tool.result?.truncated}
        <div class="flex items-center gap-3 border-t border-border px-3.5 py-1.5 text-[11.5px]">
          {#if shown.more}
            <button
              type="button"
              class="text-muted-foreground hover:text-foreground"
              onclick={() => (full = !full)}
            >
              {full ? t('tool.showLess') : t('tool.showMore')}
            </button>
            <span class="text-faint tabular-nums">{t('tool.lines', { count: shown.lines })}</span>
          {/if}
          {#if tool.result?.truncated && (full || !shown.more)}
            <span class="text-faint">{t('tool.truncated', { size: formatBytes(tool.result.bytes) })}</span>
          {/if}
        </div>
      {/if}
    {/if}
  {/if}
{/snippet}

<div class="mt-1 mb-2 ml-[26px] flex flex-col gap-2">
  {#if tool.denial}
    <div
      class="rounded-lg border border-border bg-code px-3.5 py-2.5 text-[12.5px] leading-5 select-text [overflow-wrap:anywhere]"
      data-denial={tool.denial.by}
    >
      <p class="text-muted-foreground">
        {t(denialLabel(tool.denial))} <span class="text-body">{tool.name}</span>
      </p>
      {#if tool.denial.reason}
        <p class="text-body"><VisibleText text={tool.denial.reason} /></p>
      {/if}
      {#if tool.denial.message && tool.denial.message !== tool.denial.reason}
        <p class="text-faint"><VisibleText text={tool.denial.message} /></p>
      {/if}
      {#if tool.denial.hiddenCharacters}
        <p class="mt-1 text-[11.5px] text-state-attention">{t('tool.denied.hidden')}</p>
      {/if}
    </div>
  {/if}
  {#if address}
    <p class="flex min-w-0 items-baseline gap-2 text-[12.5px]" data-tool-address>
      <span class="shrink-0 text-faint">{t('tool.address')}</span>
      <button
        type="button"
        class="min-w-0 truncate text-left text-body underline decoration-foreground/30 underline-offset-[3px] hover:decoration-foreground"
        title={address}
        onclick={() => linkDialog.request(address ?? '')}
      >
        {address}
      </button>
    </p>
  {/if}
  {#if results.length > 0}
    <div class="rounded-lg border border-border bg-code px-3.5 py-2" data-tool-links={results.length}>
      <p class="pb-1 text-[11px] font-medium text-faint">{t('tool.links')}</p>
      <ul class="flex flex-col gap-0.5 text-[12.5px]">
        {#each results as link, i (i)}
          <li class="flex min-w-0 items-baseline gap-2">
            <button
              type="button"
              class="min-w-0 truncate text-left text-body underline decoration-foreground/30 underline-offset-[3px] hover:decoration-foreground"
              title={link.url}
              onclick={() => linkDialog.request(link.url)}
            >
              {link.title}
            </button>
            <span class="shrink-0 text-[11.5px] text-faint">{hostOf(link.url)}</span>
          </li>
        {/each}
      </ul>
    </div>
  {/if}
  {#if images.length > 0}
    <div class="flex flex-wrap items-start gap-2" data-tool-images={images.length}>
      {#each images as image, i (image.hash)}
        <button
          type="button"
          class="overflow-hidden rounded-lg border border-border transition-[max-height] duration-150 hover:border-border-strong"
          title={large ? t('attachment.shrink') : t('attachment.enlarge')}
          aria-label={large ? t('attachment.shrink') : t('attachment.enlarge')}
          aria-pressed={large}
          onclick={() => (large = !large)}
        >
          <AttachmentImage
            {image}
            alt={t('attachment.toolImage', { index: i + 1 })}
            class={large
              ? 'max-h-[560px] w-auto max-w-full object-contain'
              : 'h-40 w-auto max-w-[min(100%,360px)]'}
          />
        </button>
      {/each}
    </div>
  {/if}
  {#if diffs && diffs.length > 0}
    <DiffView {diffs} />
    {#if tool.error}
      <div class="overflow-hidden rounded-lg border border-border bg-code">
        {@render outputBlock()}
      </div>
    {/if}
  {:else if tool.toolKind === 'todo' && todos.length > 0}
    <ul class="flex flex-col gap-1 rounded-lg border border-border bg-code px-3.5 py-2.5 text-[12.5px]">
      {#each todos as todo, i (i)}
        <li class="flex items-start gap-2">
          <span
            class={[
              'mt-[3px] size-3 shrink-0 rounded-full border',
              todo.status === 'completed' && 'border-state-done bg-state-done/80',
              todo.status === 'in_progress' && 'border-foreground',
              todo.status === 'pending' && 'border-border-strong',
            ]}
          ></span>
          <span class={todo.status === 'completed' ? 'text-muted-foreground line-through' : 'text-body'}>
            {todo.content}
          </span>
        </li>
      {/each}
    </ul>
  {:else if tool.toolKind === 'bash'}
    <div class="overflow-hidden rounded-lg border border-border bg-code">
      <pre
        class="border-b border-border px-3.5 py-2.5 font-mono text-[12px] leading-[1.6] whitespace-pre-wrap text-foreground select-text [overflow-wrap:anywhere]"><span
          class="text-faint select-none"
          >$ </span>{input.text}</pre>
      {@render outputBlock()}
    </div>
  {:else}
    <div class="overflow-hidden rounded-lg border border-border bg-code">
      <div class="border-b border-border px-3.5 pt-2 pb-0.5 text-[11px] font-medium text-faint">
        {t('tool.input')}
      </div>
      <pre
        class="max-h-56 overflow-auto border-b border-border px-3.5 pb-2.5 font-mono text-[12px] leading-[1.6] whitespace-pre-wrap text-muted-foreground select-text [overflow-wrap:anywhere]">{input.text}</pre>
      {#if tool.phase !== 'running' && !tool.denial}
        <div class="px-3.5 pt-2 pb-0.5 text-[11px] font-medium text-faint">{t('tool.output')}</div>
      {/if}
      {@render outputBlock()}
    </div>
  {/if}
</div>
