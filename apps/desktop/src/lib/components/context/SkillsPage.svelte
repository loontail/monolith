<script lang="ts">
  // Context, Skills, opened from the skills' row of Everything by size ("‹ Everything by size"): what
  // the skills' entries in the list the CLI gives the model take, their share of the window and how
  // many there are, what those tokens are; then each skill with its tokens, a row opening its detail
  // under it (SkillsList), where its file opens in an editor tab.
  import { CardList, EmptyState, ErrorState, LoadingState } from '$lib/components/ui';
  import { categoryTokens, skillsHead } from '$lib/context/pages';
  import { i18n } from '$lib/i18n/index.svelte';
  import { sessions } from '$lib/stores';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import type { LoadedView } from './loaded.svelte';
  import { openContextFile } from './open';
  import PageHead from './PageHead.svelte';
  import SkillsList from './SkillsList.svelte';

  let { session, loaded, onback }: { session: LiveSession; loaded: LoadedView; onback: () => void } =
    $props();
  const t = i18n.t;

  let report = $derived(loaded.report);
  let head = $derived(skillsHead(report, t));
  let error = $derived(report ? null : (sessions.usage.viewErrors.get(session.id) ?? null));
  const openFile = (path: string) => void openContextFile(session, path);
</script>

<PageHead
  back={t('ctx.page.usage')}
  {onback}
  title={t('ctx.group.skills')}
  value={head.value}
  share={head.share}
  about={t('ctx.about.skills')}
/>

{#if !report}
  <CardList data-group="report">
    {#if error}
      <ErrorState
        scale="row"
        text={t('ctx.space.noAnswer')}
        actions={[
          { label: t('ctx.tryAgain'), onclick: () => void sessions.usage.viewReads(session.id, true) },
        ]}
      />
    {:else if loaded.reportReading}
      <LoadingState scale="row" text={t('ctx.reading')} />
    {:else}
      <EmptyState scale="row" text={t('ctx.notReported')} />
    {/if}
  </CardList>
{:else}
  <SkillsList {session} skills={loaded.skills} total={categoryTokens(report, 'skills')} onopen={openFile} />
{/if}
