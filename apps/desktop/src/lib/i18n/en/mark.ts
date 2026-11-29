// English UI strings for the marks: their names, in
// tooltips and for the screen reader, and the signs an account or a browser profile can show.

import { area } from './area';

// The key prefixes this area owns.
export const mark = area(['mark.'], {
  'mark.working': 'Working',
  'mark.needsYou': 'Needs you',
  'mark.result': 'New result',
  'mark.failed': 'Failed',
  'mark.interrupted': 'Interrupted: Monolith closed during its turn',
  // A turn the CLI refused at a plan limit; the time is the refusing window's reset.
  'mark.limit': 'Stopped at its limit',
  'mark.limit.until': 'Stopped at its limit until {time}',
  'mark.limit.credits': 'Stopped: the plan’s included usage is used up',
  // What an account or a browser profile shows on its colour (`MARK_GLYPHS`).
  'mark.glyphs': 'Icon',
  'mark.glyph.initial': 'First letter',
  'mark.glyph.user': 'Person',
  'mark.glyph.house': 'Home',
  'mark.glyph.briefcase': 'Briefcase',
  'mark.glyph.building': 'Office',
  'mark.glyph.graduation': 'Study',
  'mark.glyph.code': 'Code',
  'mark.glyph.flask': 'Lab',
  'mark.glyph.rocket': 'Rocket',
  'mark.glyph.globe': 'Globe',
  'mark.glyph.leaf': 'Leaf',
  'mark.glyph.mountain': 'Mountain',
  'mark.glyph.moon': 'Moon',
  'mark.glyph.star': 'Star',
  'mark.glyph.heart': 'Heart',
  'mark.glyph.coffee': 'Coffee',
});
