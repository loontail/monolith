<script lang="ts">
  // A form from the JSON Schema subset of $lib/cards/schemaForm. Labels, descriptions and
  // choices come from the request and are shown as text. With `other` (a question card), a
  // choice that takes the user's own words gets an "Other…" field: its text replaces a single
  // choice and joins several.
  import Check from '@lucide/svelte/icons/check';
  import { i18n, type MessageKey } from '$lib/i18n/index.svelte';
  import type { FieldError, FormField, FormValues } from '$lib/cards/schemaForm';
  import { cn } from '$lib/utils';

  let {
    fields,
    values = $bindable(),
    other = null,
    errors = {},
    showErrors = false,
    disabled = false,
    idPrefix,
  }: {
    fields: FormField[];
    values: FormValues;
    /** The user's own words per field (the card's draft, changed in place). */
    other?: Record<string, string> | null;
    errors?: Record<string, FieldError>;
    showErrors?: boolean;
    disabled?: boolean;
    idPrefix: string;
  } = $props();

  const t = i18n.t;
  const errorText: Record<FieldError, MessageKey> = {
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

  const input =
    'w-full rounded-md border border-border-strong bg-input px-2.5 py-1.5 text-[13px] text-foreground outline-none placeholder:text-faint focus-visible:border-foreground/50 focus-visible:outline-none disabled:opacity-50';

  function toggle(key: string, value: string): void {
    const list = Array.isArray(values[key]) ? (values[key] as string[]) : [];
    values[key] = list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
  }

  /** The user's own words of a field, when it takes them. */
  const ownText = (field: FormField): string => (other && field.freeText ? (other[field.key] ?? '') : '');

  /** A single choice and the user's own words exclude each other. */
  function pick(field: FormField, value: string): void {
    values[field.key] = value;
    if (other && field.freeText) other[field.key] = '';
  }

  function params(field: FormField) {
    return {
      min: field.minimum ?? field.minLength ?? field.minItems ?? '',
      max: field.maximum ?? field.maxLength ?? '',
    };
  }
</script>

<div class="flex max-w-[680px] flex-col gap-4">
  {#each fields as field (field.key)}
    {@const id = `${idPrefix}-${field.key}`}
    {@const error = showErrors ? errors[field.key] : undefined}
    <div class="flex flex-col gap-1.5" role="group" aria-labelledby={`${id}-label`}>
      <div>
        <p id={`${id}-label`} class="text-[13px] leading-5 font-medium text-foreground select-text">
          {field.title}{#if field.required}<span class="text-faint" aria-hidden="true"> *</span>{/if}
        </p>
        {#if field.description}
          <p class="text-[12px] leading-5 text-muted-foreground select-text">{field.description}</p>
        {/if}
      </div>

      {#if field.kind === 'choice' || field.kind === 'multiChoice'}
        {@const multi = field.kind === 'multiChoice'}
        <div
          class="flex flex-col gap-1"
          role={multi ? 'group' : 'radiogroup'}
          aria-labelledby={`${id}-label`}
        >
          {#each field.choices as choice (choice.value)}
            {@const checked = multi
              ? Array.isArray(values[field.key]) && (values[field.key] as string[]).includes(choice.value)
              : values[field.key] === choice.value && ownText(field).trim() === ''}
            <label
              class={cn(
                'flex cursor-default items-start gap-2.5 rounded-lg border px-3 py-2 transition-colors duration-150 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring',
                checked
                  ? 'border-foreground/45 bg-selected'
                  : 'border-border hover:border-border-strong hover:bg-hover',
                disabled && 'pointer-events-none opacity-60',
              )}
            >
              <input
                class="sr-only"
                type={multi ? 'checkbox' : 'radio'}
                name={id}
                value={choice.value}
                {checked}
                {disabled}
                onchange={() => (multi ? toggle(field.key, choice.value) : pick(field, choice.value))}
              />
              <span
                class={cn(
                  'mt-0.5 grid size-4 shrink-0 place-items-center border',
                  multi ? 'rounded-[4px]' : 'rounded-full',
                  checked ? 'border-foreground bg-foreground text-background' : 'border-border-strong',
                )}
                aria-hidden="true"
              >
                {#if checked}
                  {#if multi}<Check class="size-3" strokeWidth={3} />{:else}<span
                      class="size-1.5 rounded-full bg-background"
                    ></span>{/if}
                {/if}
              </span>
              <span class="min-w-0 flex-1">
                <span class="block text-[13px] leading-5 text-foreground select-text">{choice.label}</span>
                {#if choice.description}
                  <span class="block text-[12px] leading-5 text-muted-foreground select-text">
                    {choice.description}
                  </span>
                {/if}
              </span>
            </label>
          {/each}
        </div>
        {#if other && field.freeText}
          <label class="flex flex-col gap-1">
            <span class="text-[12px] text-muted-foreground">{t('card.question.other')}</span>
            <input
              class={input}
              aria-label={t('card.question.otherLabel', { question: field.title })}
              maxlength={field.freeText.maxLength ?? undefined}
              {disabled}
              data-question-other={field.key}
              bind:value={other[field.key]}
            />
          </label>
        {/if}
      {:else if field.kind === 'text'}
        {#if field.multiline}
          <textarea
            {id}
            class={cn(input, 'min-h-[68px] resize-y')}
            aria-labelledby={`${id}-label`}
            aria-invalid={error ? 'true' : undefined}
            maxlength={field.maxLength ?? undefined}
            {disabled}
            bind:value={values[field.key] as string}></textarea>
        {:else}
          <input
            {id}
            class={input}
            type={field.format === 'email' ? 'email' : field.format === 'uri' ? 'url' : 'text'}
            aria-labelledby={`${id}-label`}
            aria-invalid={error ? 'true' : undefined}
            maxlength={field.maxLength ?? undefined}
            spellcheck="false"
            {disabled}
            bind:value={values[field.key] as string}
          />
        {/if}
      {:else if field.kind === 'number' || field.kind === 'integer'}
        <input
          {id}
          class={cn(input, 'max-w-48 font-mono tabular-nums')}
          type="text"
          inputmode={field.kind === 'integer' ? 'numeric' : 'decimal'}
          aria-labelledby={`${id}-label`}
          aria-invalid={error ? 'true' : undefined}
          {disabled}
          bind:value={values[field.key] as string}
        />
      {:else if field.kind === 'boolean'}
        <label class="flex items-center gap-2.5 text-[13px] text-body">
          <input
            type="checkbox"
            class="size-4 accent-foreground"
            {disabled}
            checked={values[field.key] === true}
            onchange={(e) => (values[field.key] = e.currentTarget.checked)}
          />
          {t('form.yes')}
        </label>
      {:else}
        <p
          class="rounded-md border border-dashed border-border-strong px-3 py-2 text-[12.5px] text-muted-foreground"
        >
          {t('form.unsupported')}
        </p>
      {/if}

      {#if error}
        <p class="text-[12px] text-state-error" role="alert">{t(errorText[error], params(field))}</p>
      {/if}
    </div>
  {/each}
</div>
