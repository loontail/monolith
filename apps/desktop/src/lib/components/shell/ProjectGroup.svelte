<script lang="ts">
  // A project in the side bar (shell.md 2.5): its name folds its chats away, and folded it shows the
  // strongest mark of them. What can be done with a project is in Settings.
  import { fullText, NavRow, Pressable, StateMark } from '$lib/components/ui';
  import { ChevronDown, ChevronRight } from '$lib/components/ui/icons';
  import { i18n } from '$lib/i18n/index.svelte';
  import { plainTitle } from '$lib/layout/title';
  import { ui } from '$lib/stores';
  import { cn } from '$lib/utils';
  import ChatRow from './ChatRow.svelte';
  import { chatRow, missingRow, moreRow, projectRow, type SideGroup } from './side';

  /** `stop`: the list's one tab stop. */
  let { group, stop }: { group: SideGroup; stop: string } = $props();
  const t = i18n.t;

  let project = $derived(group.project);
  let Chevron = $derived(group.expanded ? ChevronDown : ChevronRight);
</script>

<!-- Only the name is pressed: nothing lights up but the line under it. -->
<div class="flex h-[30px] shrink-0 items-center pr-0.5 pl-2" data-project={project.id}>
  <Pressable
    inset
    class="group/project flex h-full min-w-0 flex-1 items-center gap-[9px] rounded-sm text-left font-semibold"
    aria-expanded={group.expanded}
    tabindex={stop === projectRow(project.id) ? 0 : -1}
    onclick={() => ui.toggleExpanded(project.id)}
    data-side-row={projectRow(project.id)}
  >
    <Chevron size={13} class="shrink-0 text-muted" />
    <span
      class={cn(
        'min-w-0 truncate underline-offset-3 group-hover/project:underline',
        project.missing && 'text-faint',
      )}
      use:fullText
    >
      {plainTitle(project.name)}
    </span>
  </Pressable>
  {#if group.mark}
    <StateMark state={group.mark} class="mr-2 w-3" />
  {/if}
</div>

{#if group.expanded}
  <div class="flex shrink-0 flex-col gap-px" role="group" aria-label={plainTitle(project.name)}>
    {#if project.missing}
      <NavRow
        label={t('shell.side.missing')}
        tone="error"
        indent={51}
        tabindex={stop === missingRow(project.id) ? 0 : -1}
        onclick={() => ui.openSettings('projects', { project: project.id })}
        data-side-row={missingRow(project.id)}
      />
    {/if}
    {#each group.shown as item (item.session.id)}
      <ChatRow {item} stop={stop === chatRow(item.session.id)} />
    {/each}
    {#if group.empty}
      <div class="flex h-[30px] items-center pl-[51px] text-faint">{t('shell.side.noChats')}</div>
    {/if}
    {#if group.more}
      <NavRow
        label={t(group.more === 'all' ? 'ui.showAll' : 'shell.side.showFewer')}
        tone="muted"
        indent={51}
        tabindex={stop === moreRow(project.id) ? 0 : -1}
        onclick={() => ui.toggleAllShown(project.id)}
        data-side-row={moreRow(project.id)}
      />
    {/if}
  </div>
{/if}
