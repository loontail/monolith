// Class names: joined, with later Tailwind utilities winning over earlier ones.

import { clsx, type ClassValue } from 'clsx';
import { extendTailwindMerge, type ClassNameValue, type ConfigExtension } from 'tailwind-merge';

/**
 * What tailwind-merge must know of our scales (styles/theme.css). Without it a named text size
 * such as `text-caption` reads as a colour and is dropped beside `text-muted`, a surface or a dot
 * does not replace a ground, nor `rounded-pop` a radius. `ui/tv.ts` gives tailwind-variants the
 * same.
 */
export const twMergeExtension = {
  extend: {
    theme: {
      text: ['caption', 'label', 'row', 'subject', 'title', 'dialog', 'page', 'hero', 'display', 'code'],
      shadow: ['pop', 'window', 'float', 'tip'],
      // The T-shirt sizes are known by their form; a named radius is not.
      radius: ['pop', 'float', 'window', 'nested'],
    },
    classGroups: {
      'bg-color': [
        'surface-frame',
        'surface-window',
        'surface-sheet',
        'surface-ground',
        'surface-side',
        'surface-card',
        'surface-detail',
        'surface-paper',
        'surface-own',
        'dot-attention',
        'dot-ok',
        'dot-error',
        'row-chosen',
        'band-chosen',
      ],
      'text-color': ['disabled-ink'],
      z: [
        'z-over',
        'z-sticky',
        'z-bar',
        'z-resize',
        'z-float',
        'z-window',
        'z-dialog',
        'z-pop',
        'z-notice',
        'z-tip',
      ],
    },
  },
} satisfies ConfigExtension<string, string>;

const merge: (...classes: ClassNameValue[]) => string = extendTailwindMerge(twMergeExtension);

/** Joins class names; later Tailwind utilities win over conflicting earlier ones. */
export function cn(...inputs: ClassValue[]): string {
  return merge(clsx(inputs));
}

export type WithoutChild<T> = T extends { child?: unknown } ? Omit<T, 'child'> : T;
export type WithoutChildren<T> = T extends { children?: unknown } ? Omit<T, 'children'> : T;
export type WithoutChildrenOrChild<T> = WithoutChildren<WithoutChild<T>>;
export type WithElementRef<T, U extends HTMLElement = HTMLElement> = T & { ref?: U | null };
