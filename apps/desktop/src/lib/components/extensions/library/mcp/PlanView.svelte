<script lang="ts">
  // Exactly what a click will run (W4-07; D5): the commands, what they read, what Claude Code then
  // starts or connects to, the names of the values and which are secrets, and what it writes. The
  // runtime built all of it and masked every secret.
  import Lock from '@lucide/svelte/icons/lock';
  import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { MessageKey } from '$lib/i18n/index.svelte';
  import { commandWords } from '$lib/library/model';
  import { blockKey, noteKey } from '$lib/library/mcpModel';
  import type { McpPlan } from '$lib/library/mcpPort';

  let { plan, warnings = [] }: { plan: McpPlan; warnings?: string[] } = $props();
  const t = i18n.t;
  const code =
    'overflow-x-auto rounded-lg border border-border bg-code px-3 py-2 font-mono text-[12px] leading-5 wrap-anywhere whitespace-pre-wrap text-foreground select-text';
  let writes = $derived(plan.writes.map((w) => t(`mcp.write.${w}` as MessageKey)).join(', '));
  let source = $derived(
    plan.runs?.downloads === 'container' ? t('mcp.source.container') : (plan.runs?.downloads ?? ''),
  );
  let notes = $derived(
    plan.notes
      .map((n) => noteKey(n))
      .filter((k): k is MessageKey => k !== null)
      .map((k) => t(k, { source })),
  );
  let kept = $derived(
    plan.fields.some((f) => !f.reference && f.place !== 'oauth') || (plan.stdin?.includes('•••') ?? false),
  );
</script>

<div class="flex flex-col gap-2" data-mcp-plan>
  {#if plan.blocked}
    <p
      class="flex items-start gap-1.5 text-[12.5px] leading-5 text-body"
      role="alert"
      data-mcp-blocked={plan.blocked.code}
    >
      <Lock class="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />{t(blockKey(plan.blocked))}
    </p>
  {/if}

  <div class="flex flex-col gap-1">
    <p class="text-[12px] text-muted-foreground">
      {t('library.review.runs')},
      {plan.folderPath
        ? t('library.review.project', { path: plan.folderPath })
        : t('library.review.account')}:
    </p>
    <pre class={code} data-command-line>{#each plan.commands as command, i (i)}{i > 0
          ? '\n'
          : ''}{#each commandWords(command) as word, j (j)}{j > 0 ? ' ' : ''}<span
            class="inline-block max-w-full">{word}</span
          >{/each}{/each}</pre>
    {#if plan.stdin}
      <p class="text-[12px] text-muted-foreground">
        {t('mcp.review.stdin')}
      </p>
      <pre class="{code} max-h-40 overflow-y-auto" data-mcp-stdin>{plan.stdin}</pre>
    {/if}
    {#if plan.childEnv.length > 0}
      <p class="text-[12px] text-muted-foreground" data-mcp-child-env>
        {t('mcp.review.childEnv', { names: plan.childEnv.join(', ') })}
      </p>
    {/if}
  </div>

  {#if plan.runs}
    <div class="flex flex-col gap-1" data-mcp-runs={plan.runs.kind}>
      <p class="text-[12px] text-muted-foreground">
        {plan.runs.kind === 'url' ? t('mcp.review.connects') : t('mcp.review.starts')}:
      </p>
      <pre class={code}>{#if plan.runs.url}{plan.runs.url}{:else}{#each plan.runs.words as word, i (i)}{i > 0
              ? ' '
              : ''}<span class="inline-block max-w-full">{word}</span>{/each}{/if}</pre>
    </div>
  {/if}

  {#if plan.fields.length > 0}
    <div class="flex flex-wrap items-center gap-1.5 text-[12px]" data-mcp-fields>
      <span class="text-muted-foreground">{t('mcp.review.values')}:</span>
      {#each plan.fields as f (f.place + f.name)}
        <span
          class="rounded-full border border-border px-1.5 font-mono text-[11px] leading-4.5 text-body"
          data-mcp-field={f.name}
        >
          {f.name}
          <span class="font-sans text-muted-foreground">
            · {t(
              f.reference
                ? 'mcp.review.valueReference'
                : f.secret
                  ? 'mcp.review.valueSecret'
                  : 'mcp.review.valuePlain',
            )}
          </span>
        </span>
      {/each}
    </div>
  {/if}

  {#each [...warnings, ...notes] as text (text)}
    <p class="flex items-start gap-1.5 text-[12.5px] leading-5 text-body" data-warning>
      <TriangleAlert class="mt-0.5 size-3.5 shrink-0 text-state-attention" />{text}
    </p>
  {/each}
  {#if plan.policyUnknown}
    <p class="text-[12px] leading-4.5 text-muted-foreground">{t('mcp.review.policyUnknown')}</p>
  {/if}
  <p class="text-[12px] leading-4.5 text-muted-foreground">
    {t('mcp.review.writes', { files: writes })}
    {#if kept}{t('mcp.review.kept')}{/if}
  </p>
</div>
