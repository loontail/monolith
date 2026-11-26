<script lang="ts">
  // Exactly what adding a server runs (context-tools.md 2.8; D5): the commands, what Claude Code reads
  // on its standard input (secrets masked), what it then starts or connects to, the values' names and
  // its warnings. The core built all of it; no value it was given leaves it unmasked.
  import { CodeBlock } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { MessageKey } from '$lib/i18n/index.svelte';
  import type { McpPlan } from '$lib/tools/port';
  import { blockKey, noteKey } from '$lib/tools/servers';

  let { plan }: { plan: McpPlan } = $props();
  const t = i18n.t;

  const show = (a: string) => (a !== '' && !/[\s"'`]/u.test(a) ? a : JSON.stringify(a));
  let commands = $derived(plan.commands.map((c) => [c.program, ...c.args].map(show).join(' ')).join('\n'));
  let writes = $derived(plan.writes.map((w) => t(`tools.write.${w}` as MessageKey)).join(', '));
  let source = $derived(
    plan.runs?.downloads === 'container' ? t('tools.source.container') : (plan.runs?.downloads ?? ''),
  );
  let notes = $derived(
    plan.notes
      .map((n) => noteKey(n))
      .filter((k): k is MessageKey => k !== null)
      .map((k) => t(k, { source })),
  );
</script>

<div class="grid min-w-0 gap-2.5" data-tools-mcp-plan>
  {#if plan.blocked}
    <p class="text-error" role="alert" data-tools-blocked={plan.blocked.code}>{t(blockKey(plan.blocked))}</p>
  {/if}
  <p class="text-muted">
    {plan.folderPath ? t('tools.review.in', { path: plan.folderPath }) : t('tools.review.account')}
  </p>
  <CodeBlock code={commands} data-command-line />
  {#if plan.stdin}
    <p class="text-muted">{t('tools.review.stdin')}</p>
    <div class="max-h-48 overflow-y-auto">
      <CodeBlock code={plan.stdin} language="json" data-tools-stdin />
    </div>
  {/if}
  {#if plan.runs}
    <p class="text-muted">
      {plan.runs.kind === 'url' ? t('tools.review.connects') : t('tools.review.starts')}
    </p>
    <CodeBlock code={plan.runs.url ?? plan.runs.words.join(' ')} data-tools-runs={plan.runs.kind} />
  {/if}
  {#if plan.fields.length > 0}
    <p class="text-muted" data-tools-fields>
      {t('tools.review.values', { names: plan.fields.map((f) => f.name).join(', ') })}
    </p>
  {/if}
  {#each notes as note (note)}
    <p class="text-attention" data-warning>{note}</p>
  {/each}
  <p class="text-muted">{t('tools.review.writes', { files: writes })}</p>
</div>
