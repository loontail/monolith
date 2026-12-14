<script lang="ts">
  // What an operation printed: text only, with Copy aside. A commit a hook stopped can be made
  // without the hooks from here, this once: then that is the action, after Close.
  import { Button, CopyButton, Dialog, LoadingState } from '@monolith/design-system';
  import { gitOps } from '$lib/git';
  import type { GitOp } from '$lib/git/api';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import VisibleText from '../../cards/VisibleText.svelte';

  interface Props {
    open: boolean;
    repo: RepoState;
    op: number;
    of: GitOp;
    /** A hook stopped it. */
    hook: boolean;
    onclose: () => void;
  }

  let { open, repo, op, of, hook, onclose }: Props = $props();
  const t = i18n.t;

  let text = $state.raw<string | null | undefined>(undefined);
  $effect(() => {
    let ended = false;
    void gitOps.output(op).then((printed) => {
      if (!ended) text = printed;
    });
    return () => {
      ended = true;
    };
  });

  /** A hook stopped this commit: it can be made without the hooks. */
  let anyway = $derived(hook && of.op === 'commit');

  function commitAnyway() {
    onclose();
    void repo.commit(true);
  }
</script>

<Dialog {open} title={t('git.dialog.output')} size="xl" initialFocus="safe" {onclose}>
  {#if text === undefined}
    <LoadingState scale="row" />
  {:else if text === null}
    <p class="text-muted">{t('git.dialog.outputGone')}</p>
  {:else}
    <pre
      class="max-h-[60vh] overflow-auto rounded-md border border-line surface-ground px-card-in py-2.5 font-mono text-code wrap-anywhere whitespace-pre-wrap select-text"
      data-git-output><VisibleText {text} /></pre>
  {/if}
  {#snippet aside()}
    {#if text}<CopyButton {text} words="ghost" />{/if}
  {/snippet}
  {#snippet actions()}
    <Button variant={anyway ? 'ghost' : 'quiet'} data-safe onclick={onclose}>{t('git.dialog.close')}</Button>
    {#if anyway}
      <Button variant="softDanger" onclick={commitAnyway}>{t('git.dialog.commitAnyway')}</Button>
    {/if}
  {/snippet}
</Dialog>
