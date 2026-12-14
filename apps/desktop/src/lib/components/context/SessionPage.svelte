<script lang="ts">
  // Context, Session: the chat's account, model, effort and permissions, its folders, Claude Code's
  // version, when it started and where its settings came from; and its Claude Code session id, to
  // copy whole.
  import { CardList, CopyButton, CutText, KeyValueRow } from '@monolith/design-system';
  import { cliSessionId } from '$lib/context/model';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { SessionListItem } from '$lib/ipc/client';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import { sessionFacts } from './session';

  let { session, chat }: { session: LiveSession; chat: SessionListItem } = $props();
  const t = i18n.t;

  let facts = $derived(sessionFacts(session, chat, t));
  let vendorId = $derived(cliSessionId(chat));
</script>

<CardList data-group="session">
  {#each facts as r (r.key)}
    <KeyValueRow name={r.name} value={r.value} data-session-row={r.key} />
  {/each}
  {#if vendorId}
    <KeyValueRow name={t('ctx.session.id')} data-session-row="id">
      <CopyButton text={vendorId} label={t('ctx.session.copy')} data-copy-session>
        <CutText text={vendorId.slice(0, 8)} class="mono" />
      </CopyButton>
    </KeyValueRow>
  {/if}
</CardList>
