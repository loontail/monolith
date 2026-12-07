<script lang="ts">
  // A server's form from the JSON Schema subset of
  // $lib/cards/schemaForm: text, a number, a switch, one choice of a list, several checks, in the
  // server's order. Labels, descriptions and choices are the request's, shown as text with hidden
  // characters as codes. The values are the card's draft, changed in place; they are never stored.
  import { Checkbox, Field, Input, Select, Switch, Textarea } from '$lib/components/ui';
  import type { FieldError, FormField, FormValues } from '$lib/cards/schemaForm';
  import { visibleText } from '$lib/cards/visibleText';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';

  interface Props {
    fields: readonly FormField[];
    values: FormValues;
    errors?: Readonly<Record<string, FieldError>>;
    /** Errors show after the first Submit. */
    showErrors?: boolean;
    disabled?: boolean;
  }

  let { fields, values, errors = {}, showErrors = false, disabled = false }: Props = $props();
  const t = i18n.t;

  const ERROR: Readonly<Record<FieldError, MessageKey>> = {
    required: 'form.error.required',
    number: 'form.error.number',
    integer: 'form.error.integer',
    minimum: 'form.error.minimum',
    maximum: 'form.error.maximum',
    minLength: 'form.error.minLength',
    maxLength: 'form.error.maxLength',
    choice: 'form.error.choice',
    minItems: 'form.error.minItems',
  };

  function error(field: FormField): string | null {
    const e = showErrors ? errors[field.key] : undefined;
    if (!e) return null;
    return t(ERROR[e], {
      min: String(field.minimum ?? field.minLength ?? field.minItems ?? ''),
      max: String(field.maximum ?? field.maxLength ?? ''),
    });
  }

  const text = (field: FormField): string => {
    const v = values[field.key];
    return typeof v === 'string' ? v : '';
  };
  const list = (field: FormField): string[] => {
    const v = values[field.key];
    return Array.isArray(v) ? v : [];
  };

  function toggle(field: FormField, value: string): void {
    const now = list(field);
    values[field.key] = now.includes(value) ? now.filter((v) => v !== value) : [...now, value];
  }
</script>

<div class="grid gap-3.5" data-form>
  {#each fields as field (field.key)}
    {@const label = visibleText(field.title) + (field.required ? ' *' : '')}
    {@const hint = field.description ? visibleText(field.description) : undefined}
    {#if field.kind === 'boolean'}
      <div class="flex items-start justify-between gap-3" data-field={field.key}>
        <span class="grid min-w-0">
          <span class="wrap-anywhere">{visibleText(field.title)}</span>
          {#if hint}<span class="text-label text-muted wrap-anywhere">{hint}</span>{/if}
        </span>
        <Switch
          label={visibleText(field.title)}
          checked={values[field.key] === true}
          {disabled}
          onchange={(on: boolean) => (values[field.key] = on)}
        />
      </div>
    {:else if field.kind === 'multiChoice'}
      <div class="grid gap-1.5" role="group" aria-label={label} data-field={field.key}>
        <span class="wrap-anywhere">{label}</span>
        {#if hint}<span class="-mt-1 text-label text-muted wrap-anywhere">{hint}</span>{/if}
        {#each field.choices as choice (choice.value)}
          <Checkbox
            checked={list(field).includes(choice.value)}
            {disabled}
            onchange={() => toggle(field, choice.value)}
          >
            <span class="grid">
              <span>{visibleText(choice.label)}</span>
              {#if choice.description}<span class="text-label text-muted">
                  {visibleText(choice.description)}
                </span>{/if}
            </span>
          </Checkbox>
        {/each}
        {#if error(field)}<p class="text-label text-error" role="alert">{error(field)}</p>{/if}
      </div>
    {:else if field.kind === 'unsupported'}
      <!-- The card says that part of the form cannot be shown; it offers only Decline then. -->
    {:else}
      <Field {label} {hint} error={error(field)} data-field={field.key}>
        {#snippet children({ id, describedby, invalid })}
          {#if field.kind === 'choice'}
            <!-- What is wrong is its ring, as an input's: red, the field's words under it. -->
            <Select
              {id}
              aria-describedby={describedby}
              aria-invalid={invalid ? 'true' : undefined}
              class={invalid ? 'border-error' : undefined}
              {label}
              width="full"
              placeholder={t('form.choose')}
              value={text(field) || null}
              items={field.choices.map((c) => ({
                value: c.value,
                label: visibleText(c.label),
                detail: c.description ? visibleText(c.description) : undefined,
              }))}
              {disabled}
              onchange={(value: string) => (values[field.key] = value)}
            />
          {:else if field.multiline}
            <Textarea
              {id}
              aria-describedby={describedby}
              {invalid}
              value={text(field)}
              maxHeight={160}
              {disabled}
              oninput={(e: Event) => (values[field.key] = (e.currentTarget as HTMLTextAreaElement).value)}
            />
          {:else}
            <Input
              {id}
              aria-describedby={describedby}
              {invalid}
              value={text(field)}
              inputmode={field.kind === 'number' || field.kind === 'integer' ? 'decimal' : undefined}
              type={field.format === 'email' ? 'email' : field.format === 'uri' ? 'url' : undefined}
              {disabled}
              oninput={(e: Event) => (values[field.key] = (e.currentTarget as HTMLInputElement).value)}
            />
          {/if}
        {/snippet}
      </Field>
    {/if}
  {/each}
</div>
