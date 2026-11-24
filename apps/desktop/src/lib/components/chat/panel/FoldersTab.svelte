<script lang="ts">
  // The panel's Folders tab (cli-features B10): the folders this chat can use besides its
  // project folder, passed as `--add-dir` on every start. A folder joins only from the user's
  // answer on an "Add this folder to the chat" request; here the user can remove one, which
  // applies when the chat starts again.
  import FolderOpen from '@lucide/svelte/icons/folder-open';
  import X from '@lucide/svelte/icons/x';
  import { i18n } from '$lib/i18n/index.svelte';
  import { sessions } from '$lib/stores';
  import VisibleText from '../../cards/VisibleText.svelte';
  import PanelEmpty from './PanelEmpty.svelte';
  import type { PanelTabProps } from './tabs';

  let { session }: PanelTabProps = $props();
  const t = i18n.t;

  let folders = $derived(session?.options.addDirs ?? []);
  let busy = $state<string | null>(null);
  let failed = $state<string | null>(null);

  async function remove(folder: string): Promise<void> {
    if (!session || busy) return;
    busy = folder;
    failed = null;
    const ok = await sessions.removeFolder(session.id, folder);
    busy = null;
    if (!ok) failed = folder;
  }
</script>

{#if folders.length === 0}
  <PanelEmpty icon={FolderOpen} text={t('panel.folders.empty')} />
{:else}
  <div class="min-h-0 flex-1 overflow-y-auto px-4 py-3.5" data-folders-tab>
    <p class="mb-3 text-[12.5px] leading-[18px] text-muted-foreground">{t('panel.folders.intro')}</p>
    <ul class="flex flex-col gap-1">
      {#each folders as folder (folder)}
        <li
          class="group flex items-center gap-2 rounded-md border border-border bg-card px-2.5 py-1.5"
          data-folder={folder}
        >
          <FolderOpen class="size-3.5 shrink-0 text-muted-foreground" />
          <span class="min-w-0 flex-1 font-mono text-[12px] break-all text-body select-text">
            <VisibleText text={folder} />
          </span>
          <button
            type="button"
            class="grid size-6 shrink-0 place-items-center rounded text-faint hover:bg-hover hover:text-foreground disabled:opacity-40"
            aria-label={t('panel.folders.remove', { folder })}
            title={t('panel.folders.removeHint')}
            disabled={busy !== null}
            onclick={() => void remove(folder)}
          >
            <X class="size-3.5" />
          </button>
        </li>
        {#if failed === folder}
          <p class="text-[12px] text-state-error" role="alert">
            {t('panel.folders.error')}
          </p>
        {/if}
      {/each}
    </ul>
  </div>
{/if}
