<script lang="ts">
  // The look into what the commits changed, in the Find window: before it, that it reads every
  // change and runs on Enter; while it runs, how far it got with Stop; after it, what it found:
  // each commit with the lines of its changes that hold the text, a click shows it in the graph.
  import { Button, ErrorState, Pressable, ProgressBar, Spinner } from '$lib/components/ui';
  import { shortAge } from '$lib/age';
  import { visibleText } from '$lib/cards/visibleText';
  import type { ChangeHit } from '$lib/git/api';
  import { minute } from '$lib/git/minute.svelte';
  import type { RepoState } from '$lib/git/repo.svelte';
  import { i18n } from '$lib/i18n/index.svelte';
  import { figure } from './words';

  let { repo }: { repo: RepoState } = $props();
  const t = i18n.t;

  let find = $derived(repo.find);
  let search = $derived(find.search);
  let ready = $derived(find.conditions.text.trim() !== '');
  let percent = $derived(search && search.total > 0 ? (search.done / search.total) * 100 : 0);

  function commitOf(hit: ChangeHit) {
    return repo.graph.commits[repo.graph.indexOf(hit.id)] ?? null;
  }

  /** "9f31c0a · Sam · 12 min": the author and when where the commit was read. */
  function metaOf(id: string, commit: ReturnType<typeof commitOf>): string {
    const parts = [id.slice(0, 7)];
    if (commit) parts.push(visibleText(commit.author.name), shortAge(commit.at, minute.now));
    return parts.join(' · ');
  }
</script>

<div class="grid gap-1.5" data-find-changes>
  {#if !search}
    <div class="flex items-center gap-2 rounded-md border border-line px-2.5 py-2 text-label text-muted">
      <span class="min-w-0 flex-1">{t('git.find.changesHint')}</span>
      <Button
        variant="outline"
        size="sm"
        disabled={!ready}
        hint="Enter"
        onclick={() => void find.searchChanges()}
        data-find-changes-run
      >
        {t('git.find.changesRun')}
      </Button>
    </div>
  {:else}
    <div class="grid gap-1.5 rounded-md border border-line surface-ground px-2.5 py-2" role="status">
      {#if search.error}
        <ErrorState scale="row" text={t('git.find.changesFailed', { reason: search.error.message })} />
      {:else if search.running}
        <div class="flex items-center gap-2">
          <Spinner />
          <span class="min-w-0 flex-1 font-semibold">{t('git.find.changesReading')}</span>
          <Button variant="ghost" size="sm" onclick={() => find.stopChanges()} data-find-changes-stop>
            {t('git.find.changesStop')}
          </Button>
        </div>
        <ProgressBar value={percent} width="full" tone="muted" label={t('git.find.changesProgressLabel')} />
        <span class="text-label text-muted tabular-nums">
          {t('git.find.changesProgress', {
            done: figure(search.done),
            total: figure(search.total),
            n: figure(search.hits.length),
          })}
        </span>
      {:else}
        <span class="text-label text-muted tabular-nums" data-find-changes-done>
          {search.stopped
            ? t('git.find.changesStopped', {
                done: figure(search.done),
                total: figure(search.total),
                n: figure(search.hits.length),
              })
            : t('git.find.changesDone', { n: figure(search.hits.length), total: figure(search.total) })}
        </span>
        {#if search.more}
          <span class="text-label text-faint tabular-nums">
            {t('git.find.changesMore', { total: figure(search.total) })}
          </span>
        {/if}
      {/if}
    </div>
    {#if search.hits.length > 0}
      <ul class="grid gap-px" aria-label={t('git.find.hits')} data-find-hits>
        {#each search.hits as hit (hit.id)}
          {@const commit = commitOf(hit)}
          <li>
            <Pressable
              class="grid w-full gap-0.5 rounded-sm px-1.5 py-1 text-left over:bg-hover"
              onclick={() => repo.show(hit.id)}
              data-find-hit={hit.id}
            >
              <span class="truncate">{visibleText(commit?.subject ?? hit.id.slice(0, 7))}</span>
              <span class="truncate text-caption text-faint tabular-nums">
                {metaOf(hit.id, commit)}
              </span>
              {#each hit.lines as line, i (i)}
                <span class="flex min-w-0 gap-1.5 text-caption">
                  <span class="shrink-0 mono {line.added ? 'text-change-add' : 'text-change-del'}">
                    {line.added ? '+' : '−'}
                  </span>
                  <span class="min-w-0 truncate mono text-muted">{visibleText(line.text.trim())}</span>
                </span>
              {/each}
              {#if hit.more > 0}
                <span class="text-caption text-faint">{t('git.find.hitMore', { n: hit.more })}</span>
              {/if}
            </Pressable>
          </li>
        {/each}
      </ul>
    {/if}
  {/if}
</div>
