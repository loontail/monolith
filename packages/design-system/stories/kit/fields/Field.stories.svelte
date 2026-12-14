<script module lang="ts">
  // Field: a label over its control, for stacked forms. The control takes the id, what describes it
  // and whether it is wrong: with a hint, with an error (which takes the hint's place), around an
  // input, a select and a text area; long words in a narrow form.
  import { defineMeta } from '@storybook/svelte-vite';
  import Field from '../../../src/Field.svelte';
  import Input from '../../../src/Input.svelte';
  import Select from '../../../src/Select.svelte';
  import Textarea from '../../../src/Textarea.svelte';
  import type { FieldProps } from '../../../src/types';
  import Row from '../../parts/Row.svelte';
  import Rows from '../../parts/Rows.svelte';

  const HOSTS = [
    { value: 'github', label: 'GitHub' },
    { value: 'gitlab', label: 'GitLab' },
  ];
  const LONG =
    'A label, a hint and an error each long enough to wrap over more than one line of a narrow form';

  /** The story's own args: the props, and what is typed in the field. */
  type Args = Omit<FieldProps, 'children'> & { value: string };

  const { Story } = defineMeta({
    title: 'Kit/Fields/Field',
    component: Field,
    render: template,
    args: {
      label: 'Address',
      hint: 'Without https://',
      error: null,
      value: 'gitlab.com',
      class: 'w-[260px]',
    },
    argTypes: {
      label: { control: 'text' },
      hint: { control: 'text' },
      error: { control: 'text' },
      value: { control: 'text', description: 'What the input inside holds (the `children` snippet).' },
    },
  });
</script>

{#snippet template({ value, ...args }: Args)}
  <Field {...args}>
    {#snippet children({ id, describedby, invalid })}
      <Input {id} aria-describedby={describedby} {invalid} {value} />
    {/snippet}
  </Field>
{/snippet}

<!-- The props as the controls set them. -->
<Story name="Playground" />

<Story name="Without a hint" args={{ hint: undefined }} />

<!-- The error stands where the hint was, and the control is wrong. -->
<Story name="Error" args={{ label: 'E-mail', value: 'sam@', error: 'That is not an address' }} />

<!-- Around each control a form has. -->
<Story name="Controls" asChild>
  <Rows>
    <Row name="input">
      <Field label="Name" class="w-[240px]">
        {#snippet children({ id, describedby, invalid })}
          <Input {id} aria-describedby={describedby} {invalid} value="Claude Side" />
        {/snippet}
      </Field>
      <Field label="Name" hint="Shown on its tab" class="w-[240px]">
        {#snippet children({ id, describedby, invalid })}
          <Input {id} aria-describedby={describedby} {invalid} placeholder="A name" />
        {/snippet}
      </Field>
    </Row>
    <Row name="select">
      <Field label="Host" class="w-[240px]">
        {#snippet children({ id, describedby })}
          <Select
            {id}
            aria-describedby={describedby}
            label="Host"
            items={HOSTS}
            value="github"
            width="full"
          />
        {/snippet}
      </Field>
      <Field label="Host" error="Choose a host" class="w-[240px]">
        {#snippet children({ id, describedby })}
          <Select
            {id}
            aria-describedby={describedby}
            label="Host"
            items={HOSTS}
            value={null}
            placeholder="Choose a host"
            width="full"
          />
        {/snippet}
      </Field>
    </Row>
    <Row name="text area">
      <Field label="Reason" hint="The agent reads it" class="w-[240px]">
        {#snippet children({ id, describedby, invalid })}
          <Textarea {id} aria-describedby={describedby} {invalid} rows={2} placeholder="Why not?" />
        {/snippet}
      </Field>
      <Field label="Reason" error="Say why" class="w-[240px]">
        {#snippet children({ id, describedby, invalid })}
          <Textarea {id} aria-describedby={describedby} {invalid} rows={2} />
        {/snippet}
      </Field>
    </Row>
    <Row name="off">
      <Field label="Address" hint="Set by your organization" class="w-[240px]">
        {#snippet children({ id, describedby, invalid })}
          <Input {id} aria-describedby={describedby} {invalid} value="gitlab.example.com" disabled />
        {/snippet}
      </Field>
    </Row>
  </Rows>
</Story>

<!-- A form of fields, one under another, at a narrow width with long words. -->
<Story name="Long words and narrow widths" asChild>
  <Rows>
    <Row name="long">
      <Field label={LONG} hint={LONG} class="w-[220px]">
        {#snippet children({ id, describedby, invalid })}
          <Input {id} aria-describedby={describedby} {invalid} value="a" />
        {/snippet}
      </Field>
      <Field label={LONG} hint={LONG} error={LONG} class="w-[220px]">
        {#snippet children({ id, describedby, invalid })}
          <Input {id} aria-describedby={describedby} {invalid} value="a" />
        {/snippet}
      </Field>
    </Row>
    <Row name="form">
      <span class="grid w-[260px] gap-4">
        <Field label="Name">
          {#snippet children({ id, describedby, invalid })}
            <Input {id} aria-describedby={describedby} {invalid} value="Work" />
          {/snippet}
        </Field>
        <Field label="E-mail" error="That is not an address">
          {#snippet children({ id, describedby, invalid })}
            <Input {id} aria-describedby={describedby} {invalid} value="sam@" />
          {/snippet}
        </Field>
        <Field label="Host" hint="Where the account lives">
          {#snippet children({ id, describedby })}
            <Select
              {id}
              aria-describedby={describedby}
              label="Host"
              items={HOSTS}
              value="gitlab"
              width="full"
            />
          {/snippet}
        </Field>
      </span>
    </Row>
  </Rows>
</Story>
