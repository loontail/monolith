<script module lang="ts">
  // A Settings row read from somewhere (the app's RowState): ready with its control, read for a
  // while (a spinner, once it takes longer than a blink), not read with the reason and Try again,
  // trying again, not read for no known reason, and a change that was not stored.
  import { defineMeta } from '@storybook/svelte-vite';
  import { fn } from 'storybook/test';
  import RowState from '$lib/components/settings/RowState.svelte';
  import Button from '../../../src/Button.svelte';
  import Card from './Card.svelte';

  const { Story } = defineMeta({
    title: 'App/Settings & accounts/RowState',
    component: RowState,
    parameters: { mocks: 'ref', start: false },
    args: { label: 'Shell', row: 'shell', busy: false, detail: 'For new terminals', onretry: fn() },
    render: template,
  });

  const again = () => {};
</script>

{#snippet template(args: {
  label: string;
  row?: string;
  busy?: boolean;
  failed?: string | null;
  detail?: string;
  onretry?: () => void;
})}
  <Card>
    <RowState {...args}><Button variant="select" size="sm">PowerShell</Button></RowState>
  </Card>
{/snippet}

<Story name="Playground" />

<Story name="States" asChild>
  <Card label="States">
    <RowState label="Ready" row="ready" detail="Its control at its end">
      <Button variant="select" size="sm">PowerShell</Button>
    </RowState>
    <RowState label="Read for a while" row="busy" busy />
    <RowState
      label="Shell"
      row="failed"
      failed="The registry key cannot be read (access denied)"
      onretry={again}
    />
    <RowState label="Shell" row="again" failed="The registry key cannot be read" busy onretry={again} />
    <RowState label="Shell" row="unknown" failed="" onretry={again} />
    <RowState label="Not stored" row="error" detail="Not saved: the file is read-only" detailTone="error">
      <Button variant="select" size="sm">PowerShell</Button>
    </RowState>
    <RowState
      label="A label long enough to wrap where the card is narrow"
      row="long"
      failed="A reason as long, as an operating system gives it: the process cannot access the file because it is being used by another process"
      onretry={again}
    />
  </Card>
</Story>
