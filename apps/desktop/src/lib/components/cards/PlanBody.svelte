<script lang="ts">
  // The body of an open plan card (ux-audit P1-6): the plan as a document in its own
  // scrolling pane, so the card's header and buttons stay in place, a link to the Plan tab,
  // and the mode to continue in after Approve, picked here and sent with Approve on the same
  // click (Manual, Accept edits, Auto when the model has it and policy allows it).
  import PanelRight from '@lucide/svelte/icons/panel-right';
  import { untrack } from 'svelte';
  import { PLAN_MODES, planText, type PlanMode } from '$lib/cards/model';
  import { autoAvailable, findModel } from '$lib/chat/models';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { app, policy, sessions, ui } from '$lib/stores';
  import { cn } from '$lib/utils';
  import Markdown from '../markdown/Markdown.svelte';
  import type { CardBodyProps } from './variants';

  let { entry }: CardBodyProps = $props();
  const t = i18n.t;

  // The card's draft (CU-08), the one InteractionCard created: the mode goes with Approve.
  const draft = untrack(() => sessions.cards.draft(entry.request, () => ({})));

  let request = $derived(entry.request);
  let plan = $derived(planText(request));
  let open = $derived(entry.status === 'open' || entry.status === 'sending');

  let chat = $derived(app.chat(request.sessionId)?.session);
  let live = $derived(sessions.get(request.sessionId));
  let model = $derived(
    findModel(
      sessions.catalog(live, chat?.profileId ?? null),
      live?.options.model ?? null,
      live?.init?.model ?? null,
    ),
  );
  let autoPolicy = $derived(policy.autoOff(chat?.profileId ?? null, chat?.projectId ?? null));
  let autoWhy = $derived<MessageKey | null>(
    autoPolicy ? 'card.plan.mode.autoPolicy' : autoAvailable(model) ? null : 'card.plan.mode.autoModel',
  );

  const LABEL: Record<PlanMode, MessageKey> = {
    default: 'card.plan.mode.default',
    acceptEdits: 'card.plan.mode.acceptEdits',
    auto: 'card.plan.mode.auto',
  };

  function pick(mode: PlanMode): void {
    if (mode === 'auto' && autoWhy) return;
    draft.planMode = mode;
  }

  function openTab(): void {
    ui.panelTab = 'plan';
    ui.panelOpen = true;
  }
</script>

<div
  class="max-h-[min(26rem,52vh)] overflow-y-auto rounded-lg border border-border bg-background px-4 py-3"
  data-plan-document
>
  {#if plan}<Markdown text={plan} compact />{:else}<p class="text-[12.5px] text-muted-foreground">
      {t('card.plan.empty')}
    </p>{/if}
</div>
<div class="-mt-1 flex flex-wrap items-center gap-x-4 gap-y-2">
  {#if open}
    <div class="flex items-center gap-2" data-plan-modes>
      <span class="text-[12px] text-muted-foreground" id={`card-${request.id}-mode`}>
        {t('card.plan.continueIn')}
      </span>
      <div
        class="flex items-center gap-0.5 rounded-md border border-border p-0.5"
        role="radiogroup"
        aria-labelledby={`card-${request.id}-mode`}
      >
        {#each PLAN_MODES as mode (mode)}
          {@const off = mode === 'auto' && autoWhy !== null}
          <button
            type="button"
            role="radio"
            aria-checked={draft.planMode === mode}
            aria-disabled={off}
            disabled={entry.status === 'sending'}
            title={off && autoWhy ? t(autoWhy) : undefined}
            class={cn(
              'flex h-6 items-center rounded-[5px] px-2.5 text-[12px] text-muted-foreground aria-checked:bg-selected aria-checked:text-foreground',
              off ? 'cursor-not-allowed opacity-40' : 'hover:text-foreground',
            )}
            data-plan-mode={mode}
            onclick={() => pick(mode)}
          >
            {t(LABEL[mode])}
          </button>
        {/each}
      </div>
    </div>
  {/if}
  <button
    type="button"
    class="flex items-center gap-1.5 text-[12px] text-muted-foreground hover:text-foreground"
    onclick={openTab}
  >
    <PanelRight class="size-3.5" />{t('card.plan.openTab')}
  </button>
</div>
