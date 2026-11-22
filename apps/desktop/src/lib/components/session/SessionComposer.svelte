<script lang="ts">
  // The composer under the terminal (docs/design/ui-sessions.md 3, brief 4.2): one line that
  // grows to six; Enter sends through the input gate and the outcome shows inline. A kept
  // draft is never sent later on its own: [Send now] is the user's click.
  import ArrowUp from '@lucide/svelte/icons/arrow-up';
  import Check from '@lucide/svelte/icons/check';
  import CircleAlert from '@lucide/svelte/icons/circle-alert';
  import Clock from '@lucide/svelte/icons/clock';
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import { Button } from '$lib/components/ui/button/index.js';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { SessionStatus } from '$lib/runtime/types';
  import { COMPOSER_MAX_LINES, composerKey, gateLooksOpen } from '$lib/sessions/composer';
  import { sessions, ui } from '$lib/stores';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import { cn } from '$lib/utils';

  let {
    session,
    status,
    onInterrupt,
  }: { session: LiveSession; status: SessionStatus | null; onInterrupt: () => void } = $props();

  const t = i18n.t;
  let box: HTMLTextAreaElement | undefined = $state();
  let canType = $derived(session.running);
  let outcome = $derived(session.outcome);
  let sendNow = $derived(
    outcome?.offerSendNow === true &&
      gateLooksOpen(status) &&
      session.draft.trim() !== '' &&
      !session.sending,
  );

  async function send(): Promise<void> {
    if (!canType || session.sending || session.draft.trim() === '') return;
    const result = await sessions.send(session.id);
    // "Answer the prompt in the terminal first" (brief 4.2): the terminal comes into view.
    if (result?.showTerminal && ui.chatMode === 'chat') ui.chatMode = 'terminal';
    box?.focus();
  }

  function insertNewline(): void {
    if (!box) return;
    const { selectionStart: start, selectionEnd: end, value } = box;
    const next = `${value.slice(0, start)}\n${value.slice(end)}`;
    sessions.editDraft(session.id, next);
    queueMicrotask(() => box?.setSelectionRange(start + 1, start + 1));
  }

  function onkeydown(event: KeyboardEvent): void {
    const key = composerKey(event, status);
    if (!key) return;
    event.preventDefault();
    event.stopPropagation();
    if (key === 'send') void send();
    else if (key === 'newline') insertNewline();
    else if (key === 'interrupt') onInterrupt();
  }
</script>

<div class="flex shrink-0 flex-col gap-1.5">
  <div
    class={cn(
      'flex items-end gap-2 rounded-2xl border border-border bg-composer py-1.5 pr-1.5 pl-4 transition-colors duration-150 focus-within:border-border-strong',
      !canType && 'opacity-60',
    )}
  >
    <textarea
      bind:this={box}
      class="block min-h-6 w-full resize-none bg-transparent py-1.5 text-[14px] leading-6 text-foreground outline-none placeholder:text-faint focus-visible:outline-none disabled:cursor-not-allowed"
      style:max-height="{COMPOSER_MAX_LINES * 24 + 12}px"
      style="field-sizing: content"
      rows="1"
      placeholder={canType ? t('composer.placeholder') : t('composer.notRunning')}
      aria-label={t('composer.label')}
      disabled={!canType}
      spellcheck="true"
      value={session.draft}
      oninput={(e) => sessions.editDraft(session.id, e.currentTarget.value)}
      {onkeydown}></textarea>
    <button
      type="button"
      aria-label={t('composer.send')}
      title={t('composer.send')}
      disabled={!canType || session.sending || session.draft.trim() === ''}
      class="mb-px grid size-8 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground transition-opacity duration-150 disabled:opacity-30"
      onclick={() => void send()}
    >
      {#if session.sending}<LoaderCircle class="size-4 animate-spin" />{:else}<ArrowUp
          class="size-4"
          strokeWidth={2.25}
        />{/if}
    </button>
  </div>

  {#if outcome || session.sendError}
    <div class="flex min-h-6 items-center gap-2 px-2 text-[12.5px]" role="status" aria-live="polite">
      {#if session.sendError}
        <CircleAlert class="size-3.5 shrink-0 text-state-error" />
        <span class="min-w-0 flex-1 text-state-error select-text">
          {t('composer.error', { message: session.sendError.message })}
        </span>
      {:else if outcome}
        {#if outcome.tone === 'ok'}
          <Check class="size-3.5 shrink-0 text-state-done" />
        {:else if outcome.tone === 'info'}
          <Clock class="size-3.5 shrink-0 text-muted-foreground" />
        {:else}
          <CircleAlert class="size-3.5 shrink-0 text-state-attention" />
        {/if}
        <span class={cn('min-w-0 flex-1', outcome.tone === 'warn' ? 'text-body' : 'text-muted-foreground')}>
          {t(outcome.text)}{#if outcome.reason}<span class="text-muted-foreground">
              {t(outcome.reason)}
            </span>{/if}
        </span>
        {#each outcome.warnings as warning (warning)}
          <span class="text-state-attention">{t(warning)}</span>
        {/each}
        {#if sendNow}
          <Button size="sm" variant="outline" class="h-6 px-2 text-[12px]" onclick={() => void send()}>
            {t('composer.sendNow')}
          </Button>
        {/if}
      {/if}
    </div>
  {/if}
</div>
