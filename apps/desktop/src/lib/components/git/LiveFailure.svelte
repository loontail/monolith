<script lang="ts">
  // A Git failure at the pill or the node it failed on: what failed and why, what can be done about it
  // (`FailureActs`: the same button as the card's, and the output), and × in its corner. It opens as
  // the failure comes, with the focus in it unless the user is typing somewhere; Tab goes through its
  // buttons and Esc or × closes the failure. A press elsewhere only puts it away: the place keeps its
  // red rim, and a click on it brings the popup back.
  import { Button, IconButton, Popover } from '@monolith/design-system';
  import { Ban, X } from '@monolith/design-system/icons';
  import { visibleText } from '@monolith/design-system/visibleText';
  import type { GitFailure, GitOp } from '$lib/git/api';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { ACTION_WORDS, failureText, runText } from '$lib/git/words';
  import { i18n } from '$lib/i18n/index.svelte';
  import { POP_WIDTH } from '@monolith/design-system/sizes';
  import { FailureActs } from './failureActs.svelte';

  interface Props {
    projectId: string;
    repo: RepoState;
    op: GitOp;
    failure: GitFailure;
    /** The pill or the node it hangs from. */
    anchor: HTMLElement | null;
  }

  let { projectId, repo, op, failure, anchor }: Props = $props();
  const t = i18n.t;
  const id = $props.id();

  const acts = new FailureActs(() => ({ projectId, repo, failed: { failure, op }, where: 'tab' }));

  let open = $derived(anchor !== null && repo.live.folded !== failure && repo.failure?.failure === failure);
  /** The user types somewhere: the focus stays there, and the popup only shows. */
  const typing = () => {
    const at = document.activeElement;
    return at instanceof HTMLElement && (at.isContentEditable || at.matches('input, textarea, select'));
  };
  let focus = $state<'first' | 'none'>('first');
  $effect.pre(() => {
    if (open) focus = typing() ? 'none' : 'first';
  });

  let title = $derived(t('git.card.failed', { what: runText(op, repo) }));
  let words = $derived(visibleText(failureText(failure, op, repo)));
</script>

<Popover.Root
  bind:open={
    () => open,
    (on) => {
      // Put away, not closed: the place keeps its rim.
      if (!on && repo.failure?.failure === failure) repo.live.folded = failure;
    }
  }
>
  <Popover.Content
    {anchor}
    label={title}
    pad="info"
    width={POP_WIDTH.md}
    initialFocus={focus}
    onescape={() => repo.dismiss()}
    data-git-live-failure
  >
    <!-- Its words, then its buttons, then × (the order of Tab); × stands at the words' end. -->
    <div class="pop">
      <div class="head flex min-w-0 items-start gap-icon">
        <Ban size={16} class="mt-px shrink-0 text-error" />
        <div role="alert" aria-labelledby="{id}-title" class="grid min-w-0 flex-1 gap-0.5 leading-note">
          <span id="{id}-title" class="wrap-anywhere">{title}</span>
          {#if words}<span class="text-label text-muted wrap-anywhere">{words}</span>{/if}
        </div>
      </div>
      {#if acts.action !== 'none' || failure.output}
        <div class="acts flex min-w-0 flex-wrap items-center gap-2 pl-7">
          {#if acts.action !== 'none'}
            <Button variant="quiet" size="sm" onclick={() => acts.act()}>
              {t(ACTION_WORDS[acts.action])}
            </Button>
          {/if}
          {#if failure.output && acts.action !== 'output'}
            <Button variant="ghost" size="sm" onclick={() => acts.showOutput()}>
              {t('git.strip.output')}
            </Button>
          {/if}
        </div>
      {/if}
      <IconButton
        label={t('ui.close')}
        icon={X}
        size="sm"
        class="close -my-1 -mr-1"
        onclick={() => repo.dismiss()}
        data-git-live-close
      />
    </div>
  </Popover.Content>
</Popover.Root>

<style>
  .pop {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    grid-template-areas: 'head close' 'acts acts';
    column-gap: calc(var(--spacing) * 2);
    row-gap: calc(var(--spacing) * 2.5);
  }
  .head {
    grid-area: head;
  }
  .acts {
    grid-area: acts;
  }
  .pop :global(.close) {
    grid-area: close;
  }
</style>
