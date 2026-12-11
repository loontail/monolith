<script module lang="ts">
  // A program of Settings > About (the app's ProgramRow): its version, or what is the matter with it
  // and where its vendor says what to do: found, missing, too old, silent about its version,
  // unusable, and read for a while.
  import { defineMeta } from '@storybook/svelte-vite';
  import type { ProgramRow as Program } from '$lib/ipc/client';
  import ProgramRow from '$lib/components/settings/ProgramRow.svelte';
  import Card from './Card.svelte';

  const { Story } = defineMeta({
    title: 'App/Settings & accounts/ProgramRow',
    component: ProgramRow,
    parameters: { mocks: 'ref', start: false },
  });

  const git = (change: Partial<Program>): Program => ({
    id: 'git',
    state: 'ok',
    version: '2.47.1',
    required: '2.40.0',
    path: 'C:\\Program Files\\Git\\cmd\\git.exe',
    problem: null,
    page: 'https://git-scm.com/downloads',
    pane: true,
    ...change,
  });
</script>

<Story name="States" asChild>
  <Card label="Programs">
    <ProgramRow label="Git" row="ok" program={git({})} reading={false} />
    <ProgramRow
      label="Git"
      row="missing"
      program={git({ state: 'missing', version: null, path: null })}
      reading={false}
    />
    <ProgramRow label="Git" row="old" program={git({ state: 'old', version: '2.30.0' })} reading={false} />
    <ProgramRow
      label="GitHub CLI"
      row="silent"
      program={git({ id: 'gh', state: 'silent', version: null })}
      reading={false}
    />
    <ProgramRow
      label="Git"
      row="unusable"
      program={git({ state: 'failed', problem: 'It exits at once with code 3221225781' })}
      reading={false}
    />
    <ProgramRow label="Git" row="reading" program={undefined} reading />
  </Card>
</Story>
