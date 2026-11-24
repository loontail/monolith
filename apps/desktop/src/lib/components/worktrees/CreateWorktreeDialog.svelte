<script lang="ts">
  // "New chat in a worktree" (W2-11; brief 6.7, 8.3; docs/design/worktrees.md): what the
  // Create click will do before it does it. The branch and folder, the hooks "git worktree
  // add" runs with their resolved paths, the .worktreeinclude files it copies, the ports and
  // the git it runs, and the worktrees the CLI made itself (listed, never touched). Create
  // stays disabled until the project folder is trusted, because git runs the repository's
  // hooks (C10); "Review folder…" opens the trust gate. Create makes the worktree and starts
  // the chat in it as part of that one click (C4).
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import Check from '@lucide/svelte/icons/check';
  import FolderLock from '@lucide/svelte/icons/folder-lock';
  import GitBranchPlus from '@lucide/svelte/icons/git-branch-plus';
  import Info from '@lucide/svelte/icons/info';
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
  import Webhook from '@lucide/svelte/icons/webhook';
  import * as AlertDialog from '$lib/components/ui/alert-dialog/index.js';
  import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
  import { Button } from '$lib/components/ui/button/index.js';
  import { i18n } from '$lib/i18n/index.svelte';
  import { sessions, worktrees } from '$lib/stores';
  import { portsText } from '$lib/worktrees/model';
  import { problemText } from './text';

  const t = i18n.t;
  let prompt = $derived(worktrees.create);
  let plan = $derived(prompt?.plan ?? null);
  // The trust gate opened from here sits on top: this dialog waits behind it.
  let open = $derived(prompt !== null && sessions.trust === null);
  let ports = $derived(portsText(plan?.ports));
  let more = $derived(plan ? plan.includesTotal - plan.includes.length : 0);

  const label = 'text-[11px] font-semibold tracking-[0.06em] text-muted-foreground uppercase';
  const mono = 'font-mono text-[12px] break-all text-foreground select-text';
</script>

<AlertDialog.Root
  {open}
  onOpenChange={(next) => {
    if (!next && sessions.trust === null) worktrees.cancelCreate();
  }}
