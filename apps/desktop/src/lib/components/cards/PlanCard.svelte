<script lang="ts">
  // A plan card: the plan's first lines, which open the whole plan
  // as a document of the chat, and Approve with the mode the work goes on in, or Keep planning. What
  // is typed is never lost: Keep planning sends it as the feedback, Approve sends it as the next
  // message on the same click (only once the answer went; one that cannot go waits in the draft). A
  // plain approve leaves plan mode for the mode before it, so the mode picked here, Ask first too, is
  // set on the same click right after the answer unless the CLI offered it as its own option; one
  // that could not be set says so. A plan with hidden characters, or one the CLI advises against,
  // opens on Keep planning and no key approves it.
  import { untrack } from 'svelte';
  import { Button, DecisionFrame, Menu, Pressable } from '@monolith/design-system';
  import { ChevronRight, ClipboardList } from '@monolith/design-system/icons';
  import { cardLines, guardText } from '$lib/cards/decision';
  import {
    answerFor,
    cardGuard,
    optionGroups,
    PLAN_MODES,
    planApproval,
    planText,
    type PlanMode,
  } from '$lib/cards/model';
  import { autoAvailable, findModel, modelTitle } from '$lib/chat/models';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { POP_WIDTH } from '@monolith/design-system/sizes';
  import { app, keymap, layout, policy, sessions } from '$lib/stores';
  import Markdown from '../markdown/Markdown.svelte';
  import type { CardProps } from './frame';
  import KeyedButton from './KeyedButton.svelte';
  import ReasonInput from './ReasonInput.svelte';

  let {
    entry,
    gate,
    context,
    before,
    after,
    excerpt = true,
  }: CardProps & {
    /** Its first lines and Open the plan; not under the plan's own document, which shows it whole. */
    excerpt?: boolean;
  } = $props();
  const t = i18n.t;

  let request = $derived(entry.request);
  const draft = untrack(() => sessions.cards.draft(entry.request, () => ({})));
  let plan = $derived(planText(request));
  let views = $derived(optionGroups(request));
  let keep = $derived(views.main.find((v) => v.option.kind === 'deny') ?? null);
  let guard = $derived(cardGuard(request));
  let lines = $derived(cardLines(request, { cwd: null, agent: null }));
  let sending = $derived(entry.status === 'sending');
  let pressed = $state<'approve' | 'keep' | null>(null);
  $effect(() => {
    if (!sending) pressed = null;
  });
  let caps = $derived(keymap.caps('card.allow'));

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
    const notSet = t('card.plan.modeFailed', { mode: t(MODE[mode]) });
    pressed = 'approve';
    const ok = await sessions.answer(request.id, answerFor(view, null, ''));
    if (!ok) {
      pressed = null;
      return;
    }
    // The card is gone now: what follows uses only what was read above.
    if (how.thenMode !== null) await sessions.setModeAfterPlan(sessionId, how.thenMode, notSet);
    if (feedback !== '') await sessions.sendText(sessionId, feedback, true);
  }

  async function keepPlanning(): Promise<void> {
    if (!keep || entry.status !== 'open') return;
    pressed = 'keep';
    const ok = await sessions.answer(request.id, answerFor(keep, null, draft.feedback));
    if (!ok) pressed = null;
  }

  export function allow(): boolean {
    if (!guard.keyApprove || sending) return false;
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

{#snippet lineRows()}
  {#each lines as line, i (i)}
    {#if line.kind === 'guard'}
      <p class="text-attention" data-card-line="guard">{guardText(line.why, t)}</p>
    {/if}
  {/each}
{/snippet}

<DecisionFrame
  title={t('card.title.plan')}
  {context}
  {before}
  {after}
  role="group"
  tabindex={-1}
  class="min-h-0"
  aria-describedby={excerpt ? id : undefined}
  sub={lines.length > 0 ? lineRows : undefined}
  data-decision="plan"
  data-measure="decision"
>
  {#if excerpt}<div {id} class="group/plan relative grid gap-2" data-plan-excerpt>
      <div
        class="relative max-h-excerpt overflow-hidden rounded-md border border-line surface-ground px-card-in py-2.5"
        inert
      >
        <Markdown text={plan} />
        <div
          class="pointer-events-none absolute inset-x-0 bottom-0 h-10 bg-linear-to-t from-ground to-transparent"
        ></div>
      </div>
      <div class="flex min-h-control-sm items-center gap-icon text-muted group-hover/plan:text-fg">
        <ClipboardList size={16} class="shrink-0" />
        <span>{t('card.plan.open')}</span>
        <ChevronRight size={14} class="shrink-0" />
      </div>
      <!-- The whole of it opens the plan; its ring is inside it, where the card's body cannot cut it. -->
      <Pressable
        inset
        class="absolute inset-0 rounded-md"
        aria-label={t('card.plan.open')}
        onclick={openPlan}
        data-plan-open
      ></Pressable>
    </div>{/if}

  {#snippet actions()}
    <KeyedButton
      label={t('card.plan.approve')}
      variant={guard.denyFirst ? 'quiet' : 'primary'}
      keys={guard.denyFirst ? undefined : caps}
      disabled={gate.shut || (sending && pressed !== 'approve')}
      busy={pressed === 'approve'}
      onclick={(e: MouseEvent) => {
        if (gate.takes(e)) void approve();
      }}
      data-card-allow
    />
    <Menu.Root kind="pick">
      <Menu.Trigger disabled={sending}>
        {#snippet child({ props })}
          <Button {...props} variant="ghost" size="chip" chevron data-plan-mode>
            {t('card.plan.then', { mode: t(MODE[draft.planMode]) })}
          </Button>
        {/snippet}
      </Menu.Trigger>
      <Menu.Content width={POP_WIDTH.sm} side="top" align="start" label={t('card.plan.thenLabel')}>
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
    >
      {#if keep}
        <Button
          variant="outline"
          class="ml-auto"
          disabled={gate.shut || (sending && pressed !== 'keep')}
          busy={pressed === 'keep'}
          onclick={(e: MouseEvent) => {
            if (gate.takes(e)) refuse();
          }}
          data-card-deny
          data-card-focus={guard.denyFirst ? '' : undefined}
        >
          {t('card.plan.keep')}
        </Button>
      {/if}
    </ReasonInput>
    {#if entry.error}
      <p class="basis-full text-label text-error select-text" role="alert" data-card-error>
        {t('card.error', { message: entry.error.message })}
      </p>
    {/if}
  {/snippet}
</DecisionFrame>
