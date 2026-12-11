<script module lang="ts">
  // Dialog: a card over the dimmed app: its title, a line under it, a close mark in the corner; the
  // content; at the foot Cancel, then the action. The parent decides when it closes: Esc, a click
  // outside and the close mark ask (`onclose`, its reason told here under the button that opens it
  // again). Its sizes; an alert, which a click outside leaves; busy, which nothing closes; an action
  // that settles before it takes a click; a band (`sign`); the command bar's place at the top; a
  // control aside in the foot; content that scrolls; words that do not fit; a steady top.
  import { defineMeta } from '@storybook/svelte-vite';
  import Button from '../../../src/Button.svelte';
  import CardList from '../../../src/CardList.svelte';
  import Checkbox from '../../../src/Checkbox.svelte';
  import Dialog from '../../../src/Dialog.svelte';
  import Field from '../../../src/Field.svelte';
  import { File, ShieldOff } from '../../../src/icons';
  import Input from '../../../src/Input.svelte';
  import * as PickList from '../../../src/pick-list-parts';
  import SettingRow from '../../../src/SettingRow.svelte';
  import type { DialogProps } from '../../../src/types';
  import Live from './parts/Live.svelte';
  import Shown from './parts/Shown.svelte';

  const LONG = 'C:/work/atlas/crates/runtime/src/session/lifecycle/resize_callers_of_the_terminal.rs';
  const FILES = ['session.rs', 'resize.rs', 'lib.rs', 'report.html', 'README.md', 'Cargo.toml'];
  const nothing = () => undefined;

  type Args = Omit<DialogProps, 'open' | 'onclose' | 'children' | 'actions' | 'aside' | 'sign'>;

  const { Story } = defineMeta({
    title: 'Kit/Overlays/Dialog',
    component: Dialog,
    render: template,
    args: {
      title: 'Rename branch',
      description: 'task/usage-ring in atlas',
      size: 'md',
      kind: 'dialog',
      placement: 'centre',
      initialFocus: 'first',
    },
    argTypes: {
      size: { control: 'select', options: ['sm', 'md', 'lg', 'xl', 'icon', 'wide', 'terminal'] },
      kind: { control: 'inline-radio', options: ['dialog', 'alert'] },
      placement: { control: 'inline-radio', options: ['centre', 'top'] },
      initialFocus: { control: 'inline-radio', options: ['first', 'safe', 'primary'] },
      description: { control: 'text' },
      settleMs: { control: 'number' },
      settleOn: { control: 'text' },
      focusBack: { control: false },
    },
  });
</script>

