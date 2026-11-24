// Forms from the JSON Schema subset that questions and MCP elicitations use: an object of
// string, number, integer and boolean properties, string enums (single choice) and arrays
// of string enums (multiple choice), with `required`. Anything else is reported as
// unsupported, and the card then offers only the terminal for it. Labels and descriptions
// come from the request and are rendered as text.

import type { Value } from '$lib/ipc/client';

export type FieldKind = 'text' | 'number' | 'integer' | 'boolean' | 'choice' | 'multiChoice' | 'unsupported';

export interface Choice {
  value: string;
  label: string;
  description: string | null;
}

export interface FormField {
  key: string;
  kind: FieldKind;
  title: string;
  description: string | null;
  required: boolean;
  choices: Choice[];
  minimum: number | null;
  maximum: number | null;
  minLength: number | null;
  maxLength: number | null;
  minItems: number | null;
  /** Long text (format "textarea" or maxLength above 200). */
  multiline: boolean;
  /** For email/uri/date fields: the input type hint. */
  format: string | null;
  /** A choice that also takes the user's own words (`anyOf` of an enum and a string). */
  freeText: { maxLength: number | null } | null;
  defaultValue: FieldValue | null;
}

export type FieldValue = string | boolean | string[] | null;
export type FormValues = Record<string, FieldValue>;

export type FieldError =
  | 'required'
  | 'number'
  | 'integer'
  | 'minimum'
  | 'maximum'
  | 'minLength'
  | 'maxLength'
  | 'choice'
  | 'minItems';

export interface FormModel {
  fields: FormField[];
  /** Every field can be filled here (no nested objects or unknown types). */
  supported: boolean;
}

type Obj = Record<string, Value>;
const asObj = (v: Value | undefined): Obj | null =>
  v !== null && v !== undefined && typeof v === 'object' && !Array.isArray(v) ? v : null;
const asStr = (v: Value | undefined): string | null => (typeof v === 'string' ? v : null);
const asNum = (v: Value | undefined): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? v : null;

/**
 * A choice that also takes the user's own words: exactly an `anyOf` of a string enum and a
 * plain string (a question's form, mapper.rs `question_form`). Returns the two variants.
 */
function freeTextOf(schema: Obj): { choice: Obj; own: Obj } | null {
  const variants = Array.isArray(schema.anyOf) && schema.anyOf.length === 2 ? schema.anyOf : null;
  const [choice, own] = (variants ?? []).map((v) => asObj(v));
  if (!choice || !own || !Array.isArray(choice.enum)) return null;
  return own.type === 'string' && own.enum === undefined && own.const === undefined ? { choice, own } : null;
}

/** Choices from `enum` (+ `enumNames`, `x-optionDescriptions`) or `oneOf`/`anyOf` consts. */
function choicesOf(schema: Obj): Choice[] | null {
  const free = freeTextOf(schema);
  if (free)
    return choicesOf({ 'x-optionDescriptions': schema['x-optionDescriptions'] ?? null, ...free.choice });
  const descriptions = Array.isArray(schema['x-optionDescriptions']) ? schema['x-optionDescriptions'] : [];
  if (Array.isArray(schema.enum)) {
    const names = Array.isArray(schema.enumNames) ? schema.enumNames : [];
    const values = schema.enum.filter((v): v is string => typeof v === 'string');
    if (values.length !== schema.enum.length || values.length === 0) return null;
    return values.map((value, i) => ({
      value,
      label: asStr(names[i]) ?? value,
      description: asStr(descriptions[i]) || null,
    }));
  }
  const variants = Array.isArray(schema.oneOf)
    ? schema.oneOf
    : Array.isArray(schema.anyOf)
      ? schema.anyOf
      : null;
  if (variants) {
    const out: Choice[] = [];
    for (const variant of variants) {
      const v = asObj(variant);
      const value = asStr(v?.const);
      if (!v || value === null) return null;
      out.push({ value, label: asStr(v.title) ?? value, description: asStr(v.description) || null });
    }
    return out.length > 0 ? out : null;
  }
  return null;
}

function fieldOf(key: string, raw: Value, required: boolean): FormField {
  const schema = asObj(raw) ?? {};
  const base: FormField = {
    key,
    kind: 'unsupported',
    title: asStr(schema.title) ?? key,
    description: asStr(schema.description),
    required,
    choices: [],
    minimum: asNum(schema.minimum),
    maximum: asNum(schema.maximum),
    minLength: asNum(schema.minLength),
    maxLength: asNum(schema.maxLength),
    minItems: asNum(schema.minItems),
    multiline: false,
    format: asStr(schema.format),
    freeText: null,
    defaultValue: null,
  };
  const type = asStr(schema.type);
  const freeText = (s: Obj): FormField['freeText'] => {
    const free = freeTextOf(s);
    return free && { maxLength: asNum(free.own.maxLength) };
  };
  const choices = choicesOf(schema);
  if ((type === 'string' || type === null) && choices) {
    const def = asStr(schema.default);
    return {
      ...base,
      kind: 'choice',
      choices,
      freeText: freeText(schema),
      defaultValue: def !== null && choices.some((c) => c.value === def) ? def : null,
    };
  }
  if (type === 'array') {
    const items = asObj(schema.items);
    // The descriptions sit on the property, beside `items`.
    const described: Obj | null = items && {
      'x-optionDescriptions': schema['x-optionDescriptions'] ?? null,
      ...items,
    };
    const itemChoices =
      described && (asStr(described.type) ?? 'string') === 'string' ? choicesOf(described) : null;
    if (!itemChoices) return base;
    const def = Array.isArray(schema.default)
      ? schema.default.filter(
          (v): v is string => typeof v === 'string' && itemChoices.some((c) => c.value === v),
        )
      : null;
    return {
      ...base,
      kind: 'multiChoice',
      choices: itemChoices,
      freeText: items ? freeText(items) : null,
      defaultValue: def,
    };
  }
  if (type === 'string') {
    return {
      ...base,
      kind: 'text',
      multiline: base.format === 'textarea' || (base.maxLength ?? 0) > 200,
      defaultValue: asStr(schema.default),
    };
  }
  if (type === 'number' || type === 'integer') {
    const def = asNum(schema.default);
    return { ...base, kind: type, defaultValue: def === null ? null : String(def) };
  }
  if (type === 'boolean') {
    return {
      ...base,
      kind: 'boolean',
      defaultValue: typeof schema.default === 'boolean' ? schema.default : null,
    };
  }
  return base;
}

