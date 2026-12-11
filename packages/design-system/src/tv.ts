// tailwind-variants with the app's scales, so a recipe merges classes exactly as `cn` does.

import { createTV } from 'tailwind-variants';
import { twMergeExtension } from './base/utils';

export const tv = createTV({ twMergeConfig: twMergeExtension });

export type { VariantProps } from 'tailwind-variants';
