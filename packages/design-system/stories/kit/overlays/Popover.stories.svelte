<script module lang="ts">
  // Popover: a panel that opens from a button and holds what a menu cannot (`Popover.Root`,
  // `.Trigger`, `.Content`): a list with its field, a few lines to read, a form. `pad="list"` for
  // rows, `"info"` for words; its width, side and corner; as wide as what it hangs from; hung from a
  // field outside it that keeps the focus (`initialFocus="none"`, `anchor`). The line between groups
  // of its rows (`Popover.Line`). Each story opens its popover; a press outside closes it.
  import { defineMeta } from '@storybook/svelte-vite';
  import Button from '../../../src/Button.svelte';
  import { Copy, FolderOpen, Info, RotateCw, Trash2 } from '../../../src/icons';
  import IconButton from '../../../src/IconButton.svelte';
  import Input from '../../../src/Input.svelte';
  import * as PickList from '../../../src/pick-list-parts';
  import { PickControl } from '../../../src/pick.svelte';
  import * as Popover from '../../../src/popover-parts';
  import PopoverContent from '../../../src/PopoverContent.svelte';
  import Textarea from '../../../src/Textarea.svelte';
  import type { PopoverContentProps } from '../../../src/types';
  import Live from './parts/Live.svelte';

  const LONG = 'C:/work/atlas/crates/runtime/src/session/lifecycle/resize_callers_of_the_terminal.rs';
  const nothing = () => undefined;

  type Args = Omit<PopoverContentProps, 'children'>;

  const { Story } = defineMeta({
    title: 'Kit/Overlays/Popover',
    component: PopoverContent,
    render: template,
    args: { label: 'session.rs', width: 260, pad: 'list', side: 'bottom', align: 'start', offset: 6 },
    argTypes: {
      pad: { control: 'inline-radio', options: ['list', 'info'] },
      side: { control: 'inline-radio', options: ['bottom', 'top', 'right', 'left'] },
      align: { control: 'inline-radio', options: ['start', 'center', 'end'] },
      width: { control: { type: 'number', min: 160, max: 480, step: 10 } },
      initialFocus: { control: 'inline-radio', options: ['first', 'none'] },
      anchor: { control: false },
      over: { control: false },
      boundary: { control: false },
      keep: { control: false },
      onescape: { control: false },
      ref: { control: false },
    },
  });
</script>

