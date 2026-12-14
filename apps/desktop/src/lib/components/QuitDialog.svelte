<script lang="ts">
  // "Quit Monolith?": what a quit would lose, the
  // chats with their reason and the files with edits that no save holds. It opens only when there
  // is something to lose; a chat that merely waits for the next message is not listed. Nothing is
  // stopped or saved before the click; Cancel (Esc, a click outside) keeps everything running, also
  // while the files are being saved, so a save that hangs holds nobody. Before a restart into the
  // app's update it is "Restart to update?", with the same lists.
  import { Button, CardList, Dialog, ItemRow, Tip, type MarkState } from '@monolith/design-system';
  import { Clock } from '@monolith/design-system/icons';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import { quitFlow } from '$lib/quit';
  import { quitReason, unsavedState, type QuitReason as Reason, type UnsavedState } from '$lib/quit/model';
  import type { BusySession } from '$lib/runtime/types';
  import { sessions } from '$lib/stores';
  import VisibleText from './cards/VisibleText.svelte';
  import QuitReason from './QuitReason.svelte';

  const t = i18n.t;
  const FILE_STATE: Record<UnsavedState, MessageKey> = {
    unsaved: 'quit.file.unsaved',
    saving: 'quit.file.saving',
    agent: 'quit.file.agent',
    conflict: 'quit.file.conflict',
    deleted: 'quit.file.deleted',
    readOnly: 'quit.file.readOnly',
    failed: 'quit.file.failed',
  };

  let prompt = $derived(quitFlow.prompt);
  let asking = $derived(quitFlow.phase === 'asking');
  let ending = $derived(quitFlow.phase === 'stopping');
  let unsaved = $derived(quitFlow.unsaved);
  /** A restart into the app's update asks the same, in its own words. */
  let update = $derived(prompt?.update ?? null);
  let confirmLabel = $derived.by(() => {
    if (quitFlow.phase === 'saving') return t('quit.saving');
    if (ending) return t(update ? 'quit.update.stopping' : 'quit.stopping');
    if (unsaved.length === 0) return t(update ? 'quit.update.stop' : 'quit.stop');
    if (prompt && prompt.sessions.length > 0) return t(update ? 'quit.update.saveStop' : 'quit.saveStop');
    return t(update ? 'quit.update.save' : 'quit.save');
  });

  function reason(s: BusySession): Reason {
    const live = sessions.get(s.sessionId);
    return quitReason(
      s.busy,
      live
        ? {
            tasks: live.parts.activity.running,
            schedule: live.parts.activity.schedule,
            find: (key) => live.timeline.get(key),
          }
        : null,
    );
  }

  /** The marks chats have everywhere; what only waits for its time has a clock. */
  const MARK: Readonly<Partial<Record<Reason['kind'], MarkState>>> = {
    needsYou: 'needsYou',
    works: 'working',
    task: 'working',
    background: 'working',
    watcher: 'working',
  };
</script>

<Dialog
  open={prompt !== null}
  title={t(update ? 'quit.update.title' : 'quit.title')}
  size="sm"
  initialFocus="safe"
  busy={ending}
  onclose={() => void quitFlow.cancel()}
  data-quit
  data-measure="dialog"
>
  {#if prompt}
    <div class="max-h-list shrink-0 overflow-y-auto rounded-md" data-quit-list>
      <CardList>
        {#each prompt.sessions as s (s.sessionId)}
          {@const why = reason(s)}
          <ItemRow
            size="one"
            {...MARK[why.kind] ? { mark: MARK[why.kind] } : { icon: Clock }}
            title={s.title || t('quit.newChat')}
            data-quit-chat={s.sessionId}
            data-measure="quit-row"
          >
            {#snippet trailing()}
              <span class="max-w-1/2 min-w-0 shrink-0 truncate text-muted"><QuitReason {why} /></span>
            {/snippet}
          </ItemRow>
        {/each}
        {#each unsaved as doc (doc.key)}
          {@const state = unsavedState(doc)}
          <ItemRow size="one" file={{ name: doc.name }} data-quit-file={doc.name} data-measure="quit-row">
            {#snippet title()}<Tip text={doc.path}>
                {#snippet children({ props })}<bdi {...props}><VisibleText text={doc.name} /></bdi>{/snippet}
              </Tip>{/snippet}
            {#snippet trailing()}
              <span
                class={['shrink-0', quitFlow.notSaved ? 'text-error' : 'text-muted']}
                data-quit-state={state}
              >
                {t(quitFlow.notSaved && state === 'unsaved' ? 'quit.file.failed' : FILE_STATE[state])}
              </span>
            {/snippet}
          </ItemRow>
        {/each}
      </CardList>
    </div>
  {/if}
  {#if quitFlow.error}
    <p class="text-label text-error" role="alert">
      {t(update ? 'quit.update.failed' : 'quit.failed', { reason: quitFlow.error })}
    </p>
  {/if}
  {#snippet actions()}
    <Button
      variant="ghost"
      disabled={ending}
      onclick={() => void quitFlow.cancel()}
      data-safe
      data-quit-cancel
    >
      {t('common.cancel')}
    </Button>
    {#if unsaved.length > 0}
      <Button variant="quiet" disabled={!asking} onclick={() => void quitFlow.discard()} data-quit-discard>
        {t('quit.dontSave')}
      </Button>
    {/if}
    <Button
      variant={unsaved.length > 0 ? 'primary' : 'softDanger'}
      disabled={!asking}
      onclick={() => void quitFlow.confirm()}
      data-quit-confirm
    >
      {confirmLabel}
    </Button>
  {/snippet}
</Dialog>
