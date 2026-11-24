<script lang="ts">
  // The body of a Workflow call's approval card (W3-01c; workflows.md "Approve the plan
  // before it runs": Desktop's card shows the name, the phase list and a token caution with
  // Once, Always and Deny). It shows what the call's input says and nothing more: the
  // workflow's name and description, its planned phases from the script's literal `meta`
  // (or that the request does not list them), where the workflow comes from (an inline
  // script, a saved name, a file, a relaunch), the usage caution, the Ultracode note while
  // the chat's Ultracode is on, and the full script and input on a click. The buttons stay
  // the runtime's options, answered only on the user's click (InteractionCard, C4).
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
  import { workflowPlan } from '$lib/activity/workflow';
  import { cardHeadline, permissionPayload, prettyJson } from '$lib/cards/model';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { Value } from '$lib/ipc/client';
  import { sessions } from '$lib/stores';
  import { chipView } from '$lib/stores/options.svelte';
  import { cn } from '$lib/utils';
  import CodeBlock from './CodeBlock.svelte';
  import type { CardBodyProps } from './variants';
  import VisibleText from './VisibleText.svelte';

  let { entry }: CardBodyProps = $props();
  const t = i18n.t;

  let perm = $derived(permissionPayload(entry.request));
  let plan = $derived(workflowPlan(perm.input));
  // The name once: the card's title names it already unless the CLI's own sentence does not.
  let showName = $derived(!!plan.name && !cardHeadline(entry.request).includes(plan.name));
  let args = $derived.by((): Value | null => {
    const f = perm.input;
    return f !== null && typeof f === 'object' && !Array.isArray(f) && f.args !== undefined ? f.args : null;
  });
  let live = $derived(sessions.get(entry.request.sessionId));
  let ultracode = $derived.by(() => {
    const view = live ? chipView(live, false) : null;
    return view !== null && view.ultracode && !view.ultracodeOff;
  });
  let scriptOpen = $state(false);
</script>

<div class="flex flex-col gap-2.5" data-workflow-card={plan.name || 'unnamed'}>
  {#if showName}
    <p class="flex min-w-0 items-baseline gap-2 text-[13px]">
      <code class="min-w-0 truncate font-mono text-[12.5px] text-foreground" data-workflow-name>
        <VisibleText text={plan.name} />
      </code>
      {#if plan.description}
        <span class="min-w-0 flex-1 truncate text-body select-text" title={plan.description}>
          <VisibleText text={plan.description} />
        </span>
      {/if}
    </p>
  {:else if plan.description}
    <p class="text-[12.5px] leading-[18px] text-body select-text"><VisibleText text={plan.description} /></p>
  {/if}

  {#if plan.source === 'name'}
    <p class="text-[12px] leading-[18px] text-muted-foreground">
      {t('card.workflow.saved', { name: plan.name })}
    </p>
  {:else if plan.source === 'scriptPath' && plan.scriptPath}
    <p class="font-mono text-[12px] leading-[18px] break-all text-muted-foreground select-text">
      {t('card.workflow.file', { path: '' })}<VisibleText text={plan.scriptPath} />
    </p>
  {/if}
  {#if plan.resumeFromRunId}
    <p class="text-[12px] leading-[18px] text-muted-foreground">
      {t('card.workflow.resume', { run: plan.resumeFromRunId })}
    </p>
  {/if}

  <div>
    <p class="mb-1 text-[11px] font-medium tracking-wide text-faint uppercase">{t('card.workflow.phases')}</p>
    {#if plan.phases}
      <ol class="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[12.5px]" data-workflow-phases>
        {#each plan.phases as phase, i (i)}
          {#if i > 0}<li class="text-faint" aria-hidden="true">→</li>{/if}
          <li class="flex items-center gap-1.5 rounded-md border border-border bg-background px-2 py-0.5">
            <span class="text-[11px] text-faint tabular-nums">{i + 1}</span>
            <span class="text-body"><VisibleText text={phase} /></span>
          </li>
        {/each}
        {#if plan.morePhases > 0}
          <li class="text-[12px] text-faint">{t('card.workflow.phases.more', { count: plan.morePhases })}</li>
        {/if}
      </ol>
    {:else}
      <p class="text-[12.5px] text-muted-foreground" data-workflow-phases="none">
        {t('card.workflow.phases.none')}
      </p>
    {/if}
  </div>

  <p
    class="flex items-start gap-2 rounded-lg border border-state-attention/30 bg-state-attention/8 px-2.5 py-2 text-[12px] leading-[18px] text-body"
    data-workflow-caution
  >
    <TriangleAlert class="mt-px size-3.5 shrink-0 text-state-attention" />
    <span>{t('card.workflow.caution')}</span>
  </p>
  {#if ultracode}
    <p class="text-[12px] leading-[18px] text-muted-foreground" data-workflow-ultracode>
      {t('card.workflow.ultracode')}
    </p>
  {/if}

  {#if plan.script || args !== null}
    <div>
      <button
        type="button"
        class="mb-1.5 flex items-center gap-1 rounded-md py-0.5 pr-1.5 text-[12px] text-muted-foreground hover:text-foreground"
        aria-expanded={scriptOpen}
        onclick={() => (scriptOpen = !scriptOpen)}
        data-workflow-script-toggle
      >
        <ChevronRight class={cn('size-3.5 transition-transform duration-150', scriptOpen && 'rotate-90')} />
        {t(plan.script ? 'card.workflow.script' : 'card.workflow.args')}
      </button>
      {#if scriptOpen}
        <div class="flex flex-col gap-2">
          {#if plan.script}<CodeBlock text={plan.script} label={t('card.workflow.script')} />{/if}
          {#if args !== null}<CodeBlock text={prettyJson(args)} label={t('card.workflow.args')} />{/if}
        </div>
      {/if}
    </div>
  {/if}
</div>
