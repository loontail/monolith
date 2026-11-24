<script lang="ts">
  // "Remove worktree…" (W2-11; amendments 6.7, BG-56): the checks run when the dialog opens
  // and again on the click. What would lose work (changed or untracked files, submodule work)
  // or disturb a session (a chat running in it, a git lock) refuses, with the files listed;
  // what could not be checked needs the user's tick; commits stay on the branch. Remove runs
  // only on the click, with the ticked checks.
  import CircleCheck from '@lucide/svelte/icons/circle-check';
  import CircleHelp from '@lucide/svelte/icons/circle-help';
  import CircleX from '@lucide/svelte/icons/circle-x';
  import GitBranch from '@lucide/svelte/icons/git-branch';
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
  import type { Component } from 'svelte';
  import * as AlertDialog from '$lib/components/ui/alert-dialog/index.js';
  import { Button } from '$lib/components/ui/button/index.js';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { CheckState } from '$lib/runtime/types';
  import { worktrees } from '$lib/stores';
  import { cn } from '$lib/utils';
  import { orderedChecks } from '$lib/worktrees/model';
  import CliWorktrees from './CliWorktrees.svelte';
  import { checkText } from './text';

  const t = i18n.t;
  let prompt = $derived(worktrees.removal);
  let check = $derived(prompt?.check ?? null);
  let worktree = $derived(check?.worktree ?? worktrees.get(prompt?.worktreeId));
  let rows = $derived(check ? orderedChecks(check.checks) : []);
  let refused = $derived(check !== null && !check.canRemove);

  const icon: Record<CheckState, Component<{ class?: string }>> = {
    ok: CircleCheck,
    blocks: CircleX,
    warns: TriangleAlert,
    unknown: CircleHelp,
  };
  const tone: Record<CheckState, string> = {
    ok: 'text-muted-foreground',
    blocks: 'text-state-error',
    warns: 'text-state-attention',
    unknown: 'text-state-attention',
  };
</script>

<AlertDialog.Root
  open={prompt !== null}
  onOpenChange={(next) => {
    if (!next) worktrees.cancelRemoval();
  }}
>
  <AlertDialog.Content class="grid-cols-[minmax(0,1fr)] gap-0 p-0 sm:max-w-[560px]" data-worktree-remove>
    {#if prompt}
      <div class="flex items-start gap-3.5 px-6 pt-6 pb-4">
        <span
          class="grid size-10 shrink-0 place-items-center rounded-xl border border-border-strong bg-hover text-foreground"
        >
          <GitBranch class="size-[18px]" />
        </span>
        <div class="min-w-0 flex-1">
          <AlertDialog.Title>
            {t('worktree.remove.title', { branch: worktree?.branch ?? '' })}
          </AlertDialog.Title>
          {#if worktree}
            <p
              class="mt-1 truncate font-mono text-[12px] text-muted-foreground select-text"
              title={worktree.path}
            >
              {worktree.path}
            </p>
          {/if}
          <AlertDialog.Description class={cn('mt-2', refused && 'text-state-error')}>
            {refused ? t('worktree.remove.refused') : t('worktree.remove.body')}
          </AlertDialog.Description>
        </div>
      </div>

      <div class="max-h-[min(50vh,440px)] overflow-y-auto border-y border-border bg-background/60 px-6 py-4">
        {#if !check && prompt.busy}
          <p class="flex items-center gap-2 text-[13px] text-muted-foreground">
            <LoaderCircle class="size-4 animate-spin" />{t('worktree.remove.loading')}
          </p>
        {:else if !check}
          <p class="text-[12.5px] text-state-error select-text" role="alert">
            {t('worktree.remove.error', { message: prompt.error?.message ?? '' })}
          </p>
        {:else}
          <ul class="flex flex-col gap-1.5">
            {#each rows as row (row.id)}
              {@const Icon = icon[row.state]}
              <li
                class={cn(
                  'rounded-lg border px-3 py-1.5',
                  row.state === 'blocks'
                    ? 'border-state-error/40 bg-state-error/[0.06]'
                    : 'border-border bg-card',
                )}
                data-worktree-check={row.id}
                data-state={row.state}
              >
                <div class="flex items-start gap-2 text-[12.5px]">
                  <Icon class={cn('mt-0.5 size-3.5 shrink-0', tone[row.state])} />
                  <span
                    class={cn(
                      'min-w-0 flex-1',
                      row.state === 'ok' ? 'text-muted-foreground' : 'text-foreground',
                    )}
                  >
                    {checkText(row, worktree?.base ?? '', t)}
                  </span>
                  {#if row.state === 'unknown'}
                    <label
                      class="flex shrink-0 cursor-pointer items-center gap-1.5 text-[12px] text-foreground"
                    >
                      <input
                        type="checkbox"
                        class="size-3.5 accent-foreground"
                        checked={prompt.confirmed.includes(row.id)}
                        onchange={() => worktrees.toggleConfirm(row.id)}
                      />
                      {t('worktree.remove.ticked')}
                    </label>
                  {/if}
                </div>
                {#if row.items.length > 0}
                  <ul class="mt-1 ml-[22px] flex flex-col gap-0.5">
                    {#each row.items as file (file)}
                      <li class="font-mono text-[11.5px] break-all text-muted-foreground select-text">
                        {file}
                      </li>
                    {/each}
                  </ul>
                  {#if row.count > row.items.length}
                    <p class="mt-0.5 ml-[22px] text-[11.5px] text-faint">
                      {t('worktree.remove.more', { count: row.count - row.items.length })}
                    </p>
                  {/if}
                {/if}
                {#if row.state === 'unknown' && row.detail && row.id !== 'outsideSessions'}
                  <p class="mt-0.5 ml-[22px] font-mono text-[11.5px] break-all text-faint select-text">
                    {row.detail}
                  </p>
                {/if}
              </li>
            {/each}
          </ul>
          {#if check.cliWorktrees.length > 0}
            <section class="mt-4" data-worktree-cli>
              <h3 class="text-[12px] font-medium text-foreground">{t('worktree.create.cli')}</h3>
              <p class="mt-0.5 text-[12px] text-muted-foreground">{t('worktree.remove.cliHint')}</p>
              <CliWorktrees items={check.cliWorktrees} />
            </section>
          {/if}
        {/if}
      </div>

      {#if worktree}
        <div class="mx-6 mt-4 flex flex-col gap-1 text-[12px] text-muted-foreground">
          <p>{t('worktree.remove.branchStays', { branch: worktree.branch })}</p>
          <!-- Said once: the check row names saved approvals when the core found some. -->
          {#if !rows.some((r) => r.id === 'savedApprovals')}<p>{t('worktree.remove.approvals')}</p>{/if}
        </div>
      {/if}
      {#if prompt.error && check}
        <p class="mx-6 mt-3 text-[12.5px] text-state-error select-text" role="alert">
          {t('worktree.remove.error', { message: prompt.error.message })}
        </p>
      {/if}

      <div class="flex items-center justify-end gap-2 px-6 pt-4 pb-5">
        <AlertDialog.Cancel>{t('common.cancel')}</AlertDialog.Cancel>
        <Button
          variant="destructive"
          disabled={!worktrees.canRemove()}
          onclick={() => void worktrees.confirmRemove()}
        >
          {#if prompt.busy && check}<LoaderCircle class="animate-spin" />{/if}
          {t('worktree.remove.confirm')}
        </Button>
      </div>
    {/if}
  </AlertDialog.Content>
</AlertDialog.Root>
