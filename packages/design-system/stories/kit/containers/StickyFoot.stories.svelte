<script module lang="ts">
  // StickyFoot: what stays at the bottom of a panel while the rest scrolls under it (the commit
  // block), on the panel's ground, 16 px over its foot. Short content (it stands at the foot all the
  // same), long content scrolled to the top and to the end, a narrow panel.
  import { defineMeta } from '@storybook/svelte-vite';
  import Bar from '../../../src/Bar.svelte';
  import Button from '../../../src/Button.svelte';
  import CardList from '../../../src/CardList.svelte';
  import Checkbox from '../../../src/Checkbox.svelte';
  import FileRow from '../../../src/FileRow.svelte';
  import Island from '../../../src/Island.svelte';
  import PanelBody from '../../../src/PanelBody.svelte';
  import StickyFoot from '../../../src/StickyFoot.svelte';
  import Textarea from '../../../src/Textarea.svelte';

  const nothing = () => undefined;

  const { Story } = defineMeta({
    title: 'Kit/Containers & feedback/StickyFoot',
    component: StickyFoot,
    render: template,
    args: { rows: 12, width: 392, flow: false },
    argTypes: {
      rows: { control: { type: 'range', min: 0, max: 30 }, description: 'Rows over the foot (story only).' },
      width: { control: { type: 'range', min: 220, max: 600 }, description: 'The panel (story only).' },
      flow: { control: 'boolean' },
    },
    parameters: { frame: 'frame' },
  });
</script>

{#snippet template({
  rows,
  width,
  flow,
  height,
}: {
  rows: number;
  width: number;
  flow?: boolean;
  height?: number;
})}
  <Island style="width: {width}px; height: {height ?? 480}px">
    <div class="relative flex min-h-0 flex-1 flex-col" data-pane>
      <Bar inset="panel" title="Changes" />
      <PanelBody sections data-sample-scroller>
        {#if rows > 0}
          <CardList label="Changes">
            {#each Array.from({ length: rows }, (_, i) => i + 1) as n (n)}
              <FileRow
                status="M"
                name="file_{n}.rs"
                path="crates/runtime/src"
                added={n}
                removed={1}
                onclick={nothing}
              />
            {/each}
          </CardList>
        {/if}
        <StickyFoot class="mx-2.5" {flow}>
          <CardList label="Commit" section={false}>
            <div class="px-3.5 py-2.5">
              <Textarea value="Update the README" bare minHeight={70} aria-label="Message" />
            </div>
            <div class="flex items-center justify-end py-1 pr-3 pl-1">
              <Checkbox size="sm">Amend</Checkbox>
            </div>
          </CardList>
          <Button variant="primary" full>Commit</Button>
        </StickyFoot>
      </PanelBody>
    </div>
  </Island>
{/snippet}

<Story name="Playground" />

<Story name="Short content" args={{ rows: 1 }} />

<!-- Scrolled to the end: the rows end over the foot, none hidden under it. -->
<Story
  name="Scrolled to the end"
  args={{ rows: 20 }}
  play={async ({ canvasElement }) => {
    const scroller = canvasElement.querySelector<HTMLElement>('[data-sample-scroller]');
    scroller?.scrollTo({ top: scroller.scrollHeight });
  }}
/>

<Story name="Narrow" args={{ width: 240 }} />

<!-- A pane too short to keep it: it stands in the flow and scrolls with the rest, on no ground of its own. -->
<Story name="In the flow of a short pane" args={{ rows: 6, flow: true, height: 300 }} />

<Story
  name="In the flow, scrolled to the end"
  args={{ rows: 6, flow: true, height: 300 }}
  play={async ({ canvasElement }) => {
    const scroller = canvasElement.querySelector<HTMLElement>('[data-sample-scroller]');
    scroller?.scrollTo({ top: scroller.scrollHeight });
  }}
/>