<!-- A form: a field, Cancel and the action. -->
{#snippet template(args: Args)}
  <Shown>
    {#snippet children({ open, close })}
      <Dialog {...args} {open} onclose={close}>
        <Field label="New name">
          {#snippet children({ id })}<Input {id} value="task/usage-ring" />{/snippet}
        </Field>
        {#snippet actions(gate)}
          <Button variant="ghost" onclick={() => close()}>Cancel</Button>
          <Button variant="primary" hint="Enter" disabled={!gate.armed} onclick={() => close()}>
            Rename
          </Button>
        {/snippet}
      </Dialog>
    {/snippet}
  </Shown>
{/snippet}

<Story name="Playground" />

<!-- A question: 420 px. -->
<Story
  name="Question"
  args={{ size: 'sm', title: 'Discard the changes?', description: 'In 3 files of atlas' }}
/>

<!-- A list to pick from: 560 px. -->
<Story name="List" args={{ size: 'lg', title: 'Add a remote' }} />

<!-- What is read more than answered: 640 px. -->
<Story name="To read" args={{ size: 'xl', title: 'Output of cargo test' }} />

<Story name="Two panes" args={{ size: 'wide', title: 'Compare branches' }} />

<Story name="Terminal" args={{ size: 'terminal', title: 'Sign in to the host' }} />

<!-- An alert: a click outside does nothing; Esc, Cancel and the close mark close it. -->
<Story
  name="Alert"
  args={{
    kind: 'alert',
    size: 'sm',
    title: 'Delete task/usage-ring?',
    description: 'It is only on this computer',
  }}
/>

<!-- Nothing closes it while it works: the close mark is off, Esc and a click outside ask nothing. -->
<Story name="Busy" asChild>
  <Shown>
    {#snippet children({ open, close })}
      <Dialog {open} title="Cloning atlas" description="Into C:/work/atlas" size="sm" busy onclose={close}>
        {#snippet actions()}
          <Button variant="ghost" disabled>Cancel</Button>
          <Button variant="primary" busy>Clone</Button>
        {/snippet}
      </Dialog>
    {/snippet}
  </Shown>
</Story>

<!-- The action takes a click only once it was on screen for a moment (`settleMs`), and only the user's. -->
<Story name="Settles" asChild>
  <Shown>
    {#snippet children({ open, close })}
      <Dialog
        {open}
        title="Run its programs?"
        description="setup.exe from example.org"
        size="sm"
        kind="alert"
        initialFocus="safe"
        settleMs={2000}
        onclose={close}
      >
        {#snippet actions(gate)}
          <Button variant="ghost" data-safe onclick={() => close()}>Cancel</Button>
          <Button
            variant="primary"
            disabled={!gate.armed}
            onclick={(e: MouseEvent) => gate.takes(e) && close()}
          >
            Allow
          </Button>
        {/snippet}
      </Dialog>
    {/snippet}
  </Shown>
</Story>

<!-- A band: a short question that its title and line say whole, in one row; no close mark. -->
<Story name="Band" asChild>
  <Shown>
    {#snippet children({ open, close })}
      <Dialog
        {open}
        title="Turn on Bypass for this chat?"
        description="It will not ask before it acts"
        initialFocus="safe"
        onclose={close}
      >
        {#snippet sign()}<ShieldOff size={24} class="shrink-0 text-attention" />{/snippet}
        {#snippet actions()}
          <Button variant="ghost" data-safe onclick={() => close()}>Cancel</Button>
          <Button variant="primary" onclick={() => close()}>Turn on</Button>
        {/snippet}
      </Dialog>
    {/snippet}
  </Shown>
</Story>

<!-- The command bar: at the top, no title of its own, a list. -->
<Story name="At the top" asChild>
  <Shown>
    {#snippet children({ open, close })}
      <Live value={{ query: '' }}>
        {#snippet children(s)}
          <Dialog {open} title="Search" placement="top" size="xl" onclose={close}>
            <PickList.Root bind:value={s.query} label="Search" class="flex-1">
              <PickList.Field placeholder="Search chats, files, commands and settings" size="bar" />
              <PickList.List max={null} inset>
                <PickList.Group label="Files">
                  {#each FILES.filter((n) => n.includes(s.query)) as name (name)}
                    <PickList.Item
                      value={name}
                      label={name}
                      path="crates/runtime/src"
                      icon={File}
                      onselect={nothing}
                    />
                  {/each}
                </PickList.Group>
                <PickList.Empty />
              </PickList.List>
            </PickList.Root>
          </Dialog>
        {/snippet}
      </Live>
    {/snippet}
  </Shown>
</Story>

<!-- A control of its own at the foot's left; three buttons at its right. -->
<Story name="Aside and three buttons" asChild>
  <Shown>
    {#snippet children({ open, close })}
      <Dialog {open} title="Save the layout" onclose={close}>
        <Field label="Name">{#snippet children({ id })}<Input {id} value="Review" />{/snippet}</Field>
        {#snippet aside()}<Checkbox size="sm" checked>Open it at start</Checkbox>{/snippet}
        {#snippet actions()}
          <Button variant="ghost" onclick={() => close()}>Cancel</Button>
          <Button>Save as…</Button>
          <Button variant="primary">Save</Button>
        {/snippet}
      </Dialog>
    {/snippet}
  </Shown>
</Story>

<!-- A form that does not fit: its body scrolls, the head and the foot stay. -->
<Story name="Content that scrolls" asChild>
  <Shown>
    {#snippet children({ open, close })}
      <Dialog {open} title="A form that does not fit" size="sm" onclose={close}>
        <CardList density="settings">
          {#each Array.from({ length: 24 }, (_, i) => i) as i (i)}
            <SettingRow label="Value {i}"><Input class="w-[160px]" aria-label="Value {i}" /></SettingRow>
          {/each}
        </CardList>
        {#snippet actions()}
          <Button variant="ghost" onclick={() => close()}>Cancel</Button>
          <Button variant="primary">Save</Button>
        {/snippet}
      </Dialog>
    {/snippet}
  </Shown>
</Story>

<!-- Words without a place to break stay inside; buttons that do not fit go to the next line. -->
<Story name="Long words" asChild>
  <Shown>
    {#snippet children({ open, close })}
      <Dialog {open} title="Delete {LONG}?" kind="alert" size="sm" onclose={close}>
        <p class="text-muted">It is only on this computer: {LONG}</p>
        {#snippet actions()}
          <Button variant="ghost" onclick={() => close()}>Cancel and keep the old one</Button>
          <Button onclick={() => close()}>Open in the system browser instead</Button>
          <Button variant="softDanger" onclick={() => close()}>Delete it on this computer</Button>
        {/snippet}
      </Dialog>
    {/snippet}
  </Shown>
</Story>

<!-- Its top stays while its content grows: add rows, and it rises only as far as it must. -->
<Story name="Steady" asChild>
  <Shown>
    {#snippet children({ open, close })}
      <Live value={{ rows: 2 }}>
        {#snippet children(s)}
          <Dialog {open} title="Add remotes" steady size="lg" onclose={close}>
            {#each Array.from({ length: s.rows }, (_, i) => i) as i (i)}
              <Field label="Remote {i + 1}">
                {#snippet children({ id })}<Input
                    {id}
                    value="https://example.org/atlas-{i + 1}.git"
                  />{/snippet}
              </Field>
            {/each}
            {#snippet actions()}
              <Button variant="ghost" onclick={() => (s.rows += 3)}>Add three</Button>
              <Button variant="primary" onclick={() => close()}>Done</Button>
            {/snippet}
          </Dialog>
        {/snippet}
      </Live>
    {/snippet}
  </Shown>
</Story>

<!-- A line under the title of which a part acts. -->
<Story name="Description that acts" asChild>
  <Shown>
    {#snippet children({ open, close })}
      <Dialog {open} title="Sign in to GitLab" size="sm" onclose={close}>
        {#snippet description()}For infra on gitlab.example.org · <Button variant="link" onclick={nothing}>
            Use another account
          </Button>{/snippet}
        {#snippet actions()}
          <Button variant="ghost" onclick={() => close()}>Cancel</Button>
          <Button variant="primary">Sign in</Button>
        {/snippet}
      </Dialog>
    {/snippet}
  </Shown>
</Story>
