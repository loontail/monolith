<script lang="ts">
  // The Git view's hooks dialog (W4-04; hard constraints 4 and 10): a write whose hooks are
  // present names each hook and the file git runs before anything runs. The button runs the
  // write with exactly those hooks; it stays disabled until the folder has its Monolith
  // trust, and "Review folder…" opens that review (nothing runs from it). Outside the
  // project no trust can cover the hooks: the dialog says to use a terminal.
  import FileCode from '@lucide/svelte/icons/file-code';
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import ShieldAlert from '@lucide/svelte/icons/shield-alert';
  import * as AlertDialog from '$lib/components/ui/alert-dialog/index.js';
  import { Button } from '$lib/components/ui/button/index.js';
  import { git } from '$lib/git';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';

  const t = i18n.t;
  let prompt = $derived(git.prompt);

  const action: Record<string, MessageKey> = {
    stage: 'git.hooks.action.stage',
    unstage: 'git.hooks.action.unstage',
    commit: 'git.hooks.action.commit',
    amend: 'git.hooks.action.amend',
    switch: 'git.hooks.action.switch',
    branchCreate: 'git.hooks.action.branchCreate',
  };
</script>

<AlertDialog.Root
  open={prompt !== null}
  onOpenChange={(open) => {
    if (!open) git.cancelPrompt();
  }}
>
  <AlertDialog.Content class="grid-cols-[minmax(0,1fr)] gap-0 p-0 sm:max-w-[520px]" data-git-hooks>
    {#if prompt}
      <div class="px-5 pt-5 pb-3">
        <AlertDialog.Title class="text-[14px]">
          {t('git.hooks.title', { action: t(action[prompt.write] ?? 'git.hooks.action.commit') })}
        </AlertDialog.Title>
        <AlertDialog.Description class="mt-1.5 text-[12.5px]">
          {t('git.hooks.body', { repo: prompt.repo.name })}
        </AlertDialog.Description>
      </div>
      <ul class="mx-5 flex flex-col gap-1 rounded-lg border border-border bg-background/60 px-3 py-2">
        {#each prompt.hooks as hook (hook.name)}
          <li class="flex min-w-0 items-center gap-2 text-[12px]" data-git-hook={hook.name}>
            <FileCode class="size-3.5 shrink-0 text-muted-foreground" />
            <span class="shrink-0 font-mono text-foreground">{hook.name}</span>
            <span class="min-w-0 truncate font-mono text-[11.5px] text-faint select-text" title={hook.path}>
              {hook.path}
            </span>
          </li>
        {/each}
      </ul>
      {#if !prompt.trusted}
        <p
          class="mx-5 mt-3 flex items-start gap-2 text-[12.5px] text-state-attention"
          role="note"
          data-git-hooks-untrusted
        >
          <ShieldAlert class="mt-0.5 size-3.5 shrink-0" />
          {prompt.trustScope === 'outside' ? t('git.hooks.outside') : t('git.hooks.untrusted')}
        </p>
      {/if}
      <div class="flex items-center justify-end gap-2 px-5 pt-4 pb-5">
        <AlertDialog.Cancel>{t('common.cancel')}</AlertDialog.Cancel>
        {#if !prompt.trusted && prompt.trustScope !== 'outside'}
          <Button variant="outline" onclick={() => git.reviewTrust()}>{t('git.hooks.review')}</Button>
        {/if}
        <Button
          disabled={!prompt.trusted || prompt.busy}
          onclick={() => void git.confirmPrompt()}
          data-git-hooks-run
        >
          {#if prompt.busy}<LoaderCircle class="animate-spin" />{/if}
          {t('git.hooks.run')}
        </Button>
      </div>
    {/if}
  </AlertDialog.Content>
</AlertDialog.Root>
