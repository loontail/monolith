<script lang="ts">
  // The panel's Permissions tab (W3-07; docs/design/permissions.md): the rules this chat's
  // Claude Code applies, read-only (roadmap L2). While the tab is open and on screen it is a
  // Permissions view (D1, ADR 0009): it reads the rules when it opens, and again only on its
  // Refresh click. A card's "View rules…" opens it filtered to the card's tool.
  import ShieldCheck from '@lucide/svelte/icons/shield-check';
  import PanelEmpty from '$lib/components/chat/panel/PanelEmpty.svelte';
  import type { PanelTabProps } from '$lib/components/chat/panel/tabs';
  import { i18n } from '$lib/i18n/index.svelte';
  import { permissions, ui } from '$lib/stores';
  import { trackPermissionReads } from './permissionReads.svelte';
  import PermissionsView from './PermissionsView.svelte';

  let { session }: PanelTabProps = $props();
  const t = i18n.t;

  // Mounted with the panel whatever tab shows: open only while it is the shown tab.
  let open = $derived(ui.panelOpen && ui.panelTab === 'permissions' && !!session && ui.chatId === session.id);
  const reads = trackPermissionReads(() => ({ session, open }));
  let entry = $derived(permissions.of(session?.id));
</script>

{#if !session || (!session.running && !entry.rules && (session.options.addDirs?.length ?? 0) === 0)}
  <PanelEmpty icon={ShieldCheck} text={t('permissions.empty')} />
{:else}
  <div class="min-h-0 flex-1 overflow-y-auto" data-permissions-tab>
    <PermissionsView {session} {reads} />
  </div>
{/if}
