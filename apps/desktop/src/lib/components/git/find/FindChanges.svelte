<script lang="ts">
  // The row of Find's strip while the text is looked for in what the commits changed: before, that
  // it reads every change and runs on Enter; while it runs, how far it got, with Stop; after, how
  // many it found, lit in the graph, and the lines of their changes that hold the text in a menu
  // (a click shows the commit).
  import { Button, ErrorState, Popover, Pressable, ProgressBar, Spinner } from '$lib/components/ui';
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
  let open = $state(false);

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

<div
  class="flex min-h-[26px] min-w-0 items-center gap-2 text-label text-muted"
  role="status"
  data-find-changes
>
  {#if !search}
    <span class="min-w-0 flex-1 truncate">{t('git.find.changesHint')}</span>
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
  {:else if search.error}
    <ErrorState
      scale="row"
      class="min-w-0 flex-1"
      text={t('git.find.changesFailed', { reason: search.error.message })}
    />
  {:else if search.running}
    <Spinner />
    <span class="shrink-0 font-semibold text-fg">{t('git.find.changesReading')}</span>
    <ProgressBar
      value={percent}
      width="full"
      tone="muted"
      label={t('git.find.changesProgressLabel')}
      class="min-w-12 flex-1"
    />
    <span class="shrink-0 tabular-nums">
      {t('git.find.changesProgress', {
        done: figure(search.done),
        total: figure(search.total),
        n: figure(search.hits.length),
      })}
    </span>
    <Button variant="ghost" size="sm" onclick={() => find.stopChanges()} data-find-changes-stop>
      {t('git.find.changesStop')}
    </Button>
  {:else}
    <span class="min-w-0 flex-1 truncate tabular-nums" data-find-changes-done>
      {search.stopped
        ? t('git.find.changesStopped', {
            done: figure(search.done),
            total: figure(search.total),
            n: figure(search.hits.length),
          })
        : t('git.find.changesDone', { n: figure(search.hits.length), total: figure(search.total) })}
      {#if search.more}
        · {t('git.find.changesMore', { total: figure(search.total) })}
      {/if}
    </span>
    {#if search.hits.length > 0}
      <Popover.Root bind:open>
        <Popover.Trigger>
          {#snippet child({ props })}
            <Button {...props} variant="ghost" size="sm" chevron data-find-hits-open>
              {t('git.find.hitLines')}
            </Button>
          {/snippet}
        </Popover.Trigger>
        <Popover.Content label={t('git.find.hits')} width={420} align="end">
          <ul class="grid gap-px" aria-label={t('git.find.hits')} data-find-hits>
            {#each search.hits as hit (hit.id)}
              {@const commit = commitOf(hit)}
              <li>
                <Pressable
                  class="grid w-full gap-0.5 rounded-sm px-2 py-1.5 text-left over:bg-hover"
                  onclick={() => {
                    open = false;
                    repo.show(hit.id);
                  }}
                  data-find-hit={hit.id}
                >
                  <span class="truncate">{visibleText(commit?.subject ?? hit.id.slice(0, 7))}</span>
                  <span class="truncate text-caption text-faint tabular-nums">{metaOf(hit.id, commit)}</span>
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
        </Popover.Content>
      </Popover.Root>
    {/if}
  {/if}
</div>
