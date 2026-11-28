<script lang="ts">
  // A project on the rail: its rounded square with the strongest mark of its chats at the corner, a
  // short line at the rail's edge under the pointer and a long one while its chats are the list's.
  // The tooltip says what is in it. A click shows its chats (folded: over the window); the right
  // click, Shift+F10 and the menu key open its menu; F2 renames it. A pinned one is dragged among
  // the pinned ones to its place.
  import type { ChatMark } from '$lib/attention/marks';
  import { ContextMenu, Pressable, ProjectMark, Tip } from '$lib/components/ui';
  import { i18n } from '$lib/i18n/index.svelte';
  import type { ProjectItem } from '$lib/ipc/client';
  import { plainTitle } from '$lib/layout/title';
  import { layout, projectMeta } from '$lib/stores';
  import { cn } from '$lib/utils';
  import ProjectItems from './ProjectItems.svelte';
  import { projectRow } from './side';
  import { side } from './sideState.svelte';

  let {
    project,
    mark,
    selected,
    stop,
    chats,
    waiting,
    onpick,
    ongrab,
    lift = 0,
  }: {
    project: ProjectItem;
    mark: ChatMark | null;
    /** Its chats are the list's (or float over the window). */
    selected: boolean;
    /** The rail's one tab stop among its projects. */
    stop: boolean;
    /** How many chats it has, and how many of them need the user. */
    chats: number;
    waiting: number;
    onpick: (anchor: HTMLElement) => void;
    /** A pinned tile is taken to move it among the pinned ones. */
    ongrab?: (event: PointerEvent) => void;
    /** How far it is dragged from its place, px. */
    lift?: number;
  } = $props();
  const t = i18n.t;

  let ref = $state<HTMLButtonElement | null>(null);
  let look = $derived(projectMeta.look(project));
  let name = $derived(plainTitle(project.name));
  let pinned = $derived(projectMeta.isPinned(project.id));
  let tip = $derived(
    [
      name,
      project.missing ? t('shell.side.missing') : null,
      waiting === 1
        ? t('shell.side.waitingOne')
        : waiting > 1
          ? t('shell.side.waiting', { count: waiting })
          : null,
      [
        chats === 1 ? t('shell.side.chatsOne') : t('shell.side.chatsCount', { count: chats }),
        pinned ? t('shell.side.pinnedOne') : null,
      ]
        .filter(Boolean)
        .join(' · '),
    ]
      .filter(Boolean)
      .join('\n'),
  );

  /** F2: the head of its list renames it in place. */
  function onkeydown(event: KeyboardEvent): void {
    if (event.key !== 'F2' || event.ctrlKey || event.altKey || event.shiftKey || event.metaKey) return;
    event.preventDefault();
    side.renameProject(project.id, !layout.sideBar);
  }
</script>

<ContextMenu.Root>
  <ContextMenu.Trigger>
    {#snippet child({ props })}
      <div
        {...props}
        class={cn(
          'group/rail relative grid h-[34px] w-[52px] shrink-0 place-items-center',
          lift !== 0 && 'z-sticky',
        )}
        style:transform={lift === 0 ? undefined : `translateY(${lift}px)`}
        onpointerdowncapture={ongrab}
        data-rail-project={project.id}
        data-rail-dragged={lift !== 0 || undefined}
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
              tabindex={stop ? 0 : -1}
              class="grid size-8 place-items-center rounded-md"
              onclick={() => ref && onpick(ref)}
              {onkeydown}
              data-side-row={projectRow(project.id)}
              data-rail-item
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
