<script lang="ts">
  // What a Workflow call would run (docs/design/redesign/chat.md 2.13): its name and description, its
  // planned phases as rows, where it comes from (a saved name, a file), and the script and input on a
  // click. Only what the call's input says; the card's buttons answer it.
  import { CardList, CodeBlock, MonoText, Pressable } from '$lib/components/ui';
  import { ChevronDown, ChevronRight } from '$lib/components/ui/icons';
  import type { WorkflowPlan } from '$lib/activity/workflow';
  import { prettyJson } from '$lib/cards/model';
  import { visibleRuns, visibleText } from '$lib/cards/visibleText';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { Value } from '$lib/ipc/client';
  import VisibleText from './VisibleText.svelte';

  let { plan, input }: { plan: WorkflowPlan; input: Value } = $props();
  const t = i18n.t;

  let args = $derived.by((): Value | null => {
    const f = input;
    return f !== null && typeof f === 'object' && !Array.isArray(f) && f.args !== undefined ? f.args : null;
  });
  let open = $state(false);
  let script = $derived(plan.script ?? '');
  let argsText = $derived(args === null ? '' : prettyJson(args));
</script>

<div class="grid gap-3" data-workflow-card={plan.name || 'unnamed'}>
  {#if plan.name || plan.description}
    <div class="grid gap-0.5 select-text">
      {#if plan.name}<MonoText text={visibleText(plan.name)} data-workflow-name />{/if}
      {#if plan.description}<p class="text-label text-muted wrap-anywhere">
          <VisibleText text={plan.description} />
        </p>{/if}
    </div>
  {/if}
  {#if plan.source === 'name' && !plan.script}
    <p class="text-label text-muted">{t('card.workflow.saved', { name: visibleText(plan.name) })}</p>
  {:else if plan.source === 'scriptPath' && plan.scriptPath}
    <p class="text-label wrap-anywhere text-muted">
      {t('card.workflow.file', { path: visibleText(plan.scriptPath) })}
    </p>
  {/if}

  {#if plan.phases}
    <CardList label={t('card.workflow.phases')} data-workflow-phases>
      {#each plan.phases as phase, i (i)}
        <div class="flex min-h-[30px] items-center px-[13px] py-[5px] wrap-anywhere">
          <VisibleText text={phase} />
        </div>
      {/each}
      {#if plan.morePhases > 0}
        <div class="flex min-h-[30px] items-center px-[13px] py-[5px] text-muted">
          {t('card.workflow.phases.more', { count: plan.morePhases })}
        </div>
      {/if}
    </CardList>
  {:else}
    <p class="text-label text-muted" data-workflow-phases="none">{t('card.workflow.phases.none')}</p>
  {/if}

  {#if script || args !== null}
    <div class="grid gap-2">
      <Pressable
        class="flex min-h-[26px] w-fit items-center gap-[9px] rounded-sm text-muted over:text-fg"
        aria-expanded={open}
        onclick={() => (open = !open)}
        data-workflow-script-toggle
      >
        <span>{t(script ? 'card.workflow.script' : 'card.workflow.args')}</span>
        {#if open}<ChevronDown size={14} />{:else}<ChevronRight size={14} />{/if}
      </Pressable>
      {#if open}
        {#if script}<CodeBlock code={visibleText(script)} runs={visibleRuns(script)} language="js" />{/if}
        {#if args !== null}<CodeBlock
            code={visibleText(argsText)}
            runs={visibleRuns(argsText)}
            language="json"
          />{/if}
      {/if}
    </div>
  {/if}
</div>
