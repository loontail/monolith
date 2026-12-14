<script lang="ts">
  // What a step did, opened in place under its row (chat/bodies.ts says what is in it): a Read's
  // lines with the file's numbers, an edit's change, a command's output (its last lines, the earlier
  // ones on a click), a search's hits, a page or a web search's links, a checklist, an agent's model,
  // what it does now or its report, a server's arguments and what it returned; the pictures, PDF
  // pages and links a call returned besides; why a call was denied. Long content is cut inside it and
  // shown whole on its own button (`whole` is kept by the transcript).
  import { CopyButton, CutText, Pressable } from '@monolith/design-system';
  import { ChevronDown, ChevronUp, ExternalLink, FileCode } from '@monolith/design-system/icons';
  import { DiffRows, type DiffLine } from '@monolith/design-system';
  import Markdown from '$lib/components/markdown/Markdown.svelte';
  import { agentFacts, patchOf, readFacts, resourceLinks } from '$lib/chat/cards';
  import { foldContext } from '$lib/cards/diff';
  import { bodyOf } from '$lib/chat/bodies';
  import { formatBytes } from '$lib/chat/composer';
  import { editPath } from '$lib/chat/edits';
  import { modelName } from '$lib/chat/models';
  import { callView, type Step } from '$lib/chat/steps';
  import { loadSyntax } from '$lib/git/diff/load';
  import { baseName, hostOf, outputText, relativePath } from '$lib/chat/tools';
  import { i18n } from '$lib/i18n/index.svelte';
  import { safeHref } from '$lib/markdown';
  import { links as linkDialog } from '$lib/stores';
  import { shortTokens } from '$lib/usage/tokens';
  import { cn } from '@monolith/design-system/utils';
  import VisibleCut from '../../cards/VisibleCut.svelte';
  import VisibleText from '../../cards/VisibleText.svelte';
  import { patchLines, proposedLines } from '../diffLines';
  import TodoItems from './cards/TodoItems.svelte';
  import OutputText from './cards/OutputText.svelte';

  interface Props {
    step: Step;
    cwd: string | null;
    /** Its long content is shown whole. */
    whole?: boolean;
    onWhole?: () => void;
    /** Why it was denied, in the user's words or the CLI's; '' for none. */
    why?: string;
  }

  let { step, cwd, whole = false, onWhole, why = '' }: Props = $props();
  const t = i18n.t;

  let call = $derived(step.kind === 'call' ? step.item : null);
  let body = $derived(bodyOf(step, whole));
  let red = $derived(step.kind === 'call' && step.item.phase === 'failed');
  let denial = $derived(step.kind === 'denial' ? step.item.denial : (call?.denial ?? null));
  let file = $derived(call && ['read', 'edit', 'write'].includes(call.toolKind) ? editPath(call) : null);

  // ---- An edit's change ----

  let diffRows = $derived.by((): DiffLine[] => {
    if (body.kind !== 'diff' || !call) return [];
    const hunks = patchOf(call.result?.structured);
    if (hunks) return patchLines(hunks);
    return (call.diffs ?? []).flatMap((d) => proposedLines(foldContext(d.lines), d.lines, new Set(), t));
  });
  let hunked = $derived(body.kind === 'diff' && call !== null && patchOf(call.result?.structured) !== null);
  const DIFF_ROWS = 12;
  let diffShown = $derived(whole ? diffRows : diffRows.slice(0, DIFF_ROWS));
  let diffCut = $derived(diffRows.length - diffShown.length);

  /** What waits for "Show all", in words: lines after those shown, or a command's before them. */
  let cut = $derived(body.kind === 'diff' ? diffCut : 'cut' in body ? body.cut : 0);
  let more = $derived.by(() => {
    if (cut <= 0) return '';
    if (body.kind === 'terminal')
      return t(cut === 1 ? 'work.earlierLines.one' : 'work.earlierLines', { count: cut });
    return t(cut === 1 ? 'work.moreLines.one' : 'work.moreLines', { count: cut });
  });
  let shrinks = $derived(
    whole && onWhole !== undefined && (body.kind === 'diff' ? diffRows.length > DIFF_ROWS : true),
  );
  let output = $derived(body.kind === 'terminal' ? body.output.join('\n') : '');
  /** All of a command's output, for Copy: its body may show its end only. */
  let everything = $derived(call ? outputText(call.result?.text || call.error || '') : '');
  /** A page's address, opened in the browser through the link dialog. */
  let address = $derived.by(() => {
    if (body.kind !== 'page') return null;
    const input = step.kind === 'page' || step.kind === 'call' ? step.item.input : null;
    const f = input !== null && typeof input === 'object' && !Array.isArray(input) ? input : null;
    return f && typeof f.url === 'string' ? safeHref(f.url) : null;
  });

  // ---- An agent ----

  let agent = $derived(step.kind === 'agent' ? step.item : null);
  let agentDone = $derived(agent ? agentFacts(agent.result?.structured) : null);
  /** What an agent does now: its last call or thought. */
  let doing = $derived.by(() => {
    if (!agent || agent.phase !== 'running') return null;
    const last = agent.children.findLast((c) => c.kind === 'tool' || c.kind === 'thinking');
    if (last?.kind === 'tool') {
      const view = callView(last, cwd);
      return { word: t(view.verb), target: view.target };
    }
    return { word: t(last?.kind === 'thinking' ? 'live.thinking' : 'live.working'), target: '' };
  });
  let report = $derived.by(() => {
    if (!agent || agent.phase === 'running') return '';
    return (agent.summary ?? agent.result?.text ?? '').trim();
  });
  let agentSays = $derived.by(() => {
    if (!agent) return '';
    const tools = agentDone?.tools ?? agent.toolCount;
    // Its kind first: a narrow row (the Agents panel) leaves it out.
    return [
      agent.agentType,
      agent.backgrounded ? t('work.inBackground') : '',
      agentDone?.model ? (modelName(agentDone.model) ?? agentDone.model) : '',
      tools ? t(tools === 1 ? 'work.tools.one' : 'work.tools', { count: tools }) : '',
      agentDone?.tokens ? t('work.tokens', { tokens: shortTokens(agentDone.tokens) }) : '',
    ]
      .filter(Boolean)
      .join(' · ');
  });

  // What a call returned besides its text: pictures, a PDF's pages, a server's links.
  let images = $derived(call && !call.denial ? (call.result?.images ?? []) : []);
  let read = $derived(call?.toolKind === 'read' ? readFacts(call.result?.structured) : null);
  let pdf = $derived(read && (read.type === 'pdf' || read.type === 'parts') ? read : null);
  let resources = $derived(call ? resourceLinks(call.result?.structured) : []);
