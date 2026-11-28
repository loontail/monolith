<script lang="ts">
  // What an opened step shows: how it was answered or denied, then
  // by its kind an excerpt, the change, a command with its output, links, pictures, its input. The
  // parts of a kind load with the first step that shows them. On the transcript's line (`rail`) it
  // has no ground of its own: one box under the step holds the whole command, then the whole output.
  import type { Snippet } from 'svelte';
  import { CodeBlock, copied, IconButton, Pressable, scrollStop, Tip } from '$lib/components/ui';
  import { Check, Copy } from '$lib/components/ui/icons';
  import Markdown from '$lib/components/markdown/Markdown.svelte';
  import { editFacts, patchOf, readExcerpt, readFacts, resourceLinks, shellFacts } from '$lib/chat/cards';
  import { formatBytes } from '$lib/chat/composer';
  import { exitCode, stepAnswer, stepsOf, type Step, type WorkItem } from '$lib/chat/steps';
  import type { ToolItem } from '$lib/chat/timeline.svelte';
  import {
    denialLabel,
    fetchTarget,
    hostOf,
    inputText,
    isWebSearch,
    outputText,
    webLinks,
  } from '$lib/chat/tools';
  import { editPath } from '$lib/chat/turnFiles';
  import { modeText, scopeName } from '$lib/cards/decision';
  import { i18n } from '$lib/i18n/index.svelte';
  import { safeHref } from '$lib/markdown';
  import { links as linkDialog } from '$lib/stores';
  import type { CardEntry } from '$lib/stores/cards.svelte';
  import VisibleText from '../../cards/VisibleText.svelte';
  import StepRow from './StepRow.svelte';

  interface Props {
    step: Step;
    cwd: string | null;
    /** The card that asked about it. */
    entry?: CardEntry | undefined;
    /** Under a step of the transcript's line, beside it; else in a card's list (the Agents panel). */
    rail?: boolean;
  }

  let { step, cwd, entry, rail = false }: Props = $props();
  const t = i18n.t;
  const copy = copied();

  let tool = $derived(step.kind === 'call' ? step.item : null);
  let structured = $derived(tool?.result?.structured ?? null);
  // A failed call's error text is its output (the CLI reports it in place of a result). An opened
  // step shows all of it: Monolith keeps at most 64 KB of a result, which the box scrolls.
  let body = $derived(tool ? outputText(tool.result?.text || tool.error || '') : '');
  let image = $derived(tool?.result?.images ?? []);
  let read = $derived(tool?.toolKind === 'read' ? readFacts(structured) : null);
  let excerpt = $derived(
    read?.type === 'text' && tool?.result && !tool.error ? readExcerpt(tool.result.text) : [],
  );
  let pdf = $derived(read && (read.type === 'pdf' || read.type === 'parts') ? read : null);
  let file = $derived(tool ? editPath(tool) : null);
  let edits = $derived(
    tool && (tool.toolKind === 'edit' || tool.toolKind === 'write') && !tool.denial ? tool : null,
  );
  let hunks = $derived(edits ? patchOf(structured) : null);
  let shell = $derived(tool?.toolKind === 'bash' ? shellFacts(structured) : null);
  let resources = $derived(resourceLinks(structured));
  let results = $derived(tool?.result && isWebSearch(tool.name) ? webLinks(tool.result.text) : []);
  let denial = $derived(step.kind === 'denial' ? step.item.denial : (tool?.denial ?? null));
  let record = $derived(entry?.record?.kind === 'permission' ? entry.record : null);
  /** Its card was denied: it never ran, and what the CLI returned in its place is no output. */
  let refused = $derived(stepAnswer(entry) === 'deny');

  /** The address a page was fetched from. */
  let address = $derived.by(() => {
    if (step.kind === 'page') return fetchTarget(step.item.input)?.url ?? null;
    if (tool?.toolKind !== 'web' || isWebSearch(tool.name)) return null;
    const url =
      tool.input !== null && typeof tool.input === 'object' && !Array.isArray(tool.input)
        ? tool.input.url
        : null;
    return typeof url === 'string' ? safeHref(url) : null;
  });
  /** What a page's agent said about it. */
  let report = $derived(step.kind === 'page' ? (step.item.result?.text.trim() ?? '') : '');

  // Steps inside it: a forked skill's calls, a page agent's.
  let inside = $derived(
    step.kind === 'page' || step.kind === 'call'
      ? stepsOf(
          step.item.children.filter(
            (c): c is WorkItem =>
              c.kind === 'tool' || c.kind === 'thinking' || c.kind === 'subagent' || c.kind === 'denial',
          ),
        )
      : [],
  );
  let texts = $derived(
    step.kind === 'call' ? step.item.children.flatMap((c) => (c.kind === 'text' ? [c] : [])) : [],
  );
  let opened = $state<Readonly<Record<string, boolean>>>({});

  /** Its input is worth showing: it is not shown as something else. */
  let showInput = $derived(
    tool !== null &&
      !edits &&
      excerpt.length === 0 &&
      !pdf &&
      !['bash', 'read', 'search', 'todo'].includes(tool.toolKind) &&
      address === null &&
      results.length === 0,
  );
  let input = $derived(tool ? inputText({ kind: tool.toolKind, name: tool.name, input: tool.input }) : null);
