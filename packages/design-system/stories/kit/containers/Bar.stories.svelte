<script module lang="ts">
  // Bar: a pane's head, 44 px, its line at its foot from edge to edge. Each inset as the app has it
  // (a chat's, a file's, a panel's, a transcript's, a browser's, Git's tools); `ends` with a ghost
  // icon button in the island's corner; a title and its folder that gives way first; `line` outside
  // a pane; `over` its pane's scroller, opaque at rest and frost once something scrolled under it.
  import { defineMeta } from '@storybook/svelte-vite';
  import Bar from '../../../src/Bar.svelte';
  import Button from '../../../src/Button.svelte';
  import IconButton from '../../../src/IconButton.svelte';
  import {
    ArrowDown,
    ArrowLeft,
    ArrowRight,
    ArrowUp,
    Ellipsis,
    ListFilter,
    RefreshCw,
    Search,
  } from '../../../src/icons';
  import Island from '../../../src/Island.svelte';
  import PanelBody from '../../../src/PanelBody.svelte';
  import { scrollEdge } from '../../../src/scrollEdge';
  import type { BarProps } from '../../../src/types';

  const INSETS = ['chat', 'file', 'panel', 'transcript', 'browser', 'tools'] as const;
  const LONG_DIR = 'C:/work/atlas/crates/runtime/src/session/lifecycle/terminal';

  type Args = Omit<BarProps, 'children'>;

  const { Story } = defineMeta({
    title: 'Kit/Containers & feedback/Bar',
    component: Bar,
    render: template,
    args: { inset: 'panel', title: 'Changes', subtitle: undefined, ends: true, line: false, over: false },
    argTypes: {
      inset: { control: 'select', options: INSETS },
      title: { control: 'text' },
      subtitle: { control: 'text' },
      gap: { control: { type: 'number', min: 0, max: 24 } },
    },
    parameters: { frame: 'frame' },
  });
</script>

