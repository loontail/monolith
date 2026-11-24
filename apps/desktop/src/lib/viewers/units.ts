// A model's lengths as the 3D viewer's footer shows them (W5-04). Some formats name their unit
// (glTF metres, 3MF and FBX their own); those lengths convert to the unit the user picks.
// The others (STL, OBJ, PLY) are bare numbers: picking a unit there only says what they are.

export type Unit = 'file' | 'mm' | 'cm' | 'm' | 'in' | 'ft';
export const UNITS: readonly Unit[] = ['file', 'mm', 'cm', 'm', 'in', 'ft'];

const METERS: Readonly<Record<Exclude<Unit, 'file'>, number>> = {
  mm: 0.001,
  cm: 0.01,
  m: 1,
  in: 0.0254,
  ft: 0.3048,
};

/** The label of the file's own unit, or '' when it names none (or one without a name). */
export function fileUnit(metersPerUnit: number | null): string {
  if (metersPerUnit === null) return '';
  if (Math.abs(metersPerUnit - 1e-6) < 1e-9) return 'µm';
  for (const [name, m] of Object.entries(METERS)) {
    if (Math.abs(metersPerUnit - m) <= m * 1e-6) return name;
  }
  return '';
}

/** `value` file units, as a number and its unit's label ('' for bare numbers). */
export function inUnit(
  value: number,
  metersPerUnit: number | null,
  unit: Unit,
): { value: number; label: string } {
  if (unit === 'file') return { value, label: fileUnit(metersPerUnit) };
  if (metersPerUnit === null) return { value, label: unit };
  return { value: (value * metersPerUnit) / METERS[unit], label: unit };
}

const PLAIN = new Intl.NumberFormat('en', { maximumSignificantDigits: 5 });
const POWER = new Intl.NumberFormat('en', { notation: 'scientific', maximumSignificantDigits: 4 });

/** At most 5 digits; very large and very small numbers with a power of ten. */
export function shortNumber(n: number): string {
  const a = Math.abs(n);
  return a !== 0 && (a >= 1e7 || a < 1e-4) ? POWER.format(n) : PLAIN.format(n);
}

/** `120 × 80 × 35 mm`. */
export function formatSize(
  size: readonly [number, number, number],
  metersPerUnit: number | null,
  unit: Unit,
): string {
  const { label } = inUnit(0, metersPerUnit, unit);
  const parts = size.map((n) => shortNumber(inUnit(n, metersPerUnit, unit).value)).join(' × ');
  return label ? `${parts} ${label}` : parts;
}

/** `10 mm`. */
export function formatLength(length: number, metersPerUnit: number | null, unit: Unit): string {
  const { value, label } = inUnit(length, metersPerUnit, unit);
  return label ? `${shortNumber(value)} ${label}` : shortNumber(value);
}