<!-- The button in the middle of the room, so the popover can open to every side. -->
{#snippet template(args: Args)}
  <div class="grid h-[520px] place-items-center">
    <Popover.Root open>
      <Popover.Trigger>
        {#snippet child({ props })}<Button {...props} variant="ghost">session.rs</Button>{/snippet}
      </Popover.Trigger>
      <Popover.Content {...args}>
        <Popover.Head title="session.rs" />
        <div class="grid" role="group" aria-label="Actions">
          <Popover.Action icon={Copy} label="Copy path" onclick={nothing} />
          <Popover.Action icon={FolderOpen} label="Show in Explorer" onclick={nothing} />
          <Popover.Action icon={RotateCw} label="Reload from disk" onclick={nothing} />
        </div>
        <Popover.Line />
        <div class="grid" role="group" aria-label="Danger">
          <Popover.Action icon={Trash2} label="Delete" onclick={nothing} />
        </div>
      </Popover.Content>
    </Popover.Root>
  </div>
{/snippet}

<Story name="Playground" />

<Story name="Above, at its end" args={{ side: 'top', align: 'end' }} />

<Story name="Beside" args={{ side: 'right' }} />

<!-- Words to read: padding of its own, the words selectable; a button in it. -->
<Story name="Words" asChild>
  <Popover.Root open>
    <Popover.Trigger>
      {#snippet child({ props })}<IconButton {...props} label="This page" icon={Info} />{/snippet}
    </Popover.Trigger>
    <Popover.Content width={330} pad="info" label="This page">
      <div class="grid gap-3">
        <span class="font-semibold">localhost:5173</span>
        <span class="text-muted">
          Not secure: this page is served without TLS. What you type here can be read on the way.
        </span>
        <Button full>Clear the site's data…</Button>
      </div>
    </Popover.Content>
  </Popover.Root>
</Story>

<!-- A list with its field: the field takes the focus, the arrows move along the rows. -->
<Story name="List with a field" asChild>
  <Live value={{ query: '' }}>
    {#snippet children(s)}
      <Popover.Root open>
        <Popover.Trigger>
          {#snippet child({ props })}<Button {...props} variant="ghost" chevron>Open a file</Button>{/snippet}
        </Popover.Trigger>
        <Popover.Content width={330} label="Open a file">
          <PickList.Root bind:value={s.query} label="Find a file">
            <PickList.Field placeholder="Find a file" />
            <PickList.List max={PickList.listPx({ rows: 6, adds: 1 })}>
              {#each ['session.rs', 'resize.rs', 'lib.rs', 'README.md'].filter( (n) => n.includes(s.query) ) as name (name)}
                <PickList.Item
                  value={name}
                  label={name}
                  file={{ name }}
                  path="crates/runtime/src"
                  onselect={nothing}
                />
              {/each}
              <PickList.Empty text="No file matches" />
              {#snippet adds()}<PickList.Add label="New file" onselect={nothing} />{/snippet}
            </PickList.List>
          </PickList.Root>
        </Popover.Content>
      </Popover.Root>
    {/snippet}
  </Live>
</Story>

<!-- As wide as the field it hangs from, which keeps the focus: what is typed after "/" asks for a
     command. Type into the field. -->
<Story name="From a field" asChild>
  <Live
    value={{ draft: '/', field: null as HTMLTextAreaElement | null, control: new PickControl({ tab: true }) }}
  >
    {#snippet children(s)}
      <div class="mt-[220px] w-[320px]">
        <Textarea
          bind:ref={s.field}
          bind:value={s.draft}
          rows={1}
          aria-label="Describe a task"
          placeholder="Describe a task"
          {@attach s.control.field}
        />
        <Popover.Root open={s.draft.startsWith('/')}>
          <Popover.Content label="Commands" width="anchor" side="top" initialFocus="none" anchor={s.field}>
            <PickList.Root label="Commands" bind:value={s.draft} control={s.control}>
              <PickList.List>
                {#each ['compact', 'context', 'review'].filter( (n) => `/${n}`.startsWith(s.draft) ) as name (name)}
                  <PickList.Item value={name} label="/{name}" onselect={() => (s.draft = `/${name} `)} />
                {/each}
                <PickList.Empty />
              </PickList.List>
            </PickList.Root>
          </Popover.Content>
        </Popover.Root>
      </div>
    {/snippet}
  </Live>
</Story>

<!-- A form in it: fields and the button that applies them. -->
<Story name="Form" asChild>
  <Popover.Root open>
    <Popover.Trigger>
      {#snippet child({ props })}<Button {...props} variant="outline" chevron>Rename</Button>{/snippet}
    </Popover.Trigger>
    <Popover.Content width={300} pad="info" label="Rename">
      <div class="grid gap-3">
        <Input value="task/usage-ring" aria-label="Branch name" />
        <div class="flex justify-end gap-2">
          <Button variant="ghost">Cancel</Button>
          <Button variant="primary">Rename</Button>
        </div>
      </div>
    </Popover.Content>
  </Popover.Root>
</Story>

<!-- Words without a place to break stay inside. -->
<Story name="Long words" asChild>
  <Popover.Root open>
    <Popover.Trigger>
      {#snippet child({ props })}<Button {...props} variant="outline">Long words</Button>{/snippet}
    </Popover.Trigger>
    <Popover.Content width={300} pad="info" label="This page">
      <div class="grid gap-3">
        <span class="font-semibold">{LONG}</span>
        <span class="text-muted">Not secure: {LONG}</span>
      </div>
    </Popover.Content>
  </Popover.Root>
</Story>

<!-- What opens it: closed, with the keys' focus, and off. -->
<Story name="Trigger" asChild>
  <div class="flex items-center gap-3">
    <Popover.Root>
      <Popover.Trigger>
        {#snippet child({ props })}<Button {...props} variant="ghost">Closed</Button>{/snippet}
      </Popover.Trigger>
      <Popover.Content label="Closed"><Popover.Head title="Closed" /></Popover.Content>
    </Popover.Root>
    <Popover.Root>
      <Popover.Trigger>
        {#snippet child({ props })}<Button {...props} variant="ghost" data-force="focus-visible">
            Focus
          </Button>{/snippet}
      </Popover.Trigger>
      <Popover.Content label="Focus"><Popover.Head title="Focus" /></Popover.Content>
    </Popover.Root>
    <Popover.Root>
      <Popover.Trigger disabled>
        {#snippet child({ props })}<Button {...props} variant="ghost" disabled>Off</Button>{/snippet}
      </Popover.Trigger>
      <Popover.Content label="Off"><Popover.Head title="Off" /></Popover.Content>
    </Popover.Root>
  </div>
</Story>
