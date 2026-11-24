<script lang="ts">
  // One interaction card (brief 8.4, docs/design/chat-structured.md 3). It always shows the
  // complete request before any decision; its buttons are exactly the runtime's options
  // ("always" ones with their scope named exactly). An "allow" rule can be saved somewhere
  // else than the CLI suggested, but only where the user picks it in its "Save for" menu
  // (user decision 2026-11-23); "for everyone" (the repo's settings) asks once more. There
  // is no hand-back to a terminal: a request nobody answers is denied by the CLI. A card is
  // answerable only while its request is open; then it turns read-only. Nothing here
  // answers on its own, and no shortcut answers a card that does not have focus. Its label,
  // icon and (optionally) body per kind come from the card-variant registry (./variants.ts).
  // Where policy allows only managed permission rules, options that save rules are left out
  // (docs/design/policy.md).
  import Braces from '@lucide/svelte/icons/braces';
  import Check from '@lucide/svelte/icons/check';
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import FileDiff from '@lucide/svelte/icons/file-diff';
  import Globe from '@lucide/svelte/icons/globe';
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import Users from '@lucide/svelte/icons/users';
  import { untrack } from 'svelte';
  import { Button } from '$lib/components/ui/button/index.js';
  import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
  import { editDiffs } from '$lib/cards/diff';
  import {
    answerFor,
    cannotAnswer,
    cardHeadline,
    cardKind,
    elicitationPayload,
    isAnswerable,
    optionGroups,
    permissionPayload,
    planText,
    prettyJson,
    SCOPE_LABELS,
    SCOPE_PHRASE,
    SCOPE_WHERE,
    toolSummary,
    type CardStatus,
    type OptionView,
    type ScopeView,
  } from '$lib/cards/model';
  import { formModel, initialValues, toFormValues, validate } from '$lib/cards/schemaForm';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { accounts, app, links, policy, sessions } from '$lib/stores';
  import type { CardEntry } from '$lib/stores/sessions.svelte';
  import { cn } from '$lib/utils';
  import Markdown from '../markdown/Markdown.svelte';
  import CodeBlock from './CodeBlock.svelte';
  import DiffView from './DiffView.svelte';
  import SchemaForm from './SchemaForm.svelte';
  import { CARD_VARIANTS } from './variants';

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
  };

  let request = $derived(entry.request);
  let kind = $derived(cardKind(request.kind));
  let variant = $derived(variants[kind]);
  let chatOf = $derived(app.chat(request.sessionId)?.session);
  $effect(() => {
    void policy.ensure(chatOf?.profileId ?? null, chatOf?.projectId ?? null);
  });
  let rulesOff = $derived(policy.rulesOff(chatOf?.profileId ?? null, chatOf?.projectId ?? null));
  let groups = $derived(optionGroups(request, { rulesOff }));
  let unanswerable = $derived(cannotAnswer(request));

  let now = $state(Date.now());
  let expired = $derived(request.expiresAt !== null && request.expiresAt <= now);
  let answerable = $derived(isAnswerable(entry.status, request.expiresAt, now) && !unanswerable);
  let sending = $derived(entry.status === 'sending');
  let shownStatus = $derived<CardStatus>(entry.status === 'open' && expired ? 'expired' : entry.status);
  let readOnly = $derived(shownStatus !== 'open' && shownStatus !== 'sending');

  // The hook timeout counts down on the card; the card turns read-only at zero.
  $effect(() => {
    if (request.expiresAt === null || (entry.status !== 'open' && entry.status !== 'sending')) return;
    const timer = setInterval(() => (now = Date.now()), 1000);
    return () => clearInterval(timer);
  });

  let left = $derived.by(() => {
    if (request.expiresAt === null) return null;
    const s = Math.max(0, Math.round((request.expiresAt - now) / 1000));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  });

  // Permission
  let perm = $derived(permissionPayload(request));
  let summary = $derived(kind === 'permission' ? toolSummary(perm.tool, perm.input) : '');
  let diffs = $derived(kind === 'permission' ? editDiffs(perm.tool, perm.input) : null);
  let inputOpen = $state(true);
  let inputView = $state<'diff' | 'json'>('diff');

  // What the user types (the form, the free text a deny-kind option carries, the reason box)
  // is the card's draft in the cards sub-store, so a chat switch or a scroll-out keeps it
  // (CU-08). The form starts from the request this card was opened for (a card never
  // changes request).
  const draft = untrack(() =>
    sessions.cards.draft(entry.request, () => initialValues(formModel(entry.request.form).fields)),
  );

  // Question and elicitation forms
  let form = $derived(formModel(request.form));
  let errors = $derived(validate(form.fields, draft.values));
  let showErrors = $state(false);
  let denyOption = $derived(groups.main.find((o) => o.carriesMessage && o.option.kind === 'deny') ?? null);

  let plan = $derived(kind === 'plan' ? planText(request) : '');
  let elicitation = $derived(kind === 'elicitation' ? elicitationPayload(request) : null);

  let article: HTMLElement | undefined = $state();
  $effect(() => {
    if (!focus || !article) return;
    article.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    article.focus({ preventScroll: true });
    sessions.focusRequest = null;
  });

  let title = $derived(cardHeadline(request));
  let reason = $derived.by(() => {
    const p = request.payload as Record<string, unknown> | null;
    const r = p && typeof p === 'object' ? p.decisionReason : null;
    return typeof r === 'string' && r.trim() !== '' ? r.trim() : null;
  });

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

  async function choose(view: OptionView, destination: string | null = null): Promise<void> {
    if (!answerable) return;
    if (view.carriesForm && Object.keys(errors).length > 0) {
      showErrors = true;
      return;
    }
    const formValues = view.carriesForm ? toFormValues(form.fields, draft.values) : null;
    const ok = await sessions.answer(request.id, answerFor(view, formValues, draft.message, destination));
    // A URL-mode elicitation's own option: the address opens only through the confirm
    // dialog (brief 3.2), never directly.
    if (ok && view.option.kind === 'custom' && elicitation?.mode === 'url' && elicitation.url)
      links.request(elicitation.url);
  }

  // A read-only plan can be opened again to re-read it.
  let planOpen = $state(false);

  function tone(view: OptionView): 'default' | 'outline' | 'destructive' | 'ghost' {
    if (view.tone === 'primary') return 'default';
    if (view.tone === 'danger') return 'destructive';
    return view.tone;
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

<article
  bind:this={article}
  tabindex="-1"
  aria-labelledby={`card-${request.id}-title`}
  data-card-kind={kind}
  data-card-status={shownStatus}
  class={cn(
    'rounded-xl border bg-card outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
    readOnly
      ? 'border-border'
      : 'border-state-attention/35 shadow-[inset_0_1px_0_0_color-mix(in_srgb,var(--state-attention)_22%,transparent)]',
  )}
>
  <header class={cn('flex items-center gap-2.5 px-4', readOnly ? 'py-2.5' : 'pt-3 pb-2')}>
    <Icon class={cn('size-4 shrink-0', readOnly ? 'text-faint' : 'text-state-attention')} />
    <span class={cn('eyebrow shrink-0', readOnly ? 'text-faint' : 'text-state-attention')}>
      {t(variant.label)}
    </span>
    <h3
      id={`card-${request.id}-title`}
      class={cn(
        'min-w-0 truncate text-[13.5px] font-semibold select-text',
        readOnly ? 'shrink text-muted-foreground' : 'flex-1 text-foreground',
      )}
    >
      {title}
    </h3>
    {#if readOnly}
      <!-- A closed card is one line: what it was and how it ended. -->
      <span class="min-w-0 flex-1 truncate text-right text-[12.5px] text-muted-foreground">
        {shownStatus === 'answered'
          ? t('card.status.answered', { option: answeredLabel ?? '' })
          : t(statusText[shownStatus as keyof typeof statusText])}
      </span>
    {:else if left !== null}
      <span
        class="shrink-0 font-mono text-[11.5px] text-muted-foreground tabular-nums"
        title={t('card.timeLeft')}
      >
        {left}
      </span>
    {/if}
  </header>

  {#if readOnly}
    {#if kind === 'plan' && plan}
      <div class="px-4 pb-2.5">
        <button
          type="button"
          class="flex items-center gap-1 rounded-md py-0.5 pr-1.5 text-[12px] text-muted-foreground hover:text-foreground"
          aria-expanded={planOpen}
          onclick={() => (planOpen = !planOpen)}
        >
          <ChevronRight class={cn('size-3.5 transition-transform duration-150', planOpen && 'rotate-90')} />
          {t('card.plan.show')}
        </button>
        {#if planOpen}
          <div
            class="mt-1.5 max-h-96 overflow-y-auto rounded-lg border border-border bg-background px-4 py-3"
          >
            <Markdown text={plan} compact />
          </div>
        {/if}
      </div>
    {/if}
  {:else}
    <div class="flex flex-col gap-3 px-4 pb-3">
      {#if variant.body}
        <variant.body {entry} />
      {:else if kind === 'permission'}
        {#if summary}
          <p class="font-mono text-[12.5px] leading-5 break-all text-foreground select-text">{summary}</p>
        {/if}
        {#if reason}
          <p class="-mt-1.5 text-[12px] leading-[18px] text-muted-foreground select-text" data-card-reason>
            {t('card.reason', { reason })}
          </p>
        {/if}
        {#if perm.server || perm.agentType}
          <p class="-mt-1.5 text-[12px] text-muted-foreground">
            {#if perm.server}{t('card.mcpServer', { name: perm.server })}{/if}
            {#if perm.server && perm.agentType}<span class="text-faint"> · </span>{/if}
            {#if perm.agentType}{t('card.subagent', { name: perm.agentType })}{/if}
          </p>
        {/if}
        <div>
          <div class="mb-1.5 flex items-center gap-1">
            <button
              type="button"
              class="flex items-center gap-1 rounded-md py-0.5 pr-1.5 text-[12px] text-muted-foreground hover:text-foreground"
              aria-expanded={inputOpen}
              onclick={() => (inputOpen = !inputOpen)}
            >
              <ChevronRight
                class={cn('size-3.5 transition-transform duration-150', inputOpen && 'rotate-90')}
              />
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
      {:else if kind === 'plan'}
        <div class="max-h-96 overflow-y-auto rounded-lg border border-border bg-background px-4 py-3">
          {#if plan}<Markdown text={plan} compact />{:else}<p class="text-[12.5px] text-muted-foreground">
              {t('card.plan.empty')}
            </p>{/if}
        </div>
      {:else if kind === 'question' || kind === 'elicitation'}
        {#if elicitation?.message}
          <p class="text-[13px] leading-5 text-body select-text">{elicitation.message}</p>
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
        {:else if kind === 'question'}
          <CodeBlock text={prettyJson(perm.input)} label={t('card.fullInput')} />
        {/if}
      {:else}
        <p class="text-[12.5px] text-muted-foreground">{t('card.other.body')}</p>
        <CodeBlock text={prettyJson(request.payload)} label={t('card.fullInput')} />
      {/if}

      {#if denyOption && (kind === 'plan' || kind === 'question' || draft.reasonOpen)}
        <label class="flex flex-col gap-1">
          <span class="text-[12px] text-muted-foreground">
            {kind === 'plan'
              ? t('card.message.plan', { option: denyOption.option.label })
              : kind === 'question'
                ? t('card.message.question', { option: denyOption.option.label })
                : t('card.message.deny', { option: denyOption.option.label })}
          </span>
          <textarea
            class="min-h-[52px] w-full resize-y rounded-md border border-border-strong bg-input px-2.5 py-1.5 text-[13px] text-foreground outline-none placeholder:text-faint focus-visible:border-foreground/50 focus-visible:outline-none"
            style="field-sizing: content"
            disabled={sending}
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

      {#if groups.always.length > 0 && !unanswerable}
        <div class="flex flex-col gap-1">
          {#each groups.always as view (view.option.id)}
            {@const chosen = scopeOf(view)}
            {@const chosenView = view.scopes.find((s) => s.raw === chosen) ?? view.scope}
            <div class="flex items-stretch gap-1" data-always-option={view.option.id}>
              <button
                type="button"
                disabled={!answerable || sending}
                class="flex min-h-8 min-w-0 flex-1 items-center gap-2 rounded-md border border-border-strong px-3 py-1 text-left text-[12.5px] text-foreground transition-colors duration-150 hover:bg-hover disabled:opacity-40"
                onclick={() => chooseAlways(view)}
              >
                <span class="min-w-0 flex-1 select-text [overflow-wrap:anywhere]">
                  {alwaysLabel(view, chosen)}
                </span>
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

      <div class="flex flex-wrap items-center gap-1.5">
        {#if !unanswerable}
          {#each groups.main as view (view.option.id)}
            <Button
              size="sm"
              variant={tone(view)}
              disabled={!answerable || sending}
              title={view.option.detail ?? undefined}
              onclick={() => void choose(view)}
            >
              {view.option.label}
            </Button>
          {/each}
          {#if kind === 'permission' && denyOption && !draft.reasonOpen}
            <Button
              size="sm"
              variant="ghost"
              disabled={!answerable || sending}
              onclick={() => (draft.reasonOpen = true)}
            >
              {t('card.addReason')}
            </Button>
          {/if}
        {/if}
        <span class="flex-1"></span>
        {#if sending}<LoaderCircle
            class="size-4 animate-spin text-muted-foreground"
            aria-label={t('card.sending')}
          />{/if}
      </div>
    </div>
  {/if}
</article>
