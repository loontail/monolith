<script lang="ts">
  // The menu of Find's ⋯ chip: the text looked for in what the commits changed (slow, on Enter),
  // merges or not, and the words that can be typed into the field for each filter; a word's click
  // puts it there.
  import { Pressable, Segmented, Switch } from '$lib/components/ui';
  import type { Merges } from '$lib/git/find';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';

  let { repo, onword }: { repo: RepoState; onword: (word: string) => void } = $props();
  const t = i18n.t;
  const uid = $props.id();

  let find = $derived(repo.find);
  let c = $derived(find.conditions);

  /** What can be typed, an example of each, and what it does. */
  const WORDS: readonly (readonly [string, string, MessageKey])[] = [
    ['author:', 'kim', 'git.find.wordAuthor'],
    ['since:', '7d', 'git.find.wordSince'],
    ['until:', '2026-11-01', 'git.find.wordUntil'],
    ['path:', 'src/', 'git.find.wordPath'],
    ['branch:', 'main', 'git.find.wordBranch'],
    ['merges:', 'only', 'git.find.wordMerges'],
    ['in:', 'changes', 'git.find.wordChanges'],
  ];
</script>

<div class="grid gap-1 p-1" data-find-more>
  <div class="flex items-start gap-3 rounded-sm px-1.5 py-1.5">
    <div class="grid min-w-0 flex-1 gap-px">
      <span id="{uid}-changes" class="text-base">{t('git.find.lookInChanges')}</span>
      <span id="{uid}-changes-why" class="text-label text-muted">{t('git.find.changesHint')}</span>
    </div>
    <Switch
      checked={c.changes}
      labelledby="{uid}-changes"
      describedby="{uid}-changes-why"
      onchange={(changes) => find.set({ changes })}
      data-find-changes-switch
    />
  </div>
  <div class="flex items-center gap-3 px-1.5 py-1">
    <span class="min-w-0 flex-1 text-base">{t('git.find.merges')}</span>
    <Segmented
      size="sm"
      label={t('git.find.merges')}
      value={c.merges}
      items={[
        { value: 'all', label: t('git.find.mergesAll') },
        { value: 'without', label: t('git.find.mergesWithout') },
        { value: 'only', label: t('git.find.mergesOnly') },
      ]}
      onchange={(merges: Merges) => find.set({ merges })}
      data-find-merges
    />
  </div>
  <div class="mx-0.5 my-1 h-px bg-line" aria-hidden="true"></div>
  <p class="px-1.5 pb-0.5 text-caption text-faint">{t('git.find.words')}</p>
  <ul class="grid" aria-label={t('git.find.words')}>
    {#each WORDS as [word, example, what] (word)}
      <li>
        <Pressable
          class="flex h-7 w-full items-center gap-2 rounded-sm px-1.5 text-left over:bg-hover"
          onclick={() => onword(word)}
          data-find-word={word}
        >
          <span class="shrink-0 mono text-code">{word}<span class="text-faint">{example}</span></span>
          <span class="min-w-0 flex-1 truncate text-right text-label text-muted">{t(what)}</span>
        </Pressable>
      </li>
    {/each}
  </ul>
</div>
