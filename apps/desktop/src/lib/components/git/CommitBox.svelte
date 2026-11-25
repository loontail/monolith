<script lang="ts" module>
  const drafts = $state<Record<string, string>>({});
</script>

<script lang="ts">
  // The commit box (W4-04; ide-layout.md §6.2): a message and Commit, which commits the
  // staged changes on the click (or Ctrl+Enter). "Amend last commit" in its menu turns the
  // button into Amend. Hooks are named first when present (HookDialog). The message stays
  // a draft of this view only; nothing is sent anywhere.
  import ChevronDown from '@lucide/svelte/icons/chevron-down';
  import LoaderCircle from '@lucide/svelte/icons/loader-circle';
  import * as DropdownMenu from '$lib/components/ui/dropdown-menu/index.js';
  import { git } from '$lib/git';
  import type { Repo } from '$lib/git/compat';
  import { i18n } from '$lib/i18n/index.svelte';
  import { cn } from '$lib/utils';

  let {
    projectId,
    repo,
    multiline = false,
  }: { projectId: string; repo: Repo; multiline?: boolean } = $props();
  const t = i18n.t;

  // Drafts per repository, kept while the app runs (the panel and the tab share them).
  let message = $derived(drafts[repo.id] ?? '');
  let amend = $state(false);
  let busy = $derived(git.busy[repo.id] === true);
  let staged = $derived(repo.status?.staged ?? 0);
  let unborn = $derived(!repo.status?.head);
  let ready = $derived(message.trim().length > 0 && !busy && (amend ? !unborn : staged > 0));

  function setMessage(text: string): void {
    drafts[repo.id] = text;
  }

  async function commit(): Promise<void> {
    if (!ready) return;
    const ok = await git.commit(projectId, repo, message, amend);
    if (ok) {
      drafts[repo.id] = '';
      amend = false;
    }
  }

  function onkeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter' && (event.ctrlKey || !multiline) && !event.shiftKey) {
      event.preventDefault();
      void commit();
    }
  }
</script>

<div class={cn('flex gap-1.5', multiline ? 'flex-col' : 'items-center')} data-git-commit-box>
  {#if multiline}
    <textarea
      rows="3"
      class="min-h-[52px] w-full resize-y rounded-md border border-border bg-input px-2 py-1.5 text-[12px] leading-[1.45] text-foreground placeholder:text-faint focus:border-border-strong focus:outline-none"
      placeholder={amend ? t('git.commit.amendPlaceholder') : t('git.commit.placeholder')}
      aria-label={t('git.commit.message')}
      value={message}
      oninput={(e) => setMessage(e.currentTarget.value)}
      {onkeydown}></textarea>
  {:else}
    <input
      class="h-7 min-w-0 flex-1 rounded-md border border-border bg-input px-2 text-[12px] text-foreground placeholder:text-faint focus:border-border-strong focus:outline-none"
      placeholder={amend ? t('git.commit.amendPlaceholder') : t('git.commit.placeholder')}
      aria-label={t('git.commit.message')}
      value={message}
      oninput={(e) => setMessage(e.currentTarget.value)}
      {onkeydown}
    />
  {/if}
  <div class={cn('flex shrink-0 items-center', multiline && 'justify-end')}>
    <button
      type="button"
      class="flex h-7 items-center gap-1 rounded-l-md bg-primary px-2.5 text-[12px] font-medium text-primary-foreground hover:bg-primary/88 disabled:opacity-40"
      disabled={!ready}
      title={staged === 0 && !amend ? t('git.commit.nothingStaged') : undefined}
      onclick={() => void commit()}
      data-git-commit
    >
      {#if busy}<LoaderCircle class="size-3 animate-spin" />{/if}
      {amend ? t('git.commit.amend') : t('git.commit.button')}
    </button>
    <DropdownMenu.Root>
      <DropdownMenu.Trigger>
        {#snippet child({ props })}
          <button
            {...props}
            type="button"
            class="grid h-7 w-5 place-items-center rounded-r-md border-l border-primary-foreground/20 bg-primary text-primary-foreground hover:bg-primary/88"
            aria-label={t('git.commit.options')}
          >
            <ChevronDown class="size-3" />
          </button>
        {/snippet}
      </DropdownMenu.Trigger>
      <DropdownMenu.Content align="end" class="w-52">
        <DropdownMenu.CheckboxItem
          checked={amend}
          disabled={unborn}
          onCheckedChange={(v) => (amend = v === true)}
        >
          {t('git.commit.amendToggle')}
        </DropdownMenu.CheckboxItem>
      </DropdownMenu.Content>
    </DropdownMenu.Root>
  </div>
</div>
{#if git.failures[repo.id]}
  {@const failure = git.failures[repo.id]}
  <p
    class="mt-1 flex items-start gap-2 text-[11.5px] text-state-error select-text"
    role="alert"
    data-git-failure
  >
    <span class="min-w-0 flex-1 break-words">{failure?.error.message}</span>
    {#if failure?.retry}
      <button
        type="button"
        class="shrink-0 underline-offset-2 hover:underline"
        onclick={() => void failure.retry?.()}
      >
        {t('git.retry')}
      </button>
    {/if}
  </p>
{/if}