</script>

{#snippet link(href: string, text: string)}
  <Tip text={href} off={text === href}>
    {#snippet children({ props })}
      <Pressable
        {...props}
        class="block max-w-full truncate text-left underline decoration-muted underline-offset-3"
        onclick={() => linkDialog.request(href)}
      >
        <VisibleText {text} />
      </Pressable>
    {/snippet}
  </Tip>
{/snippet}

{#snippet box(content: Snippet)}
  <!-- On the line the box stands out of the transcript's ground; in a card it is set into it. -->
  <div class={['overflow-hidden rounded-md border border-line', rail ? 'surface-card' : 'surface-ground']}>
    {@render content()}
  </div>
{/snippet}

{#snippet output(item: ToolItem)}
  <!-- A denied call has no output: its denial or its card's answer says what happened. A line the
       box wraps hangs under its own start. -->
  {#if item.phase !== 'running' && !item.denial && !refused}
    {#if body.trim() === ''}
      <p class="px-[13px] py-2.5 text-label text-muted">{t('work.noOutput')}</p>
    {:else}
      <pre
        class="max-h-[420px] overflow-auto px-[13px] py-2.5 font-mono text-label leading-5 wrap-anywhere whitespace-pre-wrap select-text [text-indent:2ch_hanging_each-line] focus-inset"
        {@attach scrollStop}
        data-tool-output>{#await import('./cards/OutputText.svelte')}{body}{:then m}<m.default
            text={body}
          />{/await}</pre>
      {#if item.result?.truncated}
        <p class="border-t border-line px-[13px] py-1.5 text-label text-muted">
          {t('work.outputCut', { size: formatBytes(item.result.bytes) })}
        </p>
      {/if}
    {/if}
  {/if}
{/snippet}

<div
  class={[
    'grid grid-cols-[minmax(0,1fr)] text-label',
    rail ? 'gap-2.5 pt-0.5 pb-2' : 'gap-[11px] border-t border-line surface-detail px-[13px] py-[11px]',
  ]}
  data-step-details
>
  {#if record && (record.rule || record.mode || record.note)}
    <p class="wrap-anywhere text-muted select-text" data-step-record>
      {#if record.mode}
        <!-- A mode in the words the card offered it with. -->
        <span class="text-fg">{modeText(record.mode, record.scope, t)}</span>
      {:else}
        {#if record.rule}<span class="mono text-fg"><VisibleText text={record.rule} /></span>{/if}
        {#if record.scope}<span>{scopeName(record.scope, t)}</span>{/if}
      {/if}
      {#if record.note}<span class="block whitespace-pre-wrap text-fg">
          <VisibleText text={record.note} />
        </span>{/if}
    </p>
  {/if}
  {#if denial}
    <div class="grid gap-0.5 wrap-anywhere select-text" data-denial={denial.by}>
      <span class="text-error">{t(denialLabel(denial))}</span>
      {#if denial.reason}<span><VisibleText text={denial.reason} /></span>{/if}
      {#if denial.message && denial.message !== denial.reason}
        <span class="text-muted"><VisibleText text={denial.message} /></span>
      {/if}
      {#if denial.hiddenCharacters}<span class="text-attention">{t('work.deniedHidden')}</span>{/if}
    </div>
  {/if}

  {#if step.kind === 'thought'}
    <div class="text-row"><Markdown text={step.item.text} class="md-muted" /></div>
  {/if}

  {#if address !== null}{@render link(address, address)}{/if}
  {#if results.length > 0}
    <ul class="grid gap-1" data-tool-links={results.length}>
      {#each results as result, i (i)}
        <li class="flex min-w-0 items-baseline gap-2">
          <span class="min-w-0">{@render link(result.url, result.title)}</span>
          <span class="shrink-0 text-faint">{hostOf(result.url)}</span>
        </li>
      {/each}
    </ul>
  {/if}

  {#if inside.length > 0 || texts.length > 0}
    <!-- Its own steps stand on a line of their own, under what it said; in a card, what it said and
         its steps are the card's parts, a divider between each two. -->
    <div
      class={rail ? 'grid' : 'overflow-hidden rounded-md border border-line surface-card [&>*+*]:border-t'}
      data-inside
    >
      {#each texts as text (text.key)}
        <div class={['text-row', rail ? 'pb-1' : 'px-[13px] py-[9px]']}>
          <Markdown blocks={text.blocks} class="md-muted" />
        </div>
      {/each}
      {#if inside.length > 0}
        <div class={rail ? '' : 'px-[13px] py-1'} data-inside-steps>
          {#each inside as s, i (s.key)}
            <StepRow
              step={s}
              {cwd}
              first={i === 0}
              last={i === inside.length - 1}
              open={opened[s.key] === true}
              onToggle={() => (opened = { ...opened, [s.key]: opened[s.key] !== true })}
            />
          {/each}
        </div>
      {/if}
    </div>
  {/if}

  {#if step.kind === 'page'}
    {#if report}<div class="text-row"><Markdown text={report} /></div>{/if}
    {#if step.item.error}
      <p class="mono wrap-anywhere text-error select-text"><VisibleText text={step.item.error} /></p>
    {/if}
  {/if}

  {#if tool}
    {#if edits}
      {#await import('../DiffBlock.svelte') then m}
        {#if hunks && file}
          <m.default
            path={file}
            {cwd}
            {hunks}
            finished={tool.phase === 'done'}
            cut={editFacts(structured)?.cut ?? false}
            cap={null}
            max={420}
            lift={rail}
          />
        {:else if edits.diffs}
          {#each edits.diffs as diff, i (i)}
            <m.default
              path={diff.file || file || ''}
              {cwd}
              {diff}
              finished={tool.phase === 'done'}
              cap={null}
              max={420}
              lift={rail}
            />
          {/each}
        {/if}
      {/await}
      {#if tool.error}
        {#snippet error()}{@render output(tool)}{/snippet}
        {@render box(error)}
      {/if}
    {:else if excerpt.length > 0 && read && file && tool.result}
      {@const text = tool.result.text}
      {#await import('./cards/ReadCard.svelte') then m}
        <m.default {text} facts={read} path={file} lift={rail} />
      {/await}
    {:else if pdf && file}
      {#await import('./cards/PdfCard.svelte') then m}
        <m.default facts={pdf} path={file} images={image} />
      {/await}
    {:else if tool.toolKind === 'bash' && input}
      {@const command = input.text}
      {#snippet run()}
        <div class="relative border-b border-line last:border-b-0">
          <pre
            class="mono py-2.5 pr-10 pl-[13px] leading-5 wrap-anywhere whitespace-pre-wrap text-fg select-text"><VisibleText
              text={command}
            /></pre>
          <IconButton
            class="absolute top-1.5 right-1.5"
            size="xs"
            label={copy.on ? t('ui.copied') : t('work.copyCommand')}
            icon={copy.on ? Check : Copy}
            tip="left"
            onclick={() => void copy.write(command)}
            data-copy-command
          />
        </div>
        {@render output(tool)}
      {/snippet}
      {@render box(run)}
      {#if shell && (shell.interrupted || shell.returnCode || shell.persistedPath || exitCode(tool) !== null)}
        <p class="flex flex-wrap gap-x-3 text-muted" data-shell-facts>
          {#if shell.interrupted}<span class="text-attention">{t('work.shell.interrupted')}</span>{/if}
          {#if shell.returnCode}<span><VisibleText text={shell.returnCode} /></span>{/if}
          {#if shell.persistedPath}
            <!-- Shown, never opened: the CLI's own file. -->
            <span class="min-w-0 wrap-anywhere select-text">
              {t('work.shell.kept', {
                size: shell.persistedBytes !== null ? formatBytes(shell.persistedBytes) : '',
              })}
              <span class="mono">{shell.persistedPath}</span>
            </span>
          {/if}
        </p>
      {/if}
    {:else}
      {#if showInput && input && input.text !== 'null' && input.text !== '{}'}
        <CodeBlock code={input.text} language={input.json ? 'json' : undefined} />
      {/if}
      {#if results.length === 0 && tool.toolKind !== 'todo'}
        {#snippet plain()}{@render output(tool)}{/snippet}
        {#if tool.phase !== 'running' && !tool.denial}{@render box(plain)}{/if}
      {/if}
      {#if tool.toolKind === 'todo' && tool.input !== null}
        {#await import('./cards/TodoItems.svelte') then m}<m.default input={tool.input} />{/await}
      {/if}
    {/if}
    {#if !pdf && image.length > 0 && !tool.denial}
      {#await import('./cards/ImageStrip.svelte') then m}<m.default images={image} />{/await}
    {/if}
    {#if read && read.type !== 'text' && !pdf}
      <p class="text-muted tabular-nums" data-read-facts={read.type}>
        {#if read.type === 'image'}
          {[
            read.width !== null && read.height !== null ? `${read.width} × ${read.height}` : null,
            read.bytes !== null ? formatBytes(read.bytes) : null,
          ]
            .filter(Boolean)
            .join(', ')}
        {:else if read.type === 'notebook'}
          {t('work.read.notebook', { count: read.cells ?? 0 })}
        {:else if read.type === 'unchanged'}
          {t('work.read.unchanged')}
        {/if}
      </p>
    {/if}
    {#if resources.length > 0}
      {#await import('./cards/ResourceLinks.svelte') then m}<m.default links={resources} />{/await}
    {/if}
  {/if}
</div>
