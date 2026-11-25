<script lang="ts">
  // A plan card (docs/design/redesign/chat.md 2.18): the plan's first lines, which open the whole plan
  // as a document of the chat, and Approve with the mode the work goes on in, or Keep planning. What
  // is typed is never lost: Keep planning sends it as the feedback, Approve sends it as the next
  // message on the same click (only once the answer went). A mode the CLI did not offer as its own
  // option is set on the same click right after the answer; one that could not be set says so.
  import { untrack } from 'svelte';
  import { Button, DecisionFrame, Menu, Pressable } from '$lib/components/ui';
  import { ChevronRight, ClipboardList } from '$lib/components/ui/icons';
  import {
    answerFor,
    optionGroups,
    PLAN_MODES,
    planApproval,
    planText,
    type PlanMode,
  } from '$lib/cards/model';
  import { autoAvailable, findModel, modelTitle } from '$lib/chat/models';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { app, keymap, layout, policy, sessions } from '$lib/stores';
  import Markdown from '../markdown/Markdown.svelte';
  import type { CardProps } from './frame';
  import ReasonInput from './ReasonInput.svelte';

  let { entry, gate, context, before, after }: CardProps = $props();
  const t = i18n.t;

  let request = $derived(entry.request);
  const draft = untrack(() => sessions.cards.draft(entry.request, () => ({})));
  let plan = $derived(planText(request));
  let views = $derived(optionGroups(request));
  let keep = $derived(views.main.find((v) => v.option.kind === 'deny') ?? null);
  let sending = $derived(entry.status === 'sending');
  let pressed = $state<'approve' | 'keep' | null>(null);
  $effect(() => {
    if (!sending) pressed = null;
  });
  let hint = $derived(keymap.caps('card.allow').join(' ') || undefined);

  let chat = $derived(app.chat(request.sessionId)?.session);
  let live = $derived(sessions.get(request.sessionId));
  let model = $derived(
    findModel(
      sessions.catalog(live, chat?.profileId ?? null),
      live?.options.model ?? null,
      live?.init?.model ?? null,
    ),
  );
  let autoWhy = $derived.by((): string | undefined => {
    if (policy.autoOff(chat?.profileId ?? null, chat?.projectId ?? null)) return t('card.plan.autoPolicy');
    if (autoAvailable(model)) return undefined;
    return t('card.plan.autoModel', { model: model ? modelTitle(model) : t('card.mode.default') });
  });

  const MODE: Readonly<Record<PlanMode, MessageKey>> = {
    default: 'card.mode.default',
    acceptEdits: 'card.mode.acceptEdits',
    auto: 'card.mode.auto',
  };

  function openPlan(): void {
    const session = sessions.get(request.sessionId);
    session?.parts.view.showPlan(request.id, session.timeline.plans.length);
    layout.openDoc(request.sessionId, 'plan', t('record.plan'));
  }

  /** Approve: the answer, then the mode where the CLI did not offer it, then the feedback. */
  async function approve(): Promise<void> {
    if (entry.status !== 'open') return;
    const mode: PlanMode = draft.planMode === 'auto' && autoWhy ? 'default' : draft.planMode;
    const how = planApproval(request, mode);
    const view = how && [...views.main, ...views.always].find((v) => v.option.id === how.optionId);
    if (!how || !view) return;
    const feedback = draft.feedback.trim();
    const sessionId = request.sessionId;
    pressed = 'approve';
    const ok = await sessions.answer(request.id, answerFor(view, null, ''));
    if (!ok) {
      pressed = null;
      return;
    }
    if (how.thenMode && how.thenMode !== 'default')
      await sessions.setModeAfterPlan(
        sessionId,
        how.thenMode,
        t('card.plan.modeFailed', { mode: t(MODE[mode]) }),
      );
    if (feedback !== '') await sessions.sendText(sessionId, feedback);
  }

  async function keepPlanning(): Promise<void> {
    if (!keep || entry.status !== 'open') return;
    pressed = 'keep';
    const ok = await sessions.answer(request.id, answerFor(keep, null, draft.feedback));
    if (!ok) pressed = null;
  }

  export function allow(): boolean {
    if (sending) return false;
    void approve();
    return true;
  }

  export function refuse(): boolean {
    if (!keep || sending) return false;
    void keepPlanning();
    return true;
  }

  const id = $props.id();
</script>

<DecisionFrame
  title={t('card.title.plan')}
  {context}
  {before}
  {after}
  role="group"
  tabindex={-1}
  class="min-h-0"
  aria-describedby={id}
  data-decision="plan"
  data-measure="decision"
>
  <div {id} class="relative grid gap-2" data-plan-excerpt>
    <div
      class="relative max-h-[132px] overflow-hidden rounded-md border border-line surface-ground px-[13px] py-2.5"
      inert
    >
      <Markdown text={plan} />
      <div
        class="pointer-events-none absolute inset-x-0 bottom-0 h-10 bg-linear-to-t from-ground to-transparent"
      ></div>
    </div>
    <div class="flex min-h-[26px] items-center gap-[9px] text-muted">
      <ClipboardList size={15} class="shrink-0" />
      <span>{t('card.plan.open')}</span>
      <ChevronRight size={14} class="shrink-0" />
    </div>
    <!-- The whole of it opens the plan. -->
    <Pressable
      class="absolute inset-0 rounded-md"
      aria-label={t('card.plan.open')}
      onclick={openPlan}
      data-plan-open
    ></Pressable>
  </div>

  {#snippet actions()}
    <Button
      variant="primary"
      {hint}
      disabled={!gate.armed || (sending && pressed !== 'approve')}
      busy={pressed === 'approve'}
      onclick={(e: MouseEvent) => {
        if (gate.takes(e)) void approve();
      }}
      data-card-allow
    >
      {t('card.plan.approve')}
    </Button>
    <Menu.Root kind="pick">
      <Menu.Trigger disabled={sending}>
        {#snippet child({ props })}
          <Button {...props} variant="ghost" size="chip" chevron data-plan-mode>
            {t('card.plan.then', { mode: t(MODE[draft.planMode]) })}
          </Button>
        {/snippet}
      </Menu.Trigger>
      <Menu.Content width={200} side="top" align="start" label={t('card.plan.thenLabel')}>
        <Menu.Picks
          value={draft.planMode}
          onchange={(mode: string) => {
            if (PLAN_MODES.includes(mode as PlanMode)) draft.planMode = mode as PlanMode;
          }}
        >
          {#each PLAN_MODES as mode (mode)}
            <Menu.Pick value={mode} why={mode === 'auto' ? autoWhy : undefined}>{t(MODE[mode])}</Menu.Pick>
          {/each}
        </Menu.Picks>
      </Menu.Content>
    </Menu.Root>
    <ReasonInput
      bind:value={draft.feedback}
      placeholder={t('card.plan.feedback')}
      disabled={sending}
      onenter={() => {
        if (gate.armed) refuse();
      }}
    />
    {#if keep}
      <Button
        variant="outline"
        disabled={!gate.armed || (sending && pressed !== 'keep')}
        busy={pressed === 'keep'}
        onclick={(e: MouseEvent) => {
          if (gate.takes(e)) refuse();
        }}
        data-card-deny
      >
        {t('card.plan.keep')}
      </Button>
    {/if}
    {#if entry.error}
      <p class="basis-full text-label text-error select-text" role="alert" data-card-error>
        {t('card.error', { message: entry.error.message })}
      </p>
    {/if}
  {/snippet}
</DecisionFrame>
