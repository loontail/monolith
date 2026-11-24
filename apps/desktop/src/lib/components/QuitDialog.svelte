<script lang="ts">
  // "Quit Monolith?" (ADR 0027, docs/design/session-runtime.md "Exit"): what a quit would lose, the
  // chats with their reason and the files with edits that no save holds. It opens only when there
  // is something to lose; a chat that merely waits for the next message is not listed. Nothing is
  // stopped or saved before the click; Cancel (Esc, a click outside) keeps everything running.
  import { Button } from '$lib/components/ui/button/index.js';
  import * as Dialog from '$lib/components/ui/dialog/index.js';
  import { formatClock } from '$lib/chat/format';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { quitFlow } from '$lib/quit';
  import { quitReason, unsavedState, type UnsavedState } from '$lib/quit/model';
  import type { BusySession } from '$lib/runtime/types';
  import { sessions } from '$lib/stores';

  const t = i18n.t;
  const FILE_STATE: Record<UnsavedState, MessageKey> = {
    unsaved: 'quit.file.unsaved',
    saving: 'quit.file.saving',
    agent: 'quit.file.agent',
    conflict: 'quit.file.conflict',
    readOnly: 'quit.file.readOnly',
    failed: 'quit.file.failed',
  };

  let prompt = $derived(quitFlow.prompt);
  let asking = $derived(quitFlow.phase === 'asking');
  let unsaved = $derived(quitFlow.unsaved);
  let cancel: HTMLElement | null = $state(null);
  let confirmLabel = $derived.by(() => {
    if (quitFlow.phase === 'saving') return t('quit.saving');
    if (quitFlow.phase === 'stopping') return t('quit.stopping');
    if (unsaved.length === 0) return t('quit.stop');
    return prompt && prompt.sessions.length > 0 ? t('quit.saveStop') : t('quit.save');
  });

  function reason(s: BusySession): string {
    const live = sessions.get(s.sessionId);
    const why = quitReason(
      s.busy,
      live
        ? {
            tasks: live.parts.activity.running,
            schedule: live.parts.activity.schedule,
            find: (key) => live.timeline.get(key),
          }
        : null,
    );
    switch (why.kind) {
      case 'task':
        return why.more > 0 ? t('quit.taskMore', { title: why.title, count: why.more }) : why.title;
      case 'schedule':
        return why.at === null ? t('quit.schedule') : t('quit.scheduleAt', { time: formatClock(why.at) });
      case 'needsYou':
        return t('quit.needsYou');
      case 'background':
        return t('quit.background');
      case 'watcher':
        return t('quit.watcher');
      default:
        return t('quit.works');
    }
  }
</script>

<Dialog.Root
  open={prompt !== null}
  onOpenChange={(open) => {
    if (!open) void quitFlow.cancel();
  }}
>
  <Dialog.Content
    class="max-w-[520px] sm:max-w-[520px]"
    showCloseButton={false}
    escapeKeydownBehavior={asking ? 'close' : 'ignore'}
    interactOutsideBehavior={asking ? 'close' : 'ignore'}
    onOpenAutoFocus={(event) => {
      event.preventDefault();
      cancel?.focus();
    }}
    data-quit
  >
    <Dialog.Header>
      <Dialog.Title>{t('quit.title')}</Dialog.Title>
      <Dialog.Description class="sr-only">{t('quit.body')}</Dialog.Description>
    </Dialog.Header>
    {#if prompt}
      <ul
        class="flex max-h-[280px] flex-col divide-y divide-border overflow-y-auto rounded-lg border border-border"
      >
        {#each prompt.sessions as s (s.sessionId)}
          <li class="flex min-h-[38px] items-center gap-3 px-3" data-quit-chat={s.sessionId}>
            <span class="min-w-0 flex-1 truncate">{s.title || t('quit.newChat')}</span>
            <span class="max-w-[55%] shrink-0 truncate text-muted-foreground">{reason(s)}</span>
          </li>
        {/each}
        {#each unsaved as doc (doc.key)}
          {@const state = unsavedState(doc)}
          <li class="flex min-h-[38px] items-center gap-3 px-3" data-quit-file={doc.name} title={doc.path}>
            <span class="min-w-0 flex-1 truncate">{doc.name}</span>
            <span
              class={quitFlow.notSaved ? 'shrink-0 text-destructive' : 'shrink-0 text-muted-foreground'}
              data-quit-state={state}
            >
              {t(quitFlow.notSaved && state === 'unsaved' ? 'quit.file.failed' : FILE_STATE[state])}
            </span>
          </li>
        {/each}
      </ul>
    {/if}
    {#if quitFlow.error}
      <p class="text-[12.5px] text-destructive" role="alert">
        {t('quit.failed', { reason: quitFlow.error })}
      </p>
    {/if}
    <Dialog.Footer>
      {#if unsaved.length > 0}
        <Button
          variant="ghost"
          class="mr-auto"
          disabled={!asking}
          onclick={() => void quitFlow.discard()}
          data-quit-discard
        >
          {t('quit.dontSave')}
        </Button>
      {/if}
      <Button
        bind:ref={cancel}
        variant="ghost"
        disabled={!asking}
        onclick={() => void quitFlow.cancel()}
        data-quit-cancel
      >
        {t('common.cancel')}
      </Button>
      <Button
        variant={unsaved.length > 0 ? 'default' : 'destructive'}
        disabled={!asking}
        onclick={() => void quitFlow.confirm()}
        data-quit-confirm
      >
        {confirmLabel}
      </Button>
    </Dialog.Footer>
  </Dialog.Content>
</Dialog.Root>
