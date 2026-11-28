<script lang="ts">
  // The project of the folded side bar's rail: its rounded square with the strongest mark of its chats
  // at the corner, a short line at the rail's edge under the pointer and a long one while its chats
  // are the ones in view or over the window. The tooltip says what is in it. A click opens its list
  // over the window, whose head is the same switcher as the unfolded side bar's; the right click,
  // Shift+F10 and the menu key open its menu; F2 renames it.
  import type { ChatMark } from '$lib/attention/marks';
  import { ContextMenu, Pressable, ProjectMark, Tip } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { ProjectItem } from '$lib/ipc/client';
  import { plainTitle } from '$lib/layout/title';
  import { projectMeta } from '$lib/stores';
  import { cn } from '$lib/utils';
  import ProjectItems from './ProjectItems.svelte';

  let {
    project,
    mark,
    selected,
    chats,
    waiting,
    onpick,
  }: {
    project: ProjectItem;
    mark: ChatMark | null;
    /** Its chats are the ones in view, or float over the window. */
    selected: boolean;
    /** How many chats it has, and how many of them need the user. */
    chats: number;
    waiting: number;
    onpick: (anchor: HTMLElement) => void;
  } = $props();
  const t = i18n.t;

  let ref = $state<HTMLButtonElement | null>(null);
  let look = $derived(projectMeta.look(project));
  let name = $derived(plainTitle(project.name));
  let tip = $derived(
    [
      name,
      project.missing ? t('shell.side.missing') : null,
      waiting === 1
        ? t('shell.side.waitingOne')
        : waiting > 1
          ? t('shell.side.waiting', { count: waiting })
          : null,
      chats === 1 ? t('shell.side.chatsOne') : t('shell.side.chatsCount', { count: chats }),
    ]
      .filter(Boolean)
      .join('\n'),
  );

  function onkeydown(event: KeyboardEvent): void {
    if (event.key !== 'F2' || event.ctrlKey || event.altKey || event.shiftKey || event.metaKey) return;
    event.preventDefault();
    projectMeta.editing = { id: project.id, name: true };
  }
</script>

<ContextMenu.Root>
  <ContextMenu.Trigger>
    {#snippet child({ props })}
      <div
        {...props}
        class="group/rail relative grid h-[34px] w-[52px] shrink-0 place-items-center"
        data-rail-project={project.id}
      >
        <span
          class={cn(
            'pointer-events-none absolute top-1/2 left-0 w-[3px] -translate-y-1/2 rounded-r-xs transition-[height]',
            selected ? 'h-5 bg-fg' : 'h-0 bg-muted group-hover/rail:h-2',
          )}
          aria-hidden="true"
        ></span>
        <Tip text={tip} lines side="right">
          {#snippet children({ props: tipped })}
            <Pressable
              {...tipped}
              bind:ref
              aria-label={name}
              aria-current={selected ? 'true' : undefined}
              class="grid size-8 place-items-center rounded-md"
              onclick={() => ref && onpick(ref)}
              {onkeydown}
              data-side-row="project"
            >
              <ProjectMark
                glyph={look.glyph}
                letters={look.letters}
                color={look.color}
                size={32}
                badge={mark}
              />
            </Pressable>
          {/snippet}
        </Tip>
      </div>
    {/snippet}
  </ContextMenu.Trigger>
  <ContextMenu.Content label={t('shell.side.projectMenu', { name })}>
    <ProjectItems {project} />
  </ContextMenu.Content>
</ContextMenu.Root>
