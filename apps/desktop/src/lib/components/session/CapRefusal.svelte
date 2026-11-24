<script lang="ts">
  // The profile cap's refusal (BT-10, chat-structured.md 4): the same account's chats that
  // may be closed now, all checked, and "Stop idle chats of <account>", which stops the
  // checked ones and then retries the refused launch once, on that click. It names only
  // this account and offers no other (hard constraint 5); nothing closes without the click.
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import CircleStop from '@lucide/svelte/icons/circle-stop';
  import { Button } from '$lib/components/ui/button/index.js';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { IdleChat, SessionId } from '$lib/runtime/types';

  let {
    account,
    chats,
    busy = false,
    onStop,
  }: {
    /** The label of the account the cap applies to (the only one named). */
    account: string | null;
    /** Its idle chats; null while they load. */
    chats: IdleChat[] | null;
    busy?: boolean;
    onStop?: (ids: SessionId[]) => void;
  } = $props();

  const t = i18n.t;
  // Every chat starts checked; the user may uncheck some before the click.
  let unchecked = $state<readonly SessionId[]>([]);
  let checked = $derived(
    (chats ?? []).filter((c) => !unchecked.includes(c.sessionId)).map((c) => c.sessionId),
  );

  function toggle(id: SessionId, on: boolean): void {
    unchecked = on ? unchecked.filter((x) => x !== id) : [...unchecked, id];
  }
</script>

<div class="mt-2.5" data-cap-refusal>
  {#if chats === null}
    <p class="flex items-center gap-2 text-[12.5px] text-muted-foreground" role="status">
      <LoaderCircle class="size-3.5 animate-spin" />{t('refusal.cap.loading')}
    </p>
  {:else if chats.length === 0}
    <p class="text-[12.5px] text-muted-foreground">{t('refusal.cap.none')}</p>
  {:else}
    <ul class="flex flex-col gap-1" aria-label={t('refusal.cap.list')}>
      {#each chats as chat (chat.sessionId)}
        <li>
          <label class="flex items-center gap-2.5 text-[13px] text-body">
            <input
              type="checkbox"
              class="size-4 accent-foreground"
              disabled={busy}
              checked={!unchecked.includes(chat.sessionId)}
              onchange={(e) => toggle(chat.sessionId, e.currentTarget.checked)}
              data-idle-chat={chat.sessionId}
            />
            <span class="min-w-0 truncate">{chat.title.trim() || t('refusal.cap.untitled')}</span>
          </label>
        </li>
      {/each}
    </ul>
    <p class="mt-2 text-[12.5px] leading-5 text-muted-foreground" data-approvals-note>
      {t('refusal.cap.approvals')}
    </p>
    {#if onStop}
      <div class="mt-3 flex gap-2">
        <Button size="sm" disabled={busy || checked.length === 0} onclick={() => onStop(checked)}>
          {#if busy}<LoaderCircle class="animate-spin" />{:else}<CircleStop />{/if}
          {account ? t('refusal.cap.stop', { account }) : t('refusal.cap.stopNoAccount')}
        </Button>
      </div>
    {/if}
  {/if}
</div>
