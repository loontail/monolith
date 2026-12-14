<script lang="ts">
  // A commit of Blame: its subject, who and when, its hash, and the way to
  // it in the Git tab. It hangs at the line's "who" cell, 320 wide.
  import { Button, CutText, Popover } from '@monolith/design-system';
  import { fullTime } from '$lib/age';
  import { visibleText } from '@monolith/design-system/visibleText';
  import { git } from '$lib/git';
  import type { BlameCommit } from '$lib/git/api';
  import { openCommit } from '$lib/git/open';
  import { i18n } from '$lib/i18n/index.svelte';
  import { POP_WIDTH } from '@monolith/design-system/sizes';
  import AuthorMark from '../git-profiles/AuthorMark.svelte';

  interface Props {
    repoId: string;
    commit: BlameCommit;
    anchor: HTMLElement;
    open: boolean;
    /** It came by a click: the focus goes into it. */
    focus: boolean;
    onpointerenter?: () => void;
    onpointerleave?: () => void;
  }

  let { repoId, commit, anchor, open = $bindable(), focus, onpointerenter, onpointerleave }: Props = $props();
  const t = i18n.t;

  let projectId = $derived(git.projectOf(repoId));
</script>

<Popover.Root bind:open>
  <Popover.Content
    {anchor}
    width={POP_WIDTH.md}
    pad="info"
    side="bottom"
    align="start"
    label={visibleText(commit.summary)}
    initialFocus={focus ? 'first' : 'none'}
    {onpointerenter}
    {onpointerleave}
    data-git-blame-card={commit.id}
  >
    <div class="flex flex-col gap-2.5">
      <p class="font-semibold wrap-anywhere caps-top">{visibleText(commit.summary)}</p>
      <div class="flex min-w-0 items-center gap-2">
        <AuthorMark
          name={commit.author.name}
          email={commit.author.email}
          bare
          repo={repoId}
          commit={commit.id}
        />
        <CutText text={visibleText(commit.author.name || commit.author.email)} tip />
      </div>
      <span class="text-muted">{fullTime(commit.time)}</span>
      <span class="mono text-label text-muted">{commit.id.slice(0, 7)}</span>
      {#if projectId}
        <Button
          class="self-start"
          variant="quiet"
          size="sm"
          onclick={() => {
            open = false;
            if (projectId) openCommit(projectId, repoId, commit.id);
          }}
        >
          {t('git.blame.openCommit')}
        </Button>
      {/if}
    </div>
  </Popover.Content>
</Popover.Root>
