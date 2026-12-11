<script lang="ts">
  // DEV ONLY: a panel's body of sections, 392 px wide, as a column of the sheet: a group of rows as
  // Git's refs have it (a branch chosen, one under the pointer, one at the keys' ring, one pressed),
  // a long group capped and scrolled to its middle (it fades at both ends, short of the line under
  // it), a group of files with a ghost with words at its head's end, and a folded group, its head
  // alone; a line between each two. scripts/ui/design.mjs forces the pointer's states (`data-force`).
  import type { Attachment } from 'svelte/attachments';
  import {
    Bar,
    Button,
    CardList,
    FileRow,
    type IconComponent,
    ItemRow,
    PanelBody,
    scrollFade,
  } from '@monolith/design-system';
  import { Branch, Plus, Tag } from '@monolith/design-system/icons';
  import { cn } from '@monolith/design-system/utils';

  const nothing = () => undefined;
  const stage = { label: 'Stage', icon: Plus, onclick: nothing };
  const BRANCHES = [
    { name: 'main', state: '' },
    { name: 'task/git-hunks', state: 'hover' },
    { name: 'task/portability', state: 'chosen' },
    { name: 'task/usage-ring', state: 'keys' },
    { name: 'task/resize', state: 'pressed' },
  ] as const;
  const TAGS = Array.from({ length: 24 }, (_, i) => `v0.${Math.floor(i / 10)}.${i % 10}`);
  let instructions = $state(false);

  /** Scrolled to its middle once its rows are laid out. */
  const middle: Attachment<HTMLElement> = (el) => {
    const frame = requestAnimationFrame(() => {
      el.scrollTop = (el.scrollHeight - el.clientHeight) / 2;
      el.dispatchEvent(new Event('scroll'));
    });
    return () => cancelAnimationFrame(frame);
  };
</script>

{#snippet head(Icon: IconComponent, label: string, count: string)}
  <div class="flex h-[30px] items-center gap-2 px-2 text-row leading-5 font-semibold">
    <Icon size={14} class="shrink-0" />
    <span>{label}</span>
    <span class="text-label font-normal text-muted tabular-nums">{count}</span>
  </div>
{/snippet}

<aside
  class="relative flex h-[760px] w-[392px] flex-col overflow-hidden rounded-lg border border-line surface-ground"
  data-gallery-sections
>
  <Bar inset="panel" title="Sections" />
  <PanelBody sections>
    <div class="group-section" data-group-section data-gallery-section="rows">
      {@render head(Branch, 'Local', '5')}
      <div class="mt-0.5 grid gap-0.5" role="listbox" aria-label="Local">
        {#each BRANCHES as branch (branch.name)}
          <div
            role="option"
            tabindex="-1"
            aria-selected={branch.state === 'chosen'}
            class={cn(
              'flex min-h-[30px] items-center rounded-sm px-2 text-row select-none row-press',
              branch.state === 'chosen' ? 'row-chosen text-fg' : 'row-hover text-fg',
              branch.state === 'keys' && 'focus-cursor',
              branch.name === 'main' && 'font-semibold text-fg',
            )}
            data-force={branch.state === 'hover'
              ? 'hover'
              : branch.state === 'pressed'
                ? 'hover active'
                : undefined}
            data-row-state={branch.state || 'rest'}
          >
            {branch.name}
          </div>
        {/each}
      </div>
    </div>
    <div class="group-section" data-group-section data-gallery-section="capped">
      {@render head(Tag, 'Tags', '24')}
      <div class="mt-0.5 grid max-h-[271px] gap-0.5 overflow-y-auto" {@attach scrollFade} {@attach middle}>
        {#each TAGS as tag (tag)}
          <div class="flex min-h-[30px] items-center rounded-sm px-2 text-row text-fg row-hover">{tag}</div>
        {/each}
      </div>
    </div>
    <CardList label="Not staged" data-gallery-section="files">
      {#snippet beside()}<span class="tabular-nums">2</span>{/snippet}
      {#snippet action()}
        <Button variant="ghost" size="strip" corner="sm" class="px-[7px] glass:px-2">Stage all</Button>
      {/snippet}
      <FileRow
        status="M"
        name="session.rs"
        path="crates/runtime/src"
        added={42}
        removed={7}
        action={stage}
        onclick={nothing}
      />
      <FileRow
        status="A"
        name="windows.rs"
        path="apps/desktop/src-tauri/src/platform"
        added={6}
        removed={2}
        action={stage}
        onclick={nothing}
      />
    </CardList>
    <CardList label="Instructions" fold bind:open={instructions} data-gallery-section="folded">
      <ItemRow size="compact" title="CLAUDE.md" onclick={nothing} />
    </CardList>
  </PanelBody>
</aside>
