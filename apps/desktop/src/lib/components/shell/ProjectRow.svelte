<script lang="ts">
  // A project in the side bar (shell.md 2.5): its name folds its chats away, and folded it shows the
  // strongest mark of them. Only the name is pressed: nothing lights up but the line under it. What
  // can be done with a project is in Settings.
  import { fullText, Pressable, StateMark } from '$lib/components/ui';
  import { ChevronDown, ChevronRight } from '$lib/components/ui/icons';
  import { plainTitle } from '$lib/layout/title';
  import { ui } from '$lib/stores';
  import { cn } from '$lib/utils';
  import { projectRow, type SideGroup } from './side';

  /** `stop`: the list's one tab stop. */
  let { group, stop }: { group: SideGroup; stop: boolean } = $props();

  let project = $derived(group.project);
  let Chevron = $derived(group.expanded ? ChevronDown : ChevronRight);
</script>

<!-- Bold in the side bar's `nav`, `fg` under the pointer, as every row there. -->
<div class="flex h-[30px] items-center pr-0.5 pl-2 text-nav hover:text-fg" data-project={project.id}>
  <Pressable
    inset
    class="group/project flex h-full min-w-0 flex-1 items-center gap-[9px] rounded-sm text-left font-semibold"
    aria-expanded={group.expanded}
    tabindex={stop ? 0 : -1}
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