>
  <AlertDialog.Content class="grid-cols-[minmax(0,1fr)] gap-0 p-0 sm:max-w-[600px]" data-worktree-create>
    {#if prompt}
      <div class="flex items-start gap-3.5 px-6 pt-6 pb-4">
        <span
          class="grid size-10 shrink-0 place-items-center rounded-xl border border-border-strong bg-hover text-foreground"
        >
          <GitBranchPlus class="size-[18px]" />
        </span>
        <div class="min-w-0 flex-1">
          <AlertDialog.Title>{t('worktree.create.title')}</AlertDialog.Title>
          <AlertDialog.Description class="mt-1.5">{t('worktree.create.body')}</AlertDialog.Description>
        </div>
      </div>

      <div class="max-h-[min(52vh,460px)] overflow-y-auto border-y border-border bg-background/60 px-6 py-4">
        {#if !plan && prompt.busy}
          <p class="flex items-center gap-2 text-[13px] text-muted-foreground">
            <LoaderCircle class="size-4 animate-spin" />{t('worktree.create.loading')}
          </p>
        {:else if !plan}
          <p class="text-[12.5px] text-state-error select-text" role="alert">
            {t('worktree.create.error', { message: prompt.error?.message ?? '' })}
          </p>
        {:else if plan.problem}
          <p class="flex items-start gap-2 text-[12.5px] text-state-attention" role="alert">
            <TriangleAlert class="mt-0.5 size-3.5 shrink-0" />
            <span>
              {t('worktree.chip.unavailable', { reason: problemText(plan.problem, t) })}
              {#if plan.problemDetail}
                <span
                  class="mt-0.5 block font-mono text-[11.5px] break-all text-muted-foreground select-text"
                >
                  {plan.problemDetail}
                </span>
              {/if}
            </span>
          </p>
        {:else}
          <div class="flex flex-col gap-5">
            <dl class="grid grid-cols-[88px_minmax(0,1fr)] items-baseline gap-x-3 gap-y-2 text-[12.5px]">
              <dt class="text-muted-foreground">{t('worktree.create.branch')}</dt>
              <dd class="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                <span class={mono} data-worktree-branch>{plan.branch}</span>
                <span class="text-muted-foreground">{t('worktree.create.fromBase')}</span>
                <DropdownMenu.Root>
                  <DropdownMenu.Trigger>
                    {#snippet child({ props })}
                      <button
                        type="button"
                        {...props}
                        class="flex h-6 items-center gap-1 rounded-md border border-border px-1.5 font-mono text-[12px] text-foreground transition-colors duration-150 hover:border-border-strong hover:bg-hover aria-expanded:bg-hover"
                        aria-label={t('worktree.base.label', { base: prompt.base ?? '' })}
                      >
                        {prompt.base}
                        <ChevronDown class="size-3 text-faint" />
                      </button>
                    {/snippet}
                  </DropdownMenu.Trigger>
                  <DropdownMenu.Content align="start" class="w-56">
                    <DropdownMenu.Group>
                      <DropdownMenu.GroupHeading>{t('worktree.base')}</DropdownMenu.GroupHeading>
                      {#each plan.bases as base (base.name)}
                        <DropdownMenu.Item onSelect={() => worktrees.pickBase(base.name)}>
                          <span class="min-w-0 flex-1 truncate font-mono text-[12px]">{base.name}</span>
                          {#if base.current}
                            <span class="text-[11px] text-faint">{t('worktree.base.current')}</span>
                          {/if}
                          {#if base.name === prompt.base}<Check class="text-foreground" />{/if}
                        </DropdownMenu.Item>
                      {/each}
                    </DropdownMenu.Group>
                  </DropdownMenu.Content>
                </DropdownMenu.Root>
              </dd>
              <dt class="text-muted-foreground">{t('worktree.create.folder')}</dt>
              <dd class={mono} data-worktree-path>{plan.path}</dd>
              {#if ports && plan.ports}
                <dt class="text-muted-foreground">{t('worktree.create.ports')}</dt>
                <dd class="font-mono text-[12px] text-foreground">
                  {t('worktree.create.portsValue', { range: ports, start: plan.ports.start })}
                </dd>
              {/if}
              {#if plan.git}
                <dt class="text-muted-foreground">{t('worktree.create.git')}</dt>
                <dd class="min-w-0 font-mono text-[12px] break-all text-muted-foreground select-text">
                  {plan.git}{#if plan.gitVersion}<span class="text-faint"> · {plan.gitVersion}</span>{/if}
                </dd>
              {/if}
            </dl>

            <section data-worktree-hooks>
              <h3 class={label}>{t('worktree.create.hooks')}</h3>
              {#if plan.hooks.length > 0}
                <p class="mt-0.5 text-[12px] text-muted-foreground">{t('worktree.create.hooksHint')}</p>
                <ul class="mt-2 flex flex-col gap-1">
                  {#each plan.hooks as hook (hook.name)}
                    <li
                      class="rounded-lg border border-state-attention/40 bg-state-attention/[0.05] px-3 py-1.5"
                    >
                      <div class="flex items-center gap-2 text-[12.5px]">
                        <Webhook class="size-3.5 shrink-0 text-state-attention" />
                        <span class="font-mono text-foreground">{hook.name}</span>
                      </div>
                      <p
                        class="mt-0.5 ml-[22px] font-mono text-[11.5px] break-all text-muted-foreground select-text"
                      >
                        {hook.path}
                      </p>
                    </li>
                  {/each}
                </ul>
              {:else}
                <p class="mt-1 text-[12.5px] text-muted-foreground">{t('worktree.create.noHooks')}</p>
              {/if}
              {#if plan.hooksPathSetting}
                <p class="mt-1.5 text-[12px] text-muted-foreground">
                  {t('worktree.create.hooksPath', { value: plan.hooksPathSetting })}
                </p>
              {:else if plan.hooksDir && plan.hooks.length === 0}
                <p class="mt-1 font-mono text-[11.5px] break-all text-faint select-text">
                  {t('worktree.create.hooksDir', { dir: plan.hooksDir })}
                </p>
              {/if}
            </section>

            <section data-worktree-includes>
              <h3 class={label}>{t('worktree.create.includes')}</h3>
              {#if plan.includesTotal > 0}
                <p class="mt-0.5 text-[12px] text-muted-foreground">{t('worktree.create.includesHint')}</p>
                <ul class="mt-1.5 flex flex-col gap-0.5">
                  {#each plan.includes as file (file)}
                    <li class="font-mono text-[12px] break-all text-foreground select-text">{file}</li>
                  {/each}
                </ul>
                {#if more > 0}
                  <p class="mt-1 text-[12px] text-faint">
                    {t('worktree.create.includesMore', { count: more })}
                  </p>
                {/if}
              {:else}
                <p class="mt-1 text-[12.5px] text-muted-foreground">{t('worktree.create.noIncludes')}</p>
              {/if}
            </section>

            {#if plan.cliWorktrees.length > 0}
              <section data-worktree-cli>
                <h3 class={label}>{t('worktree.create.cli')}</h3>
                <p class="mt-0.5 flex items-start gap-1.5 text-[12px] text-state-attention">
                  <TriangleAlert class="mt-0.5 size-3 shrink-0" />{t('worktree.create.cliHint')}
                </p>
                <ul class="mt-1.5 flex flex-col gap-1">
                  {#each plan.cliWorktrees as cli (cli.path)}
                    <li class="flex items-baseline gap-2 rounded-lg border border-border bg-card px-3 py-1.5">
                      <span
                        class="min-w-0 flex-1 font-mono text-[12px] break-all text-muted-foreground select-text"
                      >
                        {cli.path}
                      </span>
                      {#if cli.branch}<span class="shrink-0 font-mono text-[11.5px] text-faint">
                          {cli.branch}
                        </span>{/if}
                      {#if cli.locked}
                        <span class="shrink-0 text-[11px] text-faint">{t('worktree.create.cliLocked')}</span>
                      {/if}
                    </li>
                  {/each}
                </ul>
              </section>
            {/if}
          </div>
        {/if}
      </div>

      {#if plan && !plan.problem}
        {#if !plan.trusted}
          <div
            class="mx-6 mt-4 flex items-start gap-2.5 rounded-lg border border-state-attention/40 bg-state-attention/[0.06] px-3 py-2"
            data-worktree-untrusted
          >
            <FolderLock class="mt-0.5 size-3.5 shrink-0 text-state-attention" />
            <p class="min-w-0 flex-1 text-[12.5px] text-foreground">{t('worktree.create.untrusted')}</p>
            <Button size="sm" variant="outline" onclick={() => worktrees.reviewTrust()}>
              {t('worktree.create.review')}
            </Button>
          </div>
        {/if}
        <p class="mx-6 mt-3 flex items-start gap-2 text-[12px] text-muted-foreground">
          <Info class="mt-0.5 size-3.5 shrink-0" />{t('worktree.create.ownTrust')}
        </p>
      {/if}
      {#if prompt.error && plan}
        <p class="mx-6 mt-3 text-[12.5px] text-state-error select-text" role="alert">
          {t('worktree.create.error', { message: prompt.error.message })}
        </p>
      {/if}

      <div class="flex items-center justify-end gap-2 px-6 pt-4 pb-5">
        <AlertDialog.Cancel>{t('common.cancel')}</AlertDialog.Cancel>
        <Button disabled={!worktrees.canCreate()} onclick={() => void worktrees.confirmCreate()}>
          {#if prompt.busy && plan}<LoaderCircle class="animate-spin" />{/if}
          {t('worktree.create.confirm')}
        </Button>
      </div>
    {/if}
  </AlertDialog.Content>
</AlertDialog.Root>