</script>

{#snippet toggle()}
  <Pressable
    class={cn(
      // Its ring inside: the body's box clips what stands outside it.
      'flex h-7 w-full items-center gap-1.5 px-card-in text-left text-label text-muted focus-inset over:bg-hover over:text-fg',
      body.kind === 'terminal' && 'border-b border-line',
    )}
    aria-expanded={whole}
    onclick={onWhole}
    data-step-more
  >
    {#if whole}<ChevronUp size={14} class="text-faint" />{t(
        'work.showLess',
      )}{:else if body.kind === 'terminal'}<ChevronUp size={14} class="text-faint" />{more}{:else}<ChevronDown
        size={14}
        class="text-faint"
      />{more}{/if}
  </Pressable>
{/snippet}

<div
  class={cn(
    'min-w-0 overflow-hidden rounded-lg border border-line corner-lg',
    body.kind === 'terminal' ? 'surface-side' : 'surface-card',
  )}
  data-step-body={body.kind}
>
  {#if why || denial?.hiddenCharacters}
    <div class="grid gap-1 px-card-in py-2 text-row" data-step-denied>
      {#if why}<p class="wrap-anywhere text-muted italic">“<VisibleText text={why} />”</p>{/if}
      {#if denial?.hiddenCharacters}<p class="text-label text-attention">{t('work.deniedHidden')}</p>{/if}
    </div>
  {/if}
  {#if body.kind === 'code'}
    <div class="py-1.5 font-mono text-caption leading-name select-text">
      {#each body.lines as line (line.n)}
        <div class="flex min-w-0 pr-card-in">
          <span class="w-11 shrink-0 pr-3.5 text-right text-faint tabular-nums select-none">{line.n}</span>
          <CutText text={line.text} pre />
        </div>
      {/each}
    </div>
  {:else if body.kind === 'diff'}
    {#if diffShown.length > 0}
      <div class="py-1.5">
        <DiffRows
          rows={diffShown}
          path={file}
          syntax={loadSyntax}
          label={t('work.changesOf', { path: file ?? '' })}
          gutter={hunked ? 'both' : 'none'}
        >
          {#snippet text(content)}<VisibleText text={content} />{/snippet}
        </DiffRows>
      </div>
    {/if}
  {:else if body.kind === 'terminal'}
    {#if body.command}
      <pre
        class="m-0 border-b border-line px-card-in py-2.5 font-mono text-caption wrap-anywhere whitespace-pre-wrap select-text"
        data-step-command><span class="text-faint select-none">$ </span><span class="text-fg"
          ><VisibleText text={body.command} /></span
        ></pre>
    {/if}
    {#if (more || shrinks) && onWhole}{@render toggle()}{/if}
    {#if output}
      <div class="group/output relative">
        <pre
          class="m-0 px-card-in py-2.5 font-mono text-caption wrap-anywhere whitespace-pre-wrap text-muted select-text"
          data-tool-output><OutputText text={output} /></pre>
        <!-- All of it, also what is cut from the top. In the box's corner: 7 from its top as from its
             end (the border's pixel in it), round with its corner: the box's 14 less the 6 inside its
             border (the scale has no step for that pixel); in an output of one line 7 from its foot
             too. -->
        <span
          class="absolute top-1.5 right-1.5 nested-1.5 opacity-0 group-hover/output:opacity-100 focus-within:opacity-100 pointer-coarse:opacity-100"
        >
          <CopyButton
            text={() => everything}
            label={t('work.copyOutput')}
            size="sm"
            corner="nested"
            data-copy-output
          />
        </span>
      </div>
    {/if}
    {#if body.exit !== null}
      <p
        class={cn('px-card-in py-1.5 font-mono text-caption text-error', output && 'border-t border-line')}
        data-step-exit={body.exit}
      >
        {t('work.exitCode', { code: body.exit })}
      </p>
    {/if}
  {:else if body.kind === 'hits'}
    <div class="py-1">
      {#each body.rows as row, i (i)}
        {#if row.kind === 'file'}
          <div class="flex h-7 min-w-0 items-center gap-icon px-card-in text-row whitespace-nowrap">
            <FileCode size={14} class="shrink-0 text-faint" />
            <!-- The name whole; its folder gives way from its start first. -->
            <CutText text={baseName(row.path)} />
            <CutText
              text={relativePath(row.path, cwd).slice(0, -baseName(row.path).length).replace(/\/$/u, '')}
              at="start"
              class="flex-1 text-label text-faint"
            />
            {#if row.count > 0}<span class="shrink-0 text-label text-faint tabular-nums">
                {row.count}
              </span>{/if}
          </div>
        {:else}
          <div class="flex min-w-0 pr-card-in font-mono text-caption leading-name">
            <span class="w-11 shrink-0 pr-3.5 text-right text-faint tabular-nums">{row.line}</span>
            <CutText text={row.text} pre class="text-muted" />
          </div>
        {/if}
      {/each}
    </div>
  {:else if body.kind === 'links'}
    <ul class="grid gap-1 px-card-in py-2 text-row">
      {#each body.links as link, i (i)}
        <li class="flex min-w-0 items-baseline gap-2">
          <Pressable class="link min-w-0 rounded-xs text-left" onclick={() => linkDialog.request(link.url)}>
            <VisibleCut text={link.title} />
          </Pressable>
          <span class="shrink-0 text-label text-faint">{hostOf(link.url)}</span>
        </li>
      {/each}
    </ul>
  {:else if body.kind === 'page'}
    {#if body.lines.length > 0}
      <p class="px-card-in py-2.5 text-row wrap-anywhere whitespace-pre-line text-muted select-text">
        <VisibleText text={body.lines.join('\n')} />
      </p>
    {/if}
    {#if address}
      <Pressable
        class="flex h-7 w-full min-w-0 items-center gap-1.5 border-t border-line px-card-in text-left text-label text-muted over:bg-hover over:text-fg"
        onclick={() => linkDialog.request(address ?? '')}
        data-step-browser
      >
        <ExternalLink size={14} class="shrink-0 text-faint" />
        <span class="shrink-0">{t('work.openInBrowser')}</span>
        <CutText text={hostOf(address)} class="text-faint" />
      </Pressable>
    {/if}
  {:else if body.kind === 'todo'}
    <div class="px-card-in py-2">
      {#if call}<TodoItems input={call.input} />{/if}
    </div>
  {:else if body.kind === 'agent' && agent}
    <div class="grid gap-1.5 px-card-in pt-2.5 pb-2" data-step-agent>
      {#if agentSays}<CutText text={agentSays} class="text-label text-faint tabular-nums" />{/if}
      {#if doing}
        <div class="flex min-w-0 items-center gap-2 text-row whitespace-nowrap">
          <span class="shimmer shrink-0">{doing.word}</span>
          {#if doing.target}<VisibleCut text={doing.target} class="font-mono text-caption text-muted" />{/if}
        </div>
      {:else if report}
        <div class="line-clamp-4 text-row"><Markdown text={report} class="md-muted" /></div>
      {:else if agent.error}
        <p class="text-row wrap-anywhere text-error"><VisibleText text={agent.error} /></p>
      {/if}
    </div>
  {:else if body.kind === 'text'}
    <div class="grid gap-1 px-card-in py-2">
      {#each body.args as [k, v] (k)}
        <div class="flex min-w-0 gap-2.5 font-mono text-caption leading-name">
          <span class="shrink-0 text-faint">{k}</span><VisibleCut text={v} class="text-muted" />
        </div>
      {/each}
      {#if body.lines.length > 0}
        <pre
          class={cn(
            'm-0 font-mono text-caption leading-name wrap-anywhere whitespace-pre-wrap select-text',
            red ? 'text-error' : 'text-muted',
          )}
          data-tool-output><OutputText text={body.lines.join('\n')} /></pre>
      {/if}
    </div>
  {/if}
  {#if pdf && file}
    <div class="px-card-in py-2">
      {#await import('./cards/PdfCard.svelte') then m}<m.default facts={pdf} path={file} {images} />{/await}
    </div>
  {:else if images.length > 0}
    <div class="px-card-in py-2">
      {#await import('./cards/ImageStrip.svelte') then m}<m.default {images} />{/await}
    </div>
  {/if}
  {#if resources.length > 0}
    <div class="px-card-in py-2">
      {#await import('./cards/ResourceLinks.svelte') then m}<m.default links={resources} />{/await}
    </div>
  {/if}
  {#if whole && call?.result?.truncated}
    <p class="border-t border-line px-card-in py-1.5 text-label text-muted">
      {t('work.outputCut', { size: formatBytes(call.result.bytes) })}
    </p>
  {/if}
  {#if body.kind !== 'terminal' && (more || shrinks) && onWhole}
    <div class="border-t border-line">{@render toggle()}</div>
  {/if}
</div>
