<script module lang="ts">
  // Add to an account (the app's AddDialog), from Settings > Tools: an MCP server (found in a
  // registry, pasted, or by hand, then its review: the app's ServerForm, Registries and McpReview),
  // a skill (SkillForm), a plugin from a marketplace and its review (PluginPick, Review), a hook
  // (HookForm), each where its place is chosen (ScopeSelect). Over the dev mocks: every step the
  // mocks reach.
  import { defineMeta } from '@storybook/svelte-vite';
  import AddDialog from '$lib/components/settings/tools/add/AddDialog.svelte';
  import { tools } from '$lib/stores';
  import type { AddFlow, Segment } from '$lib/tools/add.svelte';
  import { CLICK, until } from './press';
  import { opened, rowOf } from './tools';

  const { Story } = defineMeta({
    title: 'App/Settings & accounts/AddDialog',
    component: AddDialog,
    parameters: {
      frame: 'bare',
      covers: [
        '$lib/components/settings/tools/add/ServerForm.svelte',
        '$lib/components/settings/tools/add/Registries.svelte',
        '$lib/components/settings/tools/add/McpReview.svelte',
        '$lib/components/settings/tools/add/SkillForm.svelte',
        '$lib/components/settings/tools/add/PluginPick.svelte',
        '$lib/components/settings/tools/add/Review.svelte',
        '$lib/components/settings/tools/add/HookForm.svelte',
        '$lib/components/settings/tools/add/ScopeSelect.svelte',
      ],
    },
  });

  /** The dialog at a segment, then what `then` does in it. */
  const at = (segment: Segment, flags = '', then?: (flow: AddFlow) => unknown) => ({
    mocks: `ref${flags}`,
    setup: async () => {
      await opened();
      tools.startAdd();
      const flow = tools.add;
      if (flow) {
        flow.pick(segment);
        await then?.(flow);
      }
      return {};
    },
  });
  const ADDRESS = 'https://mcp.example.com/mcp';
</script>

<Story name="Server: a registry's list" asChild parameters={at('server')}><AddDialog /></Story>
<Story name="Server: pasted" asChild parameters={at('server', '', (flow) => void flow.server.paste(ADDRESS))}>
  <AddDialog />
</Story>
<Story name="Server: by hand" asChild parameters={at('server', '', (flow) => flow.server.byHand())}>
  <AddDialog />
</Story>
<Story
  name="Server: review"
  asChild
  parameters={at('server', '', async (flow) => {
    flow.server.paste(ADDRESS);
    await flow.server.review(CLICK);
  })}
>
  <AddDialog />
</Story>
<Story
  name="Server: edit"
  asChild
  parameters={{
    mocks: 'ref',
    setup: async () => {
      await opened();
      await tools.edit(rowOf('server:browser'), CLICK);
      return {};
    },
  }}
>
  <AddDialog />
</Story>
<Story name="Skill" asChild parameters={at('skill')}><AddDialog /></Story>
<Story
  name="Plugin: the marketplaces"
  asChild
  parameters={at('plugin', '', (flow) => until(() => flow.plugin.phase !== 'loading'))}
>
  <AddDialog />
</Story>
<Story
  name="Plugin: review"
  asChild
  parameters={at('plugin', '', async (flow) => {
    await until(() => flow.plugin.phase !== 'loading');
    await flow.plugin.plan({ kind: 'marketplaceAdd', source: 'acme/tools' });
  })}
>
  <AddDialog />
</Story>
<Story name="Plugin: read for a while" asChild parameters={at('plugin', ',stools-plugins-slow')}>
  <AddDialog />
</Story>
<Story
  name="Plugin: not read"
  asChild
  parameters={at('plugin', ',stools-plugins-fail', (flow) => until(() => flow.plugin.phase !== 'loading'))}
>
  <AddDialog />
</Story>
<Story
  name="Plugin: no marketplace"
  asChild
  parameters={at('plugin', ',stools-no-markets', (flow) => until(() => flow.plugin.phase !== 'loading'))}
>
  <AddDialog />
</Story>
<Story name="Hook" asChild parameters={at('hook')}><AddDialog /></Story>
<Story
  name="Hook: edit"
  asChild
  parameters={{
    mocks: 'ref',
    setup: async () => {
      await opened();
      await tools.edit(rowOf('hook:format'), CLICK);
      return {};
    },
  }}
>
  <AddDialog />
</Story>
