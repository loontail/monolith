// English UI strings for usage: the context ring, the Usage tab (context, where it goes,
// effort, tokens, cost, plan limits), the `/context` and `/usage` tables and the cost
// setting. Limits only inform: no string offers another account (C5).

import { area } from './area';

// The key prefixes this area owns.
export const usage = area(['usage.'], {
  'usage.kind.free': 'free',
  'usage.kind.buffer': 'reserved',
  'usage.kind.deferred': 'not in context',
  'usage.files': 'Instruction files',
  'usage.mcpTools': 'MCP tools',
  'usage.skills': 'Skills',
  'usage.agents': 'Agents',
  'usage.costNote': 'API-equivalent estimate, not billed on a subscription.',
  'usage.costEstimate': '{cost} API estimate',
  'usage.window.fiveHour': '5-hour window',
  'usage.window.sevenDay': 'Weekly',
  'usage.window.sevenDayOpus': 'Weekly, Opus',
  'usage.window.sevenDaySonnet': 'Weekly, Sonnet',
  'usage.window.sevenDayApps': 'Weekly, connected apps',
  'usage.window.overage': 'Extra usage',
  'usage.window.scoped': 'Weekly, {label}',
  'usage.report.context': 'Context usage',
  'usage.report.contextTotal': '{used} of {window} ({percent}%)',
  'usage.report.category': 'Category',
  'usage.report.tokens': 'Tokens',
  'usage.report.share': 'Share',
  'usage.report.usage': 'Plan usage',
  'usage.report.meter': 'Meter',
  'usage.report.used': 'Used',
  'usage.report.resets': 'Resets',
  'usage.report.noLimits': 'Claude Code could not get the plan’s usage for this session.',
  'usage.report.session': 'This session',
  'usage.report.lines': '+{added} −{removed} lines',
  'usage.setting.cost': 'Show cost estimates',
  'usage.setting.costHint':
    'The turn footer shows an API-equivalent estimate of each turn. A subscription does not bill it.',
});