/** The fields of an object schema, in property order. */
/**
 * The form of a schema. `order` is the server's own field order (an elicitation's
 * `propertyOrder`, W3-07: the runtime's schema arrives with sorted keys); keys it lists
 * come first, in its order, the others after them as the schema has them.
 */
export function formModel(schema: Value | null | undefined, order?: readonly string[] | null): FormModel {
  const root = asObj(schema ?? null);
  if (!root || (root.type !== undefined && root.type !== 'object')) return { fields: [], supported: false };
  const props = asObj(root.properties) ?? {};
  const required = new Set(
    Array.isArray(root.required) ? root.required.filter((k): k is string => typeof k === 'string') : [],
  );
  let entries = Object.entries(props);
  if (order && order.length > 0) {
    const rank = (key: string) => {
      const i = order.indexOf(key);
      return i < 0 ? order.length : i;
    };
    entries = entries
      .map((entry, i) => ({ entry, i }))
      .sort((a, b) => rank(a.entry[0]) - rank(b.entry[0]) || a.i - b.i)
      .map(({ entry }) => entry);
  }
  const fields = entries.map(([key, raw]) => fieldOf(key, raw, required.has(key)));
  return { fields, supported: fields.every((f) => f.kind !== 'unsupported') };
}

export function initialValues(fields: readonly FormField[]): FormValues {
  const values: FormValues = {};
  for (const f of fields) {
    if (f.kind === 'boolean') values[f.key] = f.defaultValue ?? false;
    else if (f.kind === 'multiChoice') values[f.key] = f.defaultValue ?? [];
    else if (f.kind === 'choice') values[f.key] = f.defaultValue ?? null;
    else values[f.key] = f.defaultValue ?? '';
  }
  return values;
}

function isEmpty(v: FieldValue | undefined): boolean {
  return v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0);
}

export function fieldError(field: FormField, value: FieldValue | undefined): FieldError | null {
  if (isEmpty(value)) return field.required && field.kind !== 'boolean' ? 'required' : null;
  switch (field.kind) {
    case 'text': {
      const text = String(value);
      if (field.minLength !== null && [...text].length < field.minLength) return 'minLength';
      if (field.maxLength !== null && [...text].length > field.maxLength) return 'maxLength';
      return null;
    }
    case 'number':
    case 'integer': {
      const text = String(value).trim();
      const n = Number(text);
      if (text === '' || !Number.isFinite(n)) return 'number';
      if (field.kind === 'integer' && !Number.isInteger(n)) return 'integer';
      if (field.minimum !== null && n < field.minimum) return 'minimum';
      if (field.maximum !== null && n > field.maximum) return 'maximum';
      return null;
    }
    case 'choice':
      return field.choices.some((c) => c.value === value) ? null : 'choice';
    case 'multiChoice': {
      const list = Array.isArray(value) ? value : [];
      if (!list.every((v) => field.choices.some((c) => c.value === v))) return 'choice';
      if (field.minItems !== null && list.length < field.minItems) return 'minItems';
      return null;
    }
    default:
      return null;
  }
}

export function validate(fields: readonly FormField[], values: FormValues): Record<string, FieldError> {
  const errors: Record<string, FieldError> = {};
  for (const f of fields) {
    const error = f.kind === 'unsupported' ? (f.required ? 'required' : null) : fieldError(f, values[f.key]);
    if (error) errors[f.key] = error;
  }
  return errors;
}

/** The answer's `formValues`: typed values, empty optional fields left out. */
export function toFormValues(fields: readonly FormField[], values: FormValues): Record<string, Value> {
  const out: Record<string, Value> = {};
  for (const f of fields) {
    const v = values[f.key];
    if (f.kind === 'unsupported') continue;
    if (f.kind === 'boolean') {
      out[f.key] = v === true;
      continue;
    }
    if (isEmpty(v)) continue;
    if (f.kind === 'number' || f.kind === 'integer') out[f.key] = Number(String(v).trim());
    else if (f.kind === 'multiChoice') out[f.key] = [...(v as string[])];
    else out[f.key] = v as string;
  }
  return out;
}
