<script lang="ts">
  // Squash: commits of the branch's own line made one. The message is theirs, oldest first, for the
  // user to change. Commits a remote has already are history that was pushed: the next push replaces
  // it there. Squash waits for a message; Enter in it starts a new line.
  import { Button, Dialog, Field, Skeleton, Textarea } from '$lib/components/ui';
  import type { CommitView } from '$lib/git/api';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { i18n } from '$lib/i18n/index.svelte';

  interface Props {
    open: boolean;
    repo: RepoState;
    /** Newest first. */
    commits: readonly string[];
    onclose: () => void;
  }

  let { open, repo, commits, onclose }: Props = $props();
  const t = i18n.t;
  const form = $props.id();

  let views = $state.raw<readonly (CommitView | null)[] | null>(null);
  $effect(() => {
    void Promise.all(commits.map((id) => repo.needCommit(id))).then((read) => (views = read));
  });

  /** Each commit's message, oldest first; the graph's subject of one that could not be read. */
  function together(read: readonly (CommitView | null)[]): string {
    return commits
      .map((id, i) => {
        const view = read[i];
        if (!view) return repo.graph.commits[repo.graph.indexOf(id)]?.subject ?? '';
        return [view.subject, view.body].filter((part) => part !== '').join('\n\n');
      })
      .reverse()
      .filter((text) => text !== '')
      .join('\n\n');
  }

  let message = $state('');
  let filled = false;
  $effect(() => {
    if (!views || filled) return;
    filled = true;
    message = together(views);
  });

  let pushed = $derived(views?.some((v) => v?.pushed) ?? false);
  let valid = $derived(views !== null && message.trim() !== '');

  function submit(event: SubmitEvent) {
    event.preventDefault();
    if (!valid) return;
    onclose();
    void repo.act({ op: 'squash', commits: [...commits], message }).then((result) => {
      // The commits that were selected are gone.
      if (result?.kind === 'done') repo.select({ kind: 'work' });
    });
  }
</script>

<Dialog {open} title={t('git.dialog.squash', { n: commits.length })} {onclose}>
  <form id={form} class="grid gap-4" onsubmit={submit} data-git-squash>
    {#if views}
      <Field label={t('git.dialog.squashMessage')}>
        {#snippet children({ id })}
          <Textarea bind:value={message} {id} maxHeight={320} />
        {/snippet}
      </Field>
    {:else}
      <Skeleton lines={4} label={t('git.dialog.squashReading')} />
    {/if}
    {#if pushed}<p class="text-attention" data-git-squash-pushed>{t('git.dialog.squashPushed')}</p>{/if}
  </form>
  {#snippet actions()}
    <Button variant="ghost" data-safe onclick={onclose}>{t('ui.cancel')}</Button>
    <Button
      type="submit"
      {form}
      variant="primary"
      disabled={!valid}
      why={views !== null && message.trim() === '' ? t('git.dialog.typeMessage') : undefined}
    >
      {t('git.dialog.squashDo')}
    </Button>
  {/snippet}
</Dialog>
