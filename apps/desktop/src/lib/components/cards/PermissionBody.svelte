<script lang="ts">
  // The body of an open permission card (brief 8.4, ux-audit P0-4): the command or target in
  // full, the CLI's own description, why it asks ("Asked because of a rule …", P23), where
  // it comes from (an MCP server and its source, the subagent, G12), the blocked path, and
  // the full input: edits as a diff, everything else as JSON. Bash and Read start with the
  // JSON closed (their command line is the whole request); big diffs start collapsed
  // (CU-21). Hidden characters show as tokens everywhere (BT-06).
  import Braces from '@lucide/svelte/icons/braces';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import FileDiff from '@lucide/svelte/icons/file-diff';
  import { untrack } from 'svelte';
  import { editDiffs } from '$lib/cards/diff';
  import {
    askedBecause,
    commandText,
    inputStartsOpen,
    permissionPayload,
    prettyJson,
  } from '$lib/cards/model';
  import { i18n } from '$lib/i18n/index.svelte';
  import { sessions } from '$lib/stores';
  import { cn } from '$lib/utils';
  import CodeBlock from './CodeBlock.svelte';
  import DiffView from './DiffView.svelte';
  import type { CardBodyProps } from './variants';
  import VisibleText from './VisibleText.svelte';

  let { entry }: CardBodyProps = $props();
  const t = i18n.t;

  let request = $derived(entry.request);
  let perm = $derived(permissionPayload(request));
  let shell = $derived(perm.tool === 'Bash' || perm.tool === 'PowerShell');
  let command = $derived(commandText(perm.tool, perm.input));
  // The CLI's description, else the one the call carries (Bash's `description`).
  let described = $derived.by(() => {
    if (perm.description) return perm.description;
    const f = perm.input as Record<string, unknown> | null;
    return f && typeof f === 'object' && typeof f.description === 'string' && f.description.trim() !== ''
      ? f.description.trim()
      : null;
  });
  let because = $derived(askedBecause(perm));
  let diffs = $derived(editDiffs(perm.tool, perm.input));
  // The user's toggles; the start depends only on the tool (a card never changes request).
  let inputOpen = $state(untrack(() => inputStartsOpen(permissionPayload(entry.request).tool)));
  let inputView = $state<'diff' | 'json'>('diff');

  // Which subagent asks (orchestration G12): the call's row, its parent, else the agent id.
  let agent = $derived.by(() => {
    const timeline = sessions.get(request.sessionId)?.timeline;
    const sub = timeline?.subagentOf(perm.toolUseId, perm.parentToolUseId, perm.agentId) ?? null;
    const name = sub?.agentType || perm.agentType;
    if (name) {
      return sub?.description
        ? t('card.fromSubagent.described', { name, description: sub.description })
        : t('card.fromSubagent', { name });
    }
    return perm.agentId ? t('card.fromSubagent.unknown', { id: perm.agentId.slice(0, 12) }) : null;
  });
  let ruleSource = $derived(
    because?.kind === 'rule'
      ? because.sourceKey
        ? t(because.sourceKey)
        : t('card.ruleSource.other', { source: because.source || '?' })
      : '',
  );
  let blocked = $derived(perm.blockedPath && perm.blockedPath !== command ? perm.blockedPath : null);
</script>

{#if command}
  {#if shell}
    <pre
      class="max-h-40 overflow-auto rounded-lg border border-border bg-background px-3 py-2 font-mono text-[12.5px] leading-5 whitespace-pre-wrap text-foreground select-text [overflow-wrap:anywhere]"
      data-card-command><span class="text-faint select-none">$ </span><VisibleText text={command} /></pre>
  {:else}
    <p class="font-mono text-[12.5px] leading-5 break-all text-foreground select-text" data-card-command>
      <VisibleText text={command} />
    </p>
  {/if}
{/if}
{#if described}
  <p class="-mt-1.5 text-[12.5px] leading-[18px] text-body select-text"><VisibleText text={described} /></p>
{/if}
{#if because || agent || perm.server || blocked}
  <div class="-mt-1 flex flex-col gap-0.5 text-[12px] leading-[18px] text-muted-foreground select-text">
    {#if because?.kind === 'rule'}
      <p data-card-reason="rule">
        {t('card.askRule', { source: ruleSource, rule: '' })}<code class="font-mono text-body">
          <VisibleText text={because.rule} />
        </code>
      </p>
    {:else if because}
      <p data-card-reason="reason">
        {t('card.reason', { reason: '' })}<VisibleText text={because.reason} />
      </p>
    {/if}
    {#if blocked}
      <p class="font-mono break-all">{t('card.blockedPath', { path: '' })}<VisibleText text={blocked} /></p>
    {/if}
    {#if perm.server || agent}
      <p data-card-origin>
        {#if perm.server}{t('card.mcpServer', { name: perm.server })}{#if perm.serverSource}<span
              class="text-faint"
            >
              ({t('card.mcpSource', { source: perm.serverSource })})
            </span>{/if}{/if}
        {#if perm.server && agent}<span class="text-faint"> · </span>{/if}
        {#if agent}<span data-card-agent>{agent}</span>{/if}
      </p>
    {/if}
  </div>
{/if}
<div>
  <div class="mb-1.5 flex items-center gap-1">
    <button
      type="button"
      class="flex items-center gap-1 rounded-md py-0.5 pr-1.5 text-[12px] text-muted-foreground hover:text-foreground"
      aria-expanded={inputOpen}
      onclick={() => (inputOpen = !inputOpen)}
      data-card-input-toggle
    >
      <ChevronRight class={cn('size-3.5 transition-transform duration-150', inputOpen && 'rotate-90')} />
      {t('card.fullInput')}
    </button>
    {#if inputOpen && diffs}
      <span class="flex-1"></span>
      <div class="flex items-center gap-0.5 rounded-md border border-border p-0.5" role="group">
        <button
          type="button"
          aria-pressed={inputView === 'diff'}
          class="flex h-6 items-center gap-1 rounded-[5px] px-2 text-[11.5px] text-muted-foreground aria-pressed:bg-selected aria-pressed:text-foreground"
          onclick={() => (inputView = 'diff')}
        >
          <FileDiff class="size-3" />{t('card.view.diff')}
        </button>
        <button
          type="button"
          aria-pressed={inputView === 'json'}
          class="flex h-6 items-center gap-1 rounded-[5px] px-2 text-[11.5px] text-muted-foreground aria-pressed:bg-selected aria-pressed:text-foreground"
          onclick={() => (inputView = 'json')}
        >
          <Braces class="size-3" />{t('card.view.json')}
        </button>
      </div>
    {/if}
  </div>
  {#if inputOpen}
    {#if diffs && inputView === 'diff'}
      <DiffView {diffs} />
    {:else}
      <CodeBlock text={prettyJson(perm.input)} label={t('card.fullInput')} />
    {/if}
  {/if}
</div>
