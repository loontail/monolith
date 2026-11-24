<script lang="ts">
  // One interaction card (brief 8.4, docs/design/chat-structured.md 3). It always shows the
  // complete request before any decision; its buttons are exactly the runtime's options
  // ("always" ones with their scope named exactly). An "allow" rule can be saved somewhere
  // else than the CLI suggested, but only where the user picks it in its "Save for" menu
  // (user decision 2026-11-23); "for everyone" (the repo's settings) asks once more. There
  // is no hand-back to a terminal: a request nobody answers is denied by the CLI. A card is
  // answerable only while its request is open; then it turns read-only. Nothing here
  // answers on its own (C4): only a click, or a key while this card has focus (Enter, Esc,
  // 1-4; ux-audit P0-4), and no key approves a card that needs the user's own interaction,
  // holds hidden characters or came with `default_to_no` (it opens on Deny instead). Its
  // label, icon and body per kind come from the card-variant registry (./variants.ts); a
  // Workflow call's permission card has its own body there (W3-01c).
  // Where policy allows only managed permission rules, options that save rules are left out
  // (docs/design/policy.md). A permission card links to the chat's Permissions view,
  // filtered to its tool ("View rules…", read-only, W3-07). An elicitation from the chat's
  // own channel (W3-07) shows the server's display copy and its form in the server's order;
  // an answered URL one says whether the server confirmed it yet.
  import Check from '@lucide/svelte/icons/check';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import ChevronLeft from '@lucide/svelte/icons/chevron-left';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import Globe from '@lucide/svelte/icons/globe';
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
  import Users from '@lucide/svelte/icons/users';
  import { untrack } from 'svelte';
  import { Button } from '$lib/components/ui/button/index.js';
  import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
  import {
    answerFor,
    cannotAnswer,
    cardGuard,
    cardHeadline,
    cardKind,
    cardVariant,
    countdown,
    elicitationPayload,
    folderSuggestion,
    isAnswerable,
    keyedOptions,
    keyOption,
    optionGroups,
    permissionPayload,
    planApproval,
    planText,
    prettyJson,
    QUESTION_FREE_TEXT_VERIFIED,
    SCOPE_LABELS,
    SCOPE_PHRASE,
    SCOPE_WHERE,
    withOtherAnswers,
    type CardStatus,
    type OptionView,
    type ScopeView,
  } from '$lib/cards/model';
  import { formModel, initialValues, toFormValues, validate } from '$lib/cards/schemaForm';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { accounts, app, links, permissions, policy, sessions, ui } from '$lib/stores';
  import type { CardEntry } from '$lib/stores/sessions.svelte';
  import { cn } from '$lib/utils';
  import Markdown from '../markdown/Markdown.svelte';
  import CodeBlock from './CodeBlock.svelte';
  import SchemaForm from './SchemaForm.svelte';
  import { CARD_VARIANTS } from './variants';
  import VisibleText from './VisibleText.svelte';

  let {
    entry,
    focus = false,
    variants = CARD_VARIANTS,
  }: { entry: CardEntry; focus?: boolean; variants?: typeof CARD_VARIANTS } = $props();

  const t = i18n.t;
  const statusText: Record<Exclude<CardStatus, 'open' | 'sending' | 'answered'>, MessageKey> = {
    closed: 'card.status.closed',
    expired: 'card.status.expired',
    sessionEnded: 'card.status.sessionEnded',
    completed: 'card.status.completed',
  };

  let request = $derived(entry.request);
  let kind = $derived(cardKind(request.kind));
  let variant = $derived(variants[cardVariant(request)]);
  let chatOf = $derived(app.chat(request.sessionId)?.session);
  $effect(() => {
    void policy.ensure(chatOf?.profileId ?? null, chatOf?.projectId ?? null);
  });
  let rulesOff = $derived(policy.rulesOff(chatOf?.profileId ?? null, chatOf?.projectId ?? null));
  let perm = $derived(permissionPayload(request));
  let guard = $derived(cardGuard(request));
  let groups = $derived(
    optionGroups(request, { rulesOff, onlyOnce: kind === 'permission' && perm.requiresUserInteraction }),
  );
  let unanswerable = $derived(cannotAnswer(request));

  let now = $state(Date.now());
  let expired = $derived(request.expiresAt !== null && request.expiresAt <= now);
  let answerable = $derived(isAnswerable(entry.status, request.expiresAt, now) && !unanswerable);
  let sending = $derived(entry.status === 'sending');
  let shownStatus = $derived<CardStatus>(entry.status === 'open' && expired ? 'expired' : entry.status);
  let readOnly = $derived(shownStatus !== 'open' && shownStatus !== 'sending');

  // The request's expiry counts down on the card in its last 10 minutes; read-only at zero.
  $effect(() => {
    if (request.expiresAt === null || (entry.status !== 'open' && entry.status !== 'sending')) return;
    const timer = setInterval(() => (now = Date.now()), 1000);
    return () => clearInterval(timer);
  });
  let left = $derived(countdown(request.expiresAt, now));

  // What the user types (the form, the free text a deny-kind option carries, the reason box,
  // a plan's mode) is the card's draft in the cards sub-store, so a chat switch or a
  // scroll-out keeps it (CU-08). The form starts from the request this card was opened for
  // (a card never changes request).
  const draft = untrack(() =>
    sessions.cards.draft(entry.request, () => initialValues(formModel(entry.request.form).fields)),
  );

  // Question and elicitation forms (an elicitation's fields in the server's order)
  let form = $derived(
    formModel(request.form, kind === 'elicitation' ? elicitationPayload(request).propertyOrder : null),
  );
  let errors = $derived.by(() => {
    const all = validate(form.fields, draft.values);
    if (!QUESTION_FREE_TEXT_VERIFIED) return all;
    // A question answered in the user's own words needs no choice.
    return Object.fromEntries(Object.entries(all).filter(([k]) => !(draft.other[k] ?? '').trim()));
  });
  let showErrors = $state(false);
  let denyOption = $derived(groups.main.find((o) => o.option.kind === 'deny') ?? null);
  let noteOption = $derived(groups.main.find((o) => o.carriesMessage && o.option.kind === 'deny') ?? null);

  let plan = $derived(kind === 'plan' ? planText(request) : '');
  let elicitation = $derived(kind === 'elicitation' ? elicitationPayload(request) : null);
  // Elicitations offer one Decline (ux-audit P1-6); Cancel stays out when there is one.
  let mainViews = $derived(
    kind === 'elicitation' && groups.main.some((v) => v.option.kind === 'deny')
      ? groups.main.filter((v) => v.option.kind !== 'cancel')
      : groups.main,
  );
  // A permission card that opens on Deny shows Deny first.
  let orderedMain = $derived(
    guard.denyFirst
      ? [
          ...mainViews.filter((v) => v.option.kind === 'deny'),
          ...mainViews.filter((v) => v.option.kind !== 'deny'),
        ]
      : mainViews,
  );
  let keyed = $derived(kind === 'permission' ? keyedOptions(groups) : []);
  let canStop = $derived(kind === 'permission' && perm.route === 'canUseTool' && denyOption !== null);

  // "1 of N" when several requests of this chat wait (ux-audit P1-6).
  let stack = $derived(sessions.get(request.sessionId)?.openCards ?? []);
  let place = $derived(stack.findIndex((c) => c.request.id === request.id));

  let article: HTMLElement | undefined = $state();
  $effect(() => {
    if (!focus || !article) return;
    article.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    // A card that opens on Deny puts the focus there (BT-06, P23).
    const deny = guard.denyFirst ? article.querySelector<HTMLElement>('[data-default-option]') : null;
    (deny ?? article).focus({ preventScroll: true });
    sessions.focusRequest = null;
  });

  let title = $derived(
    kind === 'elicitation' && elicitation
      ? (elicitation.displayTitle ??
          t('card.elicitation.asks', { server: elicitation.displayName ?? elicitation.server }))
      : cardHeadline(request),
  );
  // An answered URL-mode elicitation waits for its server's confirmation.
  let urlConfirm = $derived.by(() => {
    if (kind !== 'elicitation' || !elicitation || elicitation.mode !== 'url') return null;
    if (shownStatus !== 'answered' || entry.answeredWith !== 'open-url' || !elicitation.elicitationId)
      return null;
    const done =
      sessions.get(request.sessionId)?.parts.cards.completed.has(elicitation.elicitationId) ?? false;
    const server = elicitation.displayName ?? elicitation.server;
    return { done, text: t(done ? 'card.elicitation.confirmed' : 'card.elicitation.waiting', { server }) };
  });
  // With the CLI's own sentence as the title, the eyebrow names the tool.
  let eyebrowTool = $derived(
    kind === 'permission' && perm.displayTitle && cardVariant(request) === 'permission' ? perm.tool : null,
  );

  // "Always" rules: where the user chose to save each (the CLI's suggestion until picked).
  let picked = $state<Record<string, string>>({});
  let confirming = $state<string | null>(null);
  const scopeOf = (view: OptionView): string | null => picked[view.option.id] ?? view.scope?.raw ?? null;
  // The default login's user settings are the user's own ~/.claude/settings.json.
  let defaultLogin = $derived.by(() => {
    const profile = app.chat(request.sessionId)?.session.profileId;
    return profile ? accounts.view(profile)?.isDefault === true : false;
  });

  function alwaysLabel(view: OptionView, scope: string | null): string {
    const phrase = scope ? SCOPE_PHRASE[scope] : undefined;
    if (!view.rule || !phrase) return view.option.label;
    return t(scope === 'session' ? 'card.scope.allowSession' : 'card.scope.allowAlways', {
      rule: view.rule,
      phrase: t(phrase),
    });
  }

  function scopeName(scope: ScopeView): string {
    return scope.label ? t(scope.label) : scope.raw;
  }

  function scopeWhere(raw: string): string {
    if (raw === 'userSettings' && defaultLogin) return t('card.scope.userSettings.whereDefault');
    const key = SCOPE_WHERE[raw];
    return key ? t(key) : raw;
  }

  let answeredLabel = $derived.by(() => {
    const option = request.options.find((o) => o.id === entry.answeredWith);
    if (!option) return null;
    const view = [...groups.always, ...groups.main].find((v) => v.option.id === option.id);
    return view && entry.answeredScope ? alwaysLabel(view, entry.answeredScope) : option.label;
  });

  /** An "always" option: saving for everyone (the repo's settings) asks once more. */
  function chooseAlways(view: OptionView): void {
    if (scopeOf(view) === 'projectSettings' && confirming !== view.option.id) {
      confirming = view.option.id;
      return;
    }
    confirming = null;
    void choose(view, scopeOf(view));
  }

  async function choose(
    view: OptionView,
    destination: string | null = null,
    interrupt = false,
  ): Promise<boolean> {
    if (!answerable) return false;
    if (view.carriesForm && Object.keys(errors).length > 0) {
      showErrors = true;
      return false;
    }
    let formValues = view.carriesForm ? toFormValues(form.fields, draft.values) : null;
    if (formValues && kind === 'question') formValues = withOtherAnswers(formValues, draft.other);
    const ok = await sessions.answer(
      request.id,
      answerFor(view, formValues, draft.message, destination, interrupt),
    );
    // A URL-mode elicitation's own option: the address opens only through the confirm
    // dialog (brief 3.2), never directly.
    if (ok && view.option.kind === 'custom' && elicitation?.mode === 'url' && elicitation.url)
      links.request(elicitation.url);
    return ok;
  }

  /**
   * Approve on a plan card: the CLI's own option for the picked mode, else the plain approve
   * and the mode change on the same click (`set_permission_mode`).
   */
  async function approvePlan(): Promise<void> {
    const how = planApproval(request, draft.planMode);
    const view = how && [...groups.main, ...groups.always].find((v) => v.option.id === how.optionId);
    if (!how || !view) return;
    const ok = await choose(view);
    if (ok && how.thenMode) await sessions.setPermissionMode(request.sessionId, how.thenMode);
  }

  function press(view: OptionView): void {
    if (kind === 'plan' && view.option.kind === 'allowOnce') void approvePlan();
    else if (view.option.kind === 'allowSession' || view.option.kind === 'allowAlways') chooseAlways(view);
    else void choose(view);
  }

  /** Keys answer only while this card has focus, and never from a field the user types in. */
  function onkeydown(event: KeyboardEvent): void {
    if (!answerable || sending || event.defaultPrevented) return;
    if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
    const target = event.target as HTMLElement | null;
    // Fields the user types or picks in keep every key; a focused button keeps Enter (it
    // presses itself) but takes Esc and 1-4 for the card.
    if (
      target?.closest(
        'input, textarea, select, [role="menu"], [role="menuitem"], [role="radio"], [role="checkbox"], [role="listbox"], [contenteditable="true"]',
      )
    )
      return;
    if (event.key === 'Enter' && target?.closest('button, a')) return;
    const view = keyOption(
      event.key,
      { main: orderedMain, always: groups.always },
      guard,
      kind === 'permission',
    );
    if (!view) return;
    event.preventDefault();
    // The chat view's Esc (interrupt) must not take the same key.
    event.stopPropagation();
    press(view);
  }

  // A read-only plan can be opened again to re-read it.
  let planOpen = $state(false);

  function tone(view: OptionView): 'default' | 'outline' | 'destructive' | 'ghost' {
    // A card that opens on Deny styles Deny as its default and Allow as a plain button.
    if (guard.denyFirst && view.option.kind === 'deny') return 'default';
    if (view.tone === 'primary') return guard.denyFirst ? 'outline' : 'default';
    if (view.tone === 'danger') return 'destructive';
    return view.tone;
  }

  /** The key hint on a main button: Enter on the first allow-once, Esc on the deny. */
  function keyHint(view: OptionView): string | null {
    if (view === denyOption) return t('card.key.esc');
    if (
      guard.keyApprove &&
      view.option.kind === 'allowOnce' &&
      view === orderedMain.find((v) => v.option.kind === 'allowOnce')
    )
      return t('card.key.enter');
    return null;
  }

  function openPlanTab(): void {
    ui.panelTab = 'plan';
    ui.panelOpen = true;
  }

  const Icon = $derived(variant.icon);
