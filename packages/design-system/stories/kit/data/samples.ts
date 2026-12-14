// What the stories of Kit/Data & identity share: the grounds a mark stands on, letters of every
// width and script, and pictures drawn here (a `data:` address, as the core gives them).

/** The grounds of the app a mark stands on. */
export const SURFACES = [
  { name: 'ground', cls: 'surface-ground' },
  { name: 'side', cls: 'surface-side' },
  { name: 'card', cls: 'surface-card' },
  { name: 'selected', cls: 'bg-selected' },
] as const;

/** Two letters of every width and of several scripts: each stays in its mark. */
export const PAIRS = [
  ...['MW', 'OQ', 'IL', 'Wm', 'ÆŒ', 'МШ', 'ЖШ', 'ЩЩ'],
  ...['ЮФ', 'ИІ', 'ЉЊ', 'ΩΨ', '王明', '한국', 'شم'],
] as const;

/** An emoji id the emoji folder has not: its picture fails, and the letters stand. */
export const MISSING_EMOJI = 'zz_not_an_emoji';

/** A picture as a `data:` address: a head and shoulders on a ground, 64 px square. */
export function photo(ground: string, face: string): string {
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">' +
    `<rect width="64" height="64" fill="${ground}"/>` +
    `<circle cx="32" cy="26" r="12" fill="${face}"/>` +
    `<path d="M10 64c2-14 11-22 22-22s20 8 22 22z" fill="${face}"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

/** Sample account pictures. */
export const PHOTOS = [photo('#f2c7a5', '#7a4b2a'), photo('#bcd7f0', '#2f4f7a'), photo('#d5e8c4', '#3f6b2a')];
