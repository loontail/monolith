<script module lang="ts">
  // ConfirmDialog: one question with two answers: what it asks in the title, why under it, what goes
  // in a card. The focus starts on Cancel where the action loses something or has to settle, else
  // on the action, which Enter presses. The answer that loses something is red on a soft red ground.
  // An action at work; one that waits, with its reason; one that settles; a name that does not fit.
  import { defineMeta } from '@storybook/svelte-vite';
  import ConfirmDialog from '../../../src/ConfirmDialog.svelte';
  import type { ConfirmDialogProps } from '../../../src/types';
  import Shown from './parts/Shown.svelte';

  const LONG = 'C:/work/atlas/crates/runtime/src/session/lifecycle/resize_callers_of_the_terminal.rs';

  type Args = Omit<ConfirmDialogProps, 'open' | 'onconfirm' | 'oncancel' | 'children'>;

  const { Story } = defineMeta({
    title: 'Kit/Overlays/ConfirmDialog',
    component: ConfirmDialog,
    render: template,
    args: { title: 'Remove issue-tracker?', text: 'From atlas', confirm: { label: 'Remove', danger: true } },
    argTypes: { cancelLabel: { control: 'text' }, settleMs: { control: 'number' } },
  });
</script>

{#snippet template(args: Args)}
  <Shown>
    {#snippet children({ open, close })}
      <ConfirmDialog {...args} {open} onconfirm={() => close('button')} oncancel={() => close('esc')} />
    {/snippet}
  </Shown>
{/snippet}

<!-- It loses something: red on its soft ground, the focus on Cancel. -->
<Story name="Danger" />

<!-- It loses nothing: the action has the focus and Enter presses it. -->
<Story
  name="Plain"
  args={{
    title: 'Continue in Personal?',
    text: 'The whole conversation is sent again',
    confirm: { label: 'Continue' },
  }}
/>

<Story
  name="Own cancel words"
  args={{
    cancelLabel: 'Keep editing',
    title: 'Discard the draft?',
    confirm: { label: 'Discard', danger: true },
  }}
/>

<!-- The action at work: nothing closes it, Cancel is off. -->
<Story name="Busy" args={{ confirm: { label: 'Remove', danger: true, busy: true } }} />

<!-- The action waits, its reason in its tooltip. -->
<Story
  name="Waits"
  args={{ title: 'Push to origin?', text: undefined, confirm: { label: 'Push', why: 'Fetching first' } }}
/>

<!-- It takes a click once it was on screen for a moment: the focus starts on Cancel. -->
<Story
  name="Settles"
  args={{
    title: 'Run its programs?',
    text: 'setup.exe from example.org',
    confirm: { label: 'Allow' },
    settleMs: 2000,
  }}
/>

<!-- A card of what goes, under the line. -->
<Story name="With a card" asChild>
  <Shown>
    {#snippet children({ open, close })}
      <ConfirmDialog
        {open}
        title="Delete 3 branches?"
        text="They are merged into main"
        confirm={{ label: 'Delete', danger: true }}
        onconfirm={() => close('button')}
        oncancel={() => close('esc')}
      >
        <ul class="grid list-disc gap-1 rounded-md border border-line px-card py-2.5 pl-8 mono">
          <li>task/usage-ring</li>
          <li>task/resize-callers</li>
          <li>fix/limit-copy</li>
        </ul>
      </ConfirmDialog>
    {/snippet}
  </Shown>
</Story>

<Story
  name="Long words"
  args={{ title: `Continue in ${LONG}?`, text: LONG, confirm: { label: `Continue in ${LONG}` } }}
/>
