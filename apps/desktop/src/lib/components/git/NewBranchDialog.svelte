<script lang="ts">
  // "New branch" (W4-04): a name, checked by git (`check-ref-format`), at a commit, and
  // whether to switch to it. Nothing runs before Create (hard constraint 4); no upstream is
  // set and nothing is pushed.
  import GitBranchPlus from '@lucide/svelte/icons/git-branch-plus';
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import * as AlertDialog from '$lib/components/ui/alert-dialog/index.js';
  import { Button } from '$lib/components/ui/button/index.js';
  import { git } from '$lib/git';
  import type { Repo } from '$lib/git/compat';
  import { i18n } from '$lib/i18n/index.svelte';

  let {
    projectId,
    repo,
    start,
    onclose,
  }: {
    projectId: string;
    repo: Repo;
    /** The commit the branch starts at, and how to name it in the dialog; null: closed. */
    start: { id: string; label: string } | null;
    onclose: () => void;
  } = $props();
  const t = i18n.t;

  let name = $state('');
  let andSwitch = $state(true);
  let busy = $state(false);
  // git checks the name again (`check-ref-format`); this only keeps Create off for the obvious.
  const FORBIDDEN = '~^:?*[\\';
  let valid = $derived.by(() => {
    const n = name.trim();
    return n !== '' && !n.startsWith('-') && ![...n].some((ch) => FORBIDDEN.includes(ch) || ch.trim() === '');
  });

  $effect(() => {
    if (start) {
      name = '';
      andSwitch = true;
    }
  });

  async function create(): Promise<void> {
    if (!start || !valid || busy) return;
    busy = true;
    const ok = await git.createBranch(projectId, repo, name.trim(), start.id, andSwitch);
    busy = false;
    if (ok) onclose();
  }
</script>

<AlertDialog.Root
  open={start !== null}
  onOpenChange={(open) => {
    if (!open) onclose();
  }}
>
  <AlertDialog.Content class="grid-cols-[minmax(0,1fr)] gap-0 p-0 sm:max-w-[420px]" data-git-new-branch>
    {#if start}
      <div class="flex items-start gap-3 px-5 pt-5 pb-3">
        <GitBranchPlus class="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <div class="min-w-0">
          <AlertDialog.Title class="text-[14px]">{t('git.branch.title')}</AlertDialog.Title>
          <AlertDialog.Description class="mt-1 truncate text-[12px]">
            {t('git.branch.at', { at: start.label })}
          </AlertDialog.Description>
        </div>
      </div>
      <div class="flex flex-col gap-2 px-5">
        <input
          class="h-8 rounded-md border border-border bg-input px-2 font-mono text-[12.5px] text-foreground placeholder:text-faint focus:border-border-strong focus:outline-none"
          placeholder={t('git.branch.placeholder')}
          aria-label={t('git.branch.name')}
          bind:value={name}
          onkeydown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              void create();
            }
          }}
        />
        <label class="flex cursor-pointer items-center gap-2 text-[12.5px] text-body">
          <input type="checkbox" class="size-3.5 accent-foreground" bind:checked={andSwitch} />
          {t('git.branch.switch')}
        </label>
        {#if git.failures[repo.id]}
          <p class="text-[12px] text-state-error select-text" role="alert">
            {git.failures[repo.id]?.error.message}
          </p>
        {/if}
      </div>
      <div class="flex items-center justify-end gap-2 px-5 pt-4 pb-5">
        <AlertDialog.Cancel>{t('common.cancel')}</AlertDialog.Cancel>
        <Button disabled={!valid || busy} onclick={() => void create()} data-git-branch-create>
          {#if busy}<LoaderCircle class="animate-spin" />{/if}
          {t('git.branch.create')}
        </Button>
      </div>
    {/if}
  </AlertDialog.Content>
</AlertDialog.Root>
