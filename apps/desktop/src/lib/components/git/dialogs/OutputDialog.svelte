<script lang="ts">
  // What an operation printed (docs/design/redesign/git.md 2.9): text only. A commit a hook stopped can be
  // made without the hooks from here, this once.
  import { Button, copied, Dialog, LoadingState } from '$lib/components/ui';
  import { Check, Copy } from '$lib/components/ui/icons';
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
  const copy = copied();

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

  function anyway() {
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
      class="max-h-[60vh] overflow-auto rounded-md border border-line surface-ground px-[13px] py-2.5 font-mono text-code wrap-anywhere whitespace-pre-wrap select-text"
      data-git-output><VisibleText {text} /></pre>
  {/if}
  {#snippet aside()}
    {#if hook && of.op === 'commit'}
      <Button variant="danger" onclick={anyway}>{t('git.dialog.commitAnyway')}</Button>
    {/if}
  {/snippet}
  {#snippet actions()}
    {#if text}
      {@const printed = text}
      <Button variant="ghost" icon={copy.on ? Check : Copy} onclick={() => void copy.write(printed)}>
        {t('git.dialog.copy')}
      </Button>
    {/if}
    <Button variant="quiet" data-safe onclick={onclose}>{t('git.dialog.close')}</Button>
  {/snippet}
</Dialog>
