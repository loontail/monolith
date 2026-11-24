<script lang="ts">
  // Settings › Permissions (W3-07; docs/design/permissions.md): the rules a running chat's
  // Claude Code applies, read-only (roadmap L2). Rules come from the CLI of a chat that runs
  // now (project, local, user and organization rules, and the chat's own grants): the user
  // picks the chat, the open one first. While the section shows, it is a Permissions view
  // (D1, ADR 0009): it reads when it opens or the pick changes, and again only on Refresh.
  import ShieldCheck from '@lucide/svelte/icons/shield-check';
  import { i18n } from '$lib/i18n/index.svelte';
  import { app, sessions, ui } from '$lib/stores';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import { trackPermissionReads } from './permissionReads.svelte';
  import PermissionsView from './PermissionsView.svelte';

  const t = i18n.t;

  /** Chats with a running process, the open chat first, then by project and title. */
  let running = $derived.by(() => {
    const live = [...sessions.live.values()].filter((s) => s.running);
    const label = (s: LiveSession) => chatLabel(s.id);
    return live.sort((a, b) =>
      a.id === ui.chatId ? -1 : b.id === ui.chatId ? 1 : label(a).localeCompare(label(b)),
    );
  });
  let picked = $state<string | null>(null);
  let session = $derived(running.find((s) => s.id === picked) ?? running[0]);
  let open = $derived(ui.settingsOpen && ui.section === 'permissions' && !!session);
  const reads = trackPermissionReads(() => ({ session, open }));

  function chatLabel(id: string): string {
    const chat = app.chat(id);
    const project = chat ? app.project(chat.session.projectId)?.name : undefined;
    const title = chat?.session.title.trim() || t('permissions.settings.untitled');
    return project ? t('permissions.settings.chat', { project, title }) : title;
  }
</script>

{#if !session}
  <div
    class="flex flex-col items-center gap-3 rounded-xl border border-border px-8 py-10 text-center"
    data-permissions-section="none"
  >
    <span class="grid size-10 place-items-center rounded-full border border-border bg-hover">
      <ShieldCheck class="size-[18px] text-muted-foreground" />
    </span>
    <p class="max-w-80 text-[13px] leading-5 text-muted-foreground">{t('permissions.settings.none')}</p>
  </div>
{:else}
  <div class="flex flex-col gap-4" data-permissions-section>
    <label class="flex items-center gap-3">
      <span class="text-[12.5px] text-muted-foreground">{t('permissions.settings.pick')}</span>
      <select
        class="h-8 min-w-0 flex-1 rounded-md border border-border-strong bg-input px-2.5 text-[12.5px] text-foreground outline-none focus-visible:border-foreground/50"
        value={session.id}
        onchange={(e) => (picked = (e.currentTarget as HTMLSelectElement).value)}
        data-permissions-chat
      >
        {#each running as s (s.id)}
          <option value={s.id}>{chatLabel(s.id)}</option>
        {/each}
      </select>
    </label>
    {#key session.id}
      <PermissionsView {session} {reads} wide />
    {/key}
  </div>
{/if}