{#snippet template(args: Args)}
  <Island class="h-[200px] w-[480px]">
    <div class="relative flex min-h-0 flex-1 flex-col" data-pane>
      <Bar {...args}>
        <span class="min-w-0 flex-1"></span>
        <IconButton label="More" icon={Ellipsis} size="lg" corner="nested" />
      </Bar>
      <PanelBody><p class="text-muted">What the pane shows.</p></PanelBody>
    </div>
  </Island>
{/snippet}

<Story name="Playground" />

<!-- Each inset in its own island, as the app's heads stand. -->
<Story name="Insets" asChild>
  <div class="grid w-[760px] gap-2">
    <Island>
      <div data-pane>
        <Bar inset="chat" ends title="Fix flaky migration" subtitle="atlas">
          <span class="min-w-0 flex-1"></span>
          <IconButton label="More" icon={Ellipsis} size="lg" corner="nested" />
        </Bar>
      </div>
    </Island>
    <Island>
      <div data-pane>
        <Bar inset="file" ends title="lifecycle.rs" subtitle="crates/runtime/src/session">
          <span class="min-w-0 flex-1"></span>
          <Button size="sm" variant="ghost">Open in editor</Button>
        </Bar>
      </div>
    </Island>
    <Island class="w-[392px]">
      <div data-pane>
        <Bar inset="panel" ends title="Agents">
          <span class="min-w-0 flex-1"></span>
          <Button variant="ghost" size="head" corner="sm" data-bar-end>Stop all</Button>
        </Bar>
      </div>
    </Island>
    <Island>
      <div data-pane>
        <Bar inset="transcript" title="Map the session runtime">
          <span class="min-w-0 flex-1"></span>
          <IconButton label="More" icon={Ellipsis} size="lg" corner="nested" />
        </Bar>
      </div>
    </Island>
    <Island>
      <div data-pane>
        <Bar inset="browser">
          <IconButton label="Back" icon={ArrowLeft} size="lg" corner="nested" />
          <IconButton label="Forward" icon={ArrowRight} size="lg" corner="nested" disabled />
          <IconButton label="Reload" icon={RefreshCw} size="lg" corner="nested" />
          <span class="mx-1.5 min-w-0 flex-1 truncate text-muted">http://127.0.0.1:5173/settings</span>
          <IconButton label="More" icon={Ellipsis} size="lg" corner="nested" />
        </Bar>
      </div>
    </Island>
    <Island>
      <div data-pane>
        <Bar inset="tools">
          <IconButton label="Pull" icon={ArrowDown} size="lg" corner="nested" />
          <IconButton label="Push" icon={ArrowUp} size="lg" corner="nested" />
          <span class="min-w-0 flex-1"></span>
          <IconButton label="Filters" icon={ListFilter} size="lg" corner="nested" />
          <IconButton label="Find" icon={Search} size="lg" corner="nested" />
        </Bar>
      </div>
    </Island>
  </div>
</Story>

<!-- What ends it: a word 16 px from the end; a ghost icon button, or a ghost with words marked
     `data-bar-end`, in the corner. Outlined to show the room. -->
<Story name="Ends" asChild>
  <div class="grid w-[480px] gap-2">
    {#each ['word', 'icon', 'button'] as kind (kind)}
      <Island>
        <div data-pane>
          <Bar inset="panel" ends title="Ends with a {kind}">
            <span class="min-w-0 flex-1"></span>
            {#if kind === 'word'}
              <span class="text-muted">3 files</span>
            {:else if kind === 'icon'}
              <IconButton label="More" icon={Ellipsis} size="lg" corner="nested" />
            {:else}
              <Button variant="ghost" size="head" corner="sm" data-bar-end>Stop all</Button>
            {/if}
          </Bar>
        </div>
      </Island>
    {/each}
  </div>
</Story>

<!-- The folder gives way before the name; the name is cut only when it alone does not fit. -->
<Story name="Long title, narrow" asChild>
  <div class="grid gap-2">
    {#each [560, 320, 200] as width (width)}
      <Island class="shrink-0" style="width: {width}px">
        <div data-pane>
          <Bar inset="file" ends title="resize_callers_of_the_terminal_session.rs" subtitle={LONG_DIR}>
            <IconButton label="More" icon={Ellipsis} size="lg" corner="nested" />
          </Bar>
        </div>
      </Island>
    {/each}
  </div>
</Story>

<!-- Outside a pane the line is the `line` prop's. -->
<Story name="Line outside a pane" asChild>
  <div class="grid w-[480px] gap-2">
    <Island>
      <Bar inset="file" title="Without line" />
      <p class="p-4 text-muted">No pane round it.</p>
    </Island>
    <Island>
      <Bar inset="file" line title="With line" />
      <p class="p-4 text-muted">No pane round it.</p>
    </Island>
  </div>
</Story>

<!-- Over its pane's scroller: at rest opaque; scrolled (the second), frost over what passed under. -->
<Story
  name="Over the scroller"
  asChild
  play={async ({ canvasElement }) => {
    const scroller = canvasElement.querySelector<HTMLElement>(
      '[data-scrolled-sample] [data-sample-scroller]',
    );
    scroller?.scrollTo({ top: 72 });
  }}
>
  <div class="flex gap-2">
    {#each ['rest', 'scrolled'] as name (name)}
      <Island class="h-[320px] w-[392px]">
        <div
          class="relative flex min-h-0 flex-1 flex-col"
          data-pane
          data-scrolled-sample={name === 'scrolled' ? '' : undefined}
        >
          <Bar inset="panel" ends over title="Context ({name})">
            <span class="min-w-0 flex-1"></span>
            <IconButton label="More" icon={Ellipsis} size="lg" corner="nested" />
          </Bar>
          <PanelBody data-sample-scroller {@attach scrollEdge}>
            {#each Array.from({ length: 16 }, (_, i) => i + 1) as n (n)}
              <p>Row {n}: what scrolls under the head</p>
            {/each}
          </PanelBody>
        </div>
      </Island>
    {/each}
  </div>
</Story>
