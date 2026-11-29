<script lang="ts">
  // Several commits selected: how many, and each of them as the graph has it, newest first. What can
  // be done with them is in their menu; a row shows that commit alone.
  import { CardList, fullText, PanelBody, Pressable, Tip } from '$lib/components/ui';
  import { fullTime, shortAge } from '$lib/age';
  import { visibleText } from '$lib/cards/visibleText';
  import { minute } from '$lib/git/minute.svelte';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import AuthorMark from '../git-profiles/AuthorMark.svelte';

  let { repo, ids }: { repo: RepoState; ids: readonly string[] } = $props();
  const t = i18n.t;

  let rows = $derived(ids.flatMap((id) => repo.graph.commits[repo.graph.indexOf(id)] ?? []));
</script>

<PanelBody data-git-scroll data-git-several={ids.length}>
  <h2 class="text-title">{t('git.several.title', { n: ids.length })}</h2>
  <CardList label={t('git.several.list')}>
    {#each rows as c (c.id)}
      <Pressable
        class="flex min-h-9 w-full min-w-0 items-center gap-2.5 px-[13px] text-left text-row over:bg-hover"
        onclick={() => repo.show(c.id)}
        data-git-several-row={c.id}
      >
        <AuthorMark name={c.author.name} email={c.author.email} />
        <span class="min-w-0 flex-1 truncate" use:fullText>{visibleText(c.subject)}</span>
        <Tip text={fullTime(c.at)}>
          {#snippet children({ props })}
            <span {...props} class="shrink-0 text-faint tabular-nums">{shortAge(c.at, minute.now)}</span>
          {/snippet}
        </Tip>
        <span class="shrink-0 mono text-faint">{c.id.slice(0, 7)}</span>
      </Pressable>
    {/each}
  </CardList>
</PanelBody>
