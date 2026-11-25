// English UI strings for the marks (docs/design/redesign/agents-inbox.md 2.0): their names, in
// tooltips and for the screen reader.

import { area } from './area';

// The key prefixes this area owns.
export const mark = area(['mark.'], {
  'mark.working': 'Working',
  'mark.needsYou': 'Needs you',
  'mark.result': 'New result',
  'mark.failed': 'Failed',
  'mark.interrupted': 'Interrupted: Monolith closed during its turn',
});
