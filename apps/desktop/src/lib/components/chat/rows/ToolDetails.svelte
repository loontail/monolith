<script lang="ts">
  // What an expanded tool row shows: edits as the diff view, a command with its output,
  // other tools' input and result. Long output is cut to a preview with "Show more". Images
  // the result carried (a screenshot, a Read of an image) show as thumbnails first (W2-09).
  // A denial without a card says who denied it and why; a web search lists its result
  // links and a fetch its address (cli-features D6), each opened through the link dialog.
  //
  // W3-06b: rich cards from the structured result. A Read shows its excerpt with the
  // file's own line numbers; an Edit or a Write its own patch with Review and Open; a shell
  // call what the CLI said about it; an MCP call its resource links. Paths and web addresses
  // in any output are links. The images moved under the row (ToolRow). The cards load with
  // the first row that shows one (their own chunks).
  import CircleX from '@lucide/svelte/icons/circle-x';
  import DiffView from '$lib/components/cards/DiffView.svelte';
  import { editFacts, patchOf, readExcerpt, readFacts, resourceLinks, shellFacts } from '$lib/chat/cards';
  import { chatPaths } from '../paths';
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
  let structured = $derived(tool.result?.structured ?? null);
  let filePath = $derived.by(() => {
    const f = tool.input as Record<string, Value> | null;
    const p = f && typeof f === 'object' ? (f.file_path ?? f.notebook_path) : null;
    return typeof p === 'string' ? p : null;
  });
  let read = $derived(tool.toolKind === 'read' ? readFacts(structured) : null);
  let excerpt = $derived(read?.type === 'text' && tool.result ? readExcerpt(tool.result.text) : []);
  let hunks = $derived(
    (tool.toolKind === 'edit' || tool.toolKind === 'write') && !tool.denial ? patchOf(structured) : null,
  );
  let edit = $derived(editFacts(structured));
  let shell = $derived(tool.toolKind === 'bash' ? shellFacts(structured) : null);
  let resources = $derived(resourceLinks(structured));
  const paths = chatPaths();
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
        class="max-h-[420px] overflow-auto px-3.5 py-2.5 font-mono text-[12px] leading-[1.6] whitespace-pre-wrap text-body select-text [overflow-wrap:anywhere]"
        data-tool-output>{#await import('./cards/OutputText.svelte')}{full
            ? body
            : shown.text}{:then m}<m.default text={full ? body : shown.text} />{/await}</pre>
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
  {#if hunks && edit && filePath}
    <!-- The CLI's own patch, with the file's real line numbers. -->
    {#await import('./cards/PatchView.svelte') then m}
      <m.default
        {hunks}
        facts={edit}
        path={filePath}
        shownPath={relativePath(filePath, cwd)}
        sessionId={paths?.chatId ?? null}
      />
    {/await}
    {#if tool.error}
      <div class="overflow-hidden rounded-lg border border-border bg-code">
        {@render outputBlock()}
      </div>
    {/if}
  {:else if diffs && diffs.length > 0}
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
  {:else if read && read.type === 'text' && excerpt.length > 0 && filePath && tool.result && !tool.error}
    {@const result = tool.result}
    {#await import('./cards/ReadCard.svelte') then m}
      <m.default text={result.text} facts={read} path={filePath} />
    {/await}
  {:else if tool.toolKind === 'bash'}
    <div class="overflow-hidden rounded-lg border border-border bg-code">
      <pre
        class="border-b border-border px-3.5 py-2.5 font-mono text-[12px] leading-[1.6] whitespace-pre-wrap text-foreground select-text [overflow-wrap:anywhere]"><span
          class="text-faint select-none"
          >$ </span>{input.text}</pre>
      {@render outputBlock()}
      {#if shell && (shell.interrupted || shell.returnCode || shell.backgroundTaskId || shell.persistedPath)}
        <p
          class="flex flex-wrap gap-x-3 border-t border-border px-3.5 py-1.5 text-[11.5px] text-faint"
          data-shell-facts
        >
          {#if shell.interrupted}<span class="text-state-attention">
              {t('toolCard.shell.interrupted')}
            </span>{/if}
          {#if shell.returnCode}<span><VisibleText text={shell.returnCode} /></span>{/if}
          {#if shell.backgroundTaskId}<span>
              {t('toolCard.shell.background', { id: shell.backgroundTaskId })}
            </span>{/if}
          {#if shell.persistedPath}
            <!-- Shown, never opened: the CLI's own file. -->
            <span class="min-w-0 truncate" title={shell.persistedPath}>
              {t('toolCard.shell.persisted', {
                size: shell.persistedBytes !== null ? formatBytes(shell.persistedBytes) : '',
              })}
              <span class="font-mono">{shell.persistedPath}</span>
            </span>
          {/if}
        </p>
      {/if}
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
  {#if read && read.type !== 'text' && read.type !== 'pdf' && read.type !== 'parts'}
    <p class="text-[11.5px] text-faint tabular-nums" data-read-facts={read.type}>
      {#if read.type === 'image'}
        {[
          read.width !== null && read.height !== null ? `${read.width} × ${read.height}` : null,
          read.mediaType,
          read.bytes !== null ? formatBytes(read.bytes) : null,
        ]
          .filter(Boolean)
          .join(' · ')}
      {:else if read.type === 'notebook'}
        {t('toolCard.read.notebook', { count: read.cells ?? 0 })}
      {:else}
        {t('toolCard.read.unchanged')}
      {/if}
    </p>
  {/if}
  {#if resources.length > 0}
    {#await import('./cards/ResourceLinks.svelte') then m}
      <m.default links={resources} />
    {/await}
  {/if}
</div>
