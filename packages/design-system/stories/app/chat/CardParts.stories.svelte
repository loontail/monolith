<script module lang="ts">
  // The parts of a chat's cards, each alone: a button with the keys that press it (KeyedButton), the
  // field of a reason for the agent (ReasonInput), text with its hidden characters shown as tokens
  // (VisibleText, and VisibleCut where it is cut to its room), and an MCP server's form
  // (SchemaForm) empty, filled, with its errors after Submit, and while it is sent.
  import { defineMeta } from '@storybook/svelte-vite';
  import type { FieldError, FormField, FormValues } from '$lib/cards/schemaForm';
  import KeyedButton from '$lib/components/cards/KeyedButton.svelte';
  import ReasonInput from '$lib/components/cards/ReasonInput.svelte';
  import SchemaForm from '$lib/components/cards/SchemaForm.svelte';
  import VisibleCut from '$lib/components/cards/VisibleCut.svelte';
  import VisibleText from '$lib/components/cards/VisibleText.svelte';

  const { Story } = defineMeta({
    title: 'App/Chat/CardParts',
    component: KeyedButton,
    args: { label: 'Allow once', keys: ['Ctrl', 'Enter'], variant: 'primary' },
    argTypes: {
      label: { control: 'text' },
      keys: { control: 'object', description: 'The keys that press it, as caps' },
      variant: {
        control: 'select',
        options: ['primary', 'quiet', 'ghost', 'outline', 'danger', 'softDanger'],
      },
      why: { control: 'text', description: 'Why it cannot be pressed now' },
    },
  });

  const field = (over: Partial<FormField> & Pick<FormField, 'key' | 'kind' | 'title'>): FormField => ({
    description: null,
    required: false,
    choices: [],
    minimum: null,
    maximum: null,
    minLength: null,
    maxLength: null,
    minItems: null,
    multiline: false,
    format: null,
    freeText: null,
    defaultValue: null,
    ...over,
  });

  const FIELDS: FormField[] = [
    field({
      key: 'title',
      kind: 'text',
      title: 'Title',
      required: true,
      description: 'The issue as one line',
    }),
    field({ key: 'body', kind: 'text', title: 'Description', multiline: true }),
    field({ key: 'points', kind: 'integer', title: 'Estimate', minimum: 1, maximum: 13 }),
    field({
      key: 'priority',
      kind: 'choice',
      title: 'Priority',
      required: true,
      choices: [
        { value: 'low', label: 'Low', description: null },
        { value: 'normal', label: 'Normal', description: null },
        { value: 'high', label: 'High', description: 'Asks the team today' },
      ],
    }),
    field({
      key: 'labels',
      kind: 'multiChoice',
      title: 'Labels',
      choices: [
        { value: 'bug', label: 'bug', description: null },
        { value: 'pty', label: 'pty', description: null },
        { value: 'windows', label: 'windows', description: null },
      ],
    }),
    field({ key: 'notify', kind: 'boolean', title: 'Tell the watchers' }),
  ];
  const EMPTY: FormValues = { title: '', body: '', points: null, priority: null, labels: [], notify: false };
  const FILLED: FormValues = {
    title: 'Resize flicker in the login console',
    body: 'The WebGL context is dropped and rebuilt on every resize.',
    points: '3',
    priority: 'high',
    labels: ['bug', 'pty'],
    notify: true,
  };
  const ERRORS: Record<string, FieldError> = { title: 'required', priority: 'required', points: 'maximum' };

  // A right-to-left override and a zero-width space, made here so the source holds neither.
  const HIDDEN = `rm -rf build${String.fromCodePoint(0x202e)} && echo done${String.fromCodePoint(0x200b)} # shown as tokens`;
</script>

{#snippet template(args: { label: string })}
  <KeyedButton {...args} />
{/snippet}

<Story name="Playground" {template} />

<Story name="Keyed buttons" asChild>
  <div class="flex flex-wrap items-center gap-3">
    <KeyedButton label="Allow once" keys={['Ctrl', 'Enter']} variant="primary" />
    <KeyedButton label="Deny" keys={['Esc']} />
    <KeyedButton label="No keys" />
    <KeyedButton label="Allow once" keys={['Ctrl', 'Enter']} variant="primary" why="The card settles first" />
    <span data-force="hover"><KeyedButton label="Hover" keys={['Esc']} /></span>
    <span data-force="hover active"><KeyedButton label="Pressed" keys={['Esc']} /></span>
    <span data-force="focus-visible"><KeyedButton label="Keys' focus" keys={['Esc']} /></span>
  </div>
</Story>

<Story name="A reason" asChild>
  <div class="grid max-w-state gap-3">
    <ReasonInput value="" placeholder="Tell the agent what to do instead" onenter={() => undefined} />
    <ReasonInput
      value="Use the existing size_for helper instead"
      placeholder="Tell the agent"
      onenter={() => undefined}
    />
    <ReasonInput
      value=""
      placeholder="Tell the agent what to do instead"
      disabled
      onenter={() => undefined}
    />
  </div>
</Story>

<Story name="Hidden characters" asChild>
  <div class="grid max-w-state gap-3">
    <p class="font-mono text-code"><VisibleText text={HIDDEN} /></p>
    <p class="font-mono text-code"><VisibleText text="Nothing hidden here." /></p>
    <VisibleCut text={HIDDEN} class="font-mono text-code" />
    <VisibleCut
      text="C:/Users/<user>/AppData/Local/Monolith-dev/profiles/sandbox/claude/settings.json"
      at="start"
    />
  </div>
</Story>

<Story name="A form" asChild>
  <div class="max-w-dialog-md"><SchemaForm fields={FIELDS} values={{ ...EMPTY }} /></div>
</Story>

<Story name="A form, filled" asChild>
  <div class="max-w-dialog-md"><SchemaForm fields={FIELDS} values={{ ...FILLED }} /></div>
</Story>

<Story name="A form, its errors" asChild>
  <div class="max-w-dialog-md">
    <SchemaForm fields={FIELDS} values={{ ...EMPTY, points: '40' }} errors={ERRORS} showErrors />
  </div>
</Story>

<Story name="A form, while sent" asChild>
  <div class="max-w-dialog-md"><SchemaForm fields={FIELDS} values={{ ...FILLED }} disabled /></div>
</Story>
