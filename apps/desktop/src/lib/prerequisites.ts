// The home screen shows one missing prerequisite at a time (docs/design/ui-v2.md 2.4).

export type Prerequisite = 'account' | 'project';

export function nextPrerequisite(profiles: number, projects: number): Prerequisite | null {
  if (profiles === 0) return 'account';
  if (projects === 0) return 'project';
  return null;
}