</script>

{#snippet scope(s: ScopeView | null)}
  {#if s}
    <span
      class={cn(
        'inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-px text-[11.5px] leading-[18px]',
        s.shared
          ? 'border-state-attention/40 text-state-attention'
          : 'border-border-strong text-muted-foreground',
      )}
    >
      {#if s.shared}<Users class="size-3" />{/if}
      {scopeName(s)}
    </span>
  {/if}
{/snippet}

{#snippet kbd(text: string | null)}
  {#if text}<kbd
      class="ml-0.5 rounded-[4px] border border-current/25 px-1 font-sans text-[10.5px] leading-4 font-normal opacity-70"
    >
      {text}
    </kbd>{/if}
{/snippet}

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<article
  bind:this={article}
  tabindex="-1"
  aria-labelledby={`card-${request.id}-title`}
  aria-keyshortcuts={readOnly ? undefined : 'Enter Escape 1 2 3 4'}
  data-card-kind={kind}
  data-card-status={shownStatus}
  data-key-approve={guard.keyApprove}
  data-opens-on={guard.denyFirst ? 'deny' : 'card'}
  title={readOnly ? undefined : t('card.keys')}
  class={cn(
    'rounded-xl border bg-card outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
    readOnly
      ? 'border-border'
      : 'border-state-attention/35 shadow-[inset_0_1px_0_0_color-mix(in_srgb,var(--state-attention)_22%,transparent)]',
  )}
  {onkeydown}
>
  <header class={cn('flex items-center gap-2.5 px-4', readOnly ? 'py-2.5' : 'pt-3 pb-2')}>
    <Icon class={cn('size-4 shrink-0', readOnly ? 'text-faint' : 'text-state-attention')} />
    <span class={cn('eyebrow shrink-0', readOnly ? 'text-faint' : 'text-state-attention')}>
      {t(variant.label)}{#if eyebrowTool}<span class="mx-1.5 text-faint">·</span><span class="normal-case">
          {eyebrowTool}
        </span>{/if}
    </span>
    <h3
      id={`card-${request.id}-title`}
      class={cn(
        'min-w-0 truncate text-[13.5px] font-semibold select-text',
        readOnly ? 'shrink text-muted-foreground' : 'flex-1 text-foreground',
      )}
    >
      <VisibleText text={title} />
    </h3>
    {#if readOnly}
      <!-- A closed card is one line: what it was and how it ended. -->
      <span class="min-w-0 flex-1 truncate text-right text-[12.5px] text-muted-foreground">
        {shownStatus === 'answered'
          ? t('card.status.answered', { option: answeredLabel ?? '' })
          : t(statusText[shownStatus as keyof typeof statusText])}
      </span>
      {#if urlConfirm}
        <span
          class={cn(
            'flex shrink-0 items-center gap-1 text-[12px]',
            urlConfirm.done ? 'text-state-done' : 'text-muted-foreground',
          )}
          data-elicitation-confirm={urlConfirm.done ? 'done' : 'waiting'}
        >
          {#if urlConfirm.done}<Check class="size-3.5" />{:else}<LoaderCircle
              class="size-3.5 animate-spin"
            />{/if}
          {urlConfirm.text}
        </span>
      {/if}
    {:else}
      {#if stack.length > 1 && place >= 0}
        <span
          class="flex shrink-0 items-center gap-0.5 text-[11.5px] text-muted-foreground tabular-nums"
          data-card-pager
        >
          <button
            type="button"
            class="grid size-5 place-items-center rounded hover:bg-hover hover:text-foreground disabled:opacity-30"
            aria-label={t('card.pager.prev')}
            disabled={place === 0}
            onclick={() => {
              const prev = stack[place - 1];
              if (prev) sessions.requestFocus(prev.request.id);
            }}
          >
            <ChevronLeft class="size-3.5" />
          </button>
          {t('card.pager', { n: place + 1, count: stack.length })}
          <button
            type="button"
            class="grid size-5 place-items-center rounded hover:bg-hover hover:text-foreground disabled:opacity-30"
            aria-label={t('card.pager.next')}
            disabled={place === stack.length - 1}
            onclick={() => {
              const next = stack[place + 1];
              if (next) sessions.requestFocus(next.request.id);
            }}
          >
            <ChevronRight class="size-3.5" />
          </button>
        </span>
      {/if}
      {#if left !== null}
        <span
          class="shrink-0 text-[11.5px] text-muted-foreground tabular-nums"
          title={t('card.timeLeft')}
          data-card-countdown
        >
          {t('card.autoDeny', { left })}
        </span>
      {/if}
    {/if}
  </header>

  {#if readOnly}
    {#if kind === 'plan' && plan}
      <div class="flex items-center gap-4 px-4 pb-2.5">
        <button
          type="button"
          class="flex items-center gap-1 rounded-md py-0.5 pr-1.5 text-[12px] text-muted-foreground hover:text-foreground"
          aria-expanded={planOpen}
          onclick={() => (planOpen = !planOpen)}
        >
          <ChevronRight class={cn('size-3.5 transition-transform duration-150', planOpen && 'rotate-90')} />
          {t('card.plan.show')}
        </button>
        <button
          type="button"
          class="text-[12px] text-muted-foreground hover:text-foreground"
          onclick={openPlanTab}
        >
          {t('card.plan.openTab')}
        </button>
      </div>
      {#if planOpen}
        <div
          class="mx-4 mb-3 max-h-96 overflow-y-auto rounded-lg border border-border bg-background px-4 py-3"
        >
          <Markdown text={plan} compact />
        </div>
      {/if}
    {/if}
  {:else}
    <div class="flex flex-col gap-3 px-4 pb-3">
      {#if guard.why === 'hidden'}
        <p
          class="flex items-start gap-2 rounded-md border border-state-attention/35 bg-state-attention/[0.06] px-3 py-2 text-[12.5px] leading-[18px] text-body"
          role="note"
          data-card-hidden
        >
          <TriangleAlert class="mt-px size-3.5 shrink-0 text-state-attention" />{t('card.hidden')}
        </p>
      {:else if guard.why && kind === 'permission'}
        <p class="text-[12px] leading-[18px] text-muted-foreground" data-card-guard={guard.why}>
          {t(guard.why === 'interaction' ? 'card.guard.interaction' : 'card.guard.defaultToNo')}
        </p>
      {/if}

      {#if variant.body}
        <variant.body {entry} />
      {:else if kind === 'question' || kind === 'elicitation'}
        <div
          class={cn(
            'flex flex-col gap-3',
            // A long form scrolls inside the card: its header and buttons stay in view.
            kind === 'elicitation' && 'max-h-[min(26rem,52vh)] overflow-y-auto pr-1',
          )}
        >
          {#if elicitation?.message}
            <p class="text-[13px] leading-5 text-body select-text">
              <VisibleText text={elicitation.message} />
            </p>
          {/if}
          {#if elicitation?.description}
            <p
              class="text-[12.5px] leading-[18px] text-muted-foreground select-text"
              data-elicitation-description
            >
              <VisibleText text={elicitation.description} />
            </p>
          {/if}
          {#if elicitation?.mode === 'url'}
            <div class="flex flex-col gap-1.5">
              <p class="flex items-center gap-1.5 text-[12px] text-muted-foreground">
                <Globe class="size-3.5" />{t('card.elicitation.url')}
              </p>
              <CodeBlock text={elicitation.url ?? ''} class="max-h-24 break-all" />
            </div>
          {:else if form.fields.length > 0}
            <SchemaForm
              fields={form.fields}
              bind:values={draft.values}
              {errors}
              {showErrors}
              disabled={sending}
              idPrefix={`card-${request.id}`}
            />
            {#if !form.supported}
              <p class="text-[12.5px] text-muted-foreground">{t('card.form.unsupported')}</p>
            {/if}
            {#if kind === 'question' && QUESTION_FREE_TEXT_VERIFIED}
              {#each form.fields.filter((f) => f.kind === 'choice' || f.kind === 'multiChoice') as field (field.key)}
                <label class="flex flex-col gap-1">
                  <span class="text-[12px] text-muted-foreground">{t('card.question.other')}</span>
                  <input
                    class="h-8 rounded-md border border-border-strong bg-input px-2.5 text-[13px] text-foreground outline-none focus-visible:border-foreground/50"
                    aria-label={t('card.question.otherLabel', { question: field.title })}
                    disabled={sending}
                    bind:value={draft.other[field.key]}
                  />
                </label>
              {/each}
            {/if}
          {:else if kind === 'question'}
            <CodeBlock text={prettyJson(perm.input)} label={t('card.fullInput')} />
          {/if}
        </div>
      {:else}
        <p class="text-[12.5px] text-muted-foreground">{t('card.other.body')}</p>
        <CodeBlock text={prettyJson(request.payload)} label={t('card.fullInput')} />
      {/if}

      {#if noteOption && (kind === 'plan' || (kind === 'question' && !QUESTION_FREE_TEXT_VERIFIED) || draft.reasonOpen)}
        <label class="flex flex-col gap-1">
          <span class="text-[12px] text-muted-foreground">
            {kind === 'plan'
              ? t('card.message.plan', { option: noteOption.option.label })
              : kind === 'question'
                ? t('card.message.question', { option: noteOption.option.label })
                : t('card.message.deny', { option: noteOption.option.label })}
          </span>
          <textarea
            class="min-h-[52px] w-full resize-y rounded-md border border-border-strong bg-input px-2.5 py-1.5 text-[13px] text-foreground outline-none placeholder:text-faint focus-visible:border-foreground/50 focus-visible:outline-none"
            style="field-sizing: content"
            disabled={sending}
            data-card-note
            bind:value={draft.message}></textarea>
        </label>
      {/if}

      {#if entry.error}
        <p class="text-[12.5px] text-state-error select-text" role="alert">
          {t('card.error', { message: entry.error.message })}
        </p>
      {/if}

      {#if groups.hidden > 0 && !unanswerable && !readOnly}
        <p class="text-[12px] leading-4 text-muted-foreground" data-rules-off>{t('policy.card.rulesOff')}</p>
      {/if}

      <!-- The main actions first (ux-audit P0-4): Allow once and Deny, then the remembered ones. -->
      <div class="flex flex-wrap items-center gap-1.5" data-card-actions>
        {#if !unanswerable}
          {#each orderedMain as view (view.option.id)}
            <Button
              size="sm"
              variant={tone(view)}
              disabled={!answerable || sending}
              title={view.option.detail ?? undefined}
              data-option={view.option.id}
              data-default-option={guard.denyFirst && view === denyOption ? '' : undefined}
              onclick={() => press(view)}
            >
              {view.option.label}{@render kbd(keyHint(view))}
            </Button>
          {/each}
        {/if}
        <span class="flex-1"></span>
        {#if sending}<LoaderCircle
            class="size-4 animate-spin text-muted-foreground"
            aria-label={t('card.sending')}
          />{/if}
      </div>

      {#if groups.always.length > 0 && !unanswerable && kind !== 'plan'}
        <div class="-mt-1 flex flex-col gap-1">
          {#each groups.always as view (view.option.id)}
            {@const chosen = scopeOf(view)}
            {@const chosenView = view.scopes.find((s) => s.raw === chosen) ?? view.scope}
            {@const folders = folderSuggestion(view.option)}
            <div class="flex items-stretch gap-1" data-always-option={view.option.id}>
              <button
                type="button"
                disabled={!answerable || sending}
                class="flex min-h-8 min-w-0 flex-1 items-center gap-2 rounded-md border border-border-strong px-3 py-1 text-left text-[12.5px] text-foreground transition-colors duration-150 hover:bg-hover disabled:opacity-40"
                onclick={() => chooseAlways(view)}
              >
                <span class="flex min-w-0 flex-1 flex-col select-text [overflow-wrap:anywhere]">
                  <span><VisibleText text={alwaysLabel(view, chosen)} /></span>
                  {#if folders}
                    <span class="text-[11.5px] leading-4 text-muted-foreground" data-folder-suggestion>
                      {t('card.folder.add')}
                      <code class="font-mono text-body"><VisibleText text={folders.join(', ')} /></code>
                    </span>
                  {/if}
                </span>
                {@render kbd(
                  guard.keyApprove && keyed.includes(view) ? String(keyed.indexOf(view) + 1) : null,
                )}
                {#if view.scopes.length < 2}{@render scope(view.scope)}{/if}
              </button>
              {#if view.scopes.length > 1 && chosenView}
                <DropdownMenu.Root>
                  <DropdownMenu.Trigger disabled={!answerable || sending}>
                    {#snippet child({ props })}
                      <button
                        type="button"
                        {...props}
                        class={cn(
                          'flex shrink-0 items-center gap-1.5 rounded-md border px-2.5 text-[12px] transition-colors duration-150 hover:bg-hover aria-expanded:bg-hover disabled:opacity-40',
                          chosenView.shared
                            ? 'border-state-attention/40 text-state-attention'
                            : 'border-border-strong text-muted-foreground hover:text-foreground',
                        )}
                        aria-label={t('card.scope.pickLabel', { scope: scopeName(chosenView) })}
                        data-scope-picker
                      >
                        {#if chosenView.shared}<Users class="size-3" />{/if}
                        <span class="text-faint">{t('card.scope.pick')}</span>
                        <span>{scopeName(chosenView)}</span>
                        <ChevronDown class="size-3 opacity-60" />
                      </button>
                    {/snippet}
                  </DropdownMenu.Trigger>
                  <DropdownMenu.Content align="end" class="w-80">
                    <DropdownMenu.Group>
                      <DropdownMenu.GroupHeading>{t('card.scope.pick')}</DropdownMenu.GroupHeading>
                      {#each view.scopes as s (s.raw)}
                        <DropdownMenu.Item
                          class="h-auto items-start py-2"
                          data-scope={s.raw}
                          onSelect={() => {
                            picked = { ...picked, [view.option.id]: s.raw };
                            if (confirming === view.option.id) confirming = null;
                          }}
                        >
                          {#if s.shared}<Users class="mt-0.5 text-state-attention" />{/if}
                          <span class="flex min-w-0 flex-1 flex-col">
                            <span class="flex items-center gap-2">
                              <span class={cn(s.shared && 'text-state-attention')}>
                                {s.label ? t(SCOPE_LABELS[s.raw] ?? s.label) : s.raw}
                              </span>
                              {#if s.raw === view.scope?.raw}
                                <span class="text-[10.5px] text-faint">{t('card.scope.suggested')}</span>
                              {/if}
                            </span>
                            <span class="text-[11.5px] leading-4 text-muted-foreground">
                              {scopeWhere(s.raw)}
                            </span>
                          </span>
                          {#if s.raw === chosen}<Check class="mt-0.5 text-foreground" />{/if}
                        </DropdownMenu.Item>
                      {/each}
                    </DropdownMenu.Group>
                  </DropdownMenu.Content>
                </DropdownMenu.Root>
              {/if}
            </div>
            {#if confirming === view.option.id}
              <div
                class="flex flex-wrap items-center gap-2 rounded-md border border-state-attention/35 bg-state-attention/[0.06] px-3 py-2"
                role="alert"
                data-scope-confirm
              >
                <Users class="size-3.5 shrink-0 text-state-attention" />
                <p class="min-w-0 flex-1 text-[12.5px] leading-[18px] text-body">{t('card.scope.confirm')}</p>
                <Button size="sm" disabled={!answerable || sending} onclick={() => chooseAlways(view)}>
                  {t('card.scope.confirmYes')}
                </Button>
                <Button size="sm" variant="ghost" onclick={() => (confirming = null)}>
                  {t('common.cancel')}
                </Button>
              </div>
            {/if}
          {/each}
        </div>
      {/if}

      {#if kind === 'permission' && !unanswerable}
        <!-- B9: every card can say why it denies; "Deny and stop" also ends the turn. W3-07:
             the chat's rules for this tool, read-only. -->
        <div class="-mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px]">
          {#if noteOption && !draft.reasonOpen}
            <button
              type="button"
              class="text-muted-foreground hover:text-foreground disabled:opacity-40"
              disabled={!answerable || sending}
              onclick={() => (draft.reasonOpen = true)}
              data-card-deny-note
            >
              {t('card.denyNote')}
            </button>
          {/if}
          {#if canStop && denyOption}
            <button
              type="button"
              class="text-muted-foreground hover:text-state-error disabled:opacity-40"
              disabled={!answerable || sending}
              title={t('card.denyStop.title')}
              onclick={() => denyOption && void choose(denyOption, null, true)}
              data-card-deny-stop
            >
              {t('card.denyStop')}
            </button>
          {/if}
          <span class="flex-1"></span>
          <button
            type="button"
            class="text-muted-foreground hover:text-foreground"
            title={t('card.viewRules.title', { tool: perm.tool })}
            onclick={() => permissions.openFor(request.sessionId, perm.tool)}
            data-card-view-rules
          >
            {t('card.viewRules')}
          </button>
        </div>
      {/if}
    </div>
  {/if}
</article>
