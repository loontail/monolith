<script lang="ts">
  // The Skills page's lists: the skills in the list Claude Code gives the model, each with what its
  // entry costs, most first, and the ones not in it (off, or not reported). A row opens its detail
  // under it, as in Loaded: its state, where it comes from, its file with "Open SKILL.md", and
  // "Turn off here".
  import { BarRow, CardList, DetailRow, ItemRow } from '$lib/components/ui';
  import type { SkillItem } from '$lib/context/model';
  import { tokenLines } from '$lib/context/pages';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { LiveSession } from '$lib/stores/sessions.svelte';
  import { showDetail } from './refocus';
  import SkillDetail from './SkillDetail.svelte';

  interface Props {
    session: LiveSession;
    skills: readonly SkillItem[];
    /** The Skills row's tokens, as the report counts them. */
    total: number | null;
    onopen: (path: string) => void;
  }

  let { session, skills, total, onopen }: Props = $props();
  const t = i18n.t;

  let part = $derived(session.parts.context);
  let listed = $derived(
    skills.filter((s) => s.tokens !== null).sort((a, b) => (b.tokens ?? 0) - (a.tokens ?? 0)),
  );
  let unlisted = $derived(skills.filter((s) => s.tokens === null));
  let lines = $derived(
    new Map(
      tokenLines(
        listed.map((s) => ({ key: s.key, name: s.name, tokens: s.tokens ?? 0 })),
        total,
      ).map((l) => [l.key, l]),
    ),
  );

  function toggle(key: string): void {
    const opening = part.openItem !== key;
    part.openItem = opening ? key : null;
    if (opening) void showDetail(key);
  }
</script>

{#snippet detail(item: SkillItem)}
  {#if part.openItem === item.key}
    <DetailRow data-detail={item.key}><SkillDetail {session} {item} {onopen} /></DetailRow>
  {/if}
{/snippet}

{#if listed.length > 0}
  <CardList label={t('ctx.skills.listed')} hint={t('ctx.page.tokens')} data-group="listed">
    {#each listed as item (item.key)}
      {@const line = lines.get(item.key)}
      <BarRow
        name={item.name}
        source={item.source}
        percent={line?.percent ?? 1}
        value={line?.value ?? ''}
        tone="muted"
        expanded={part.openItem === item.key}
        onclick={() => toggle(item.key)}
        data-item={item.key}
      />
      {@render detail(item)}
    {/each}
  </CardList>
{/if}

{#if unlisted.length > 0}
  <CardList label={t('ctx.skills.unlisted')} data-group="unlisted">
    {#each unlisted as item (item.key)}
      <ItemRow
        size="compact"
        mark={item.mark}
        title={item.name}
        source={item.source ?? undefined}
        status={item.status ?? undefined}
        selected={part.openItem === item.key}
        aria-expanded={part.openItem === item.key}
        onclick={() => toggle(item.key)}
        data-item={item.key}
      />
      {@render detail(item)}
    {/each}
  </CardList>
{/if}
