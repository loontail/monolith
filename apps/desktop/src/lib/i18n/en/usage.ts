// English UI strings for usage: context, tokens, cost and plan limits.

import { area } from './area';

// The key prefixes this area owns.
export const usage = area(['usage.'], {
  'usage.context': 'Context',
  'usage.contextTokens': 'tokens in context',
  'usage.tokens': 'Tokens',
  'usage.input': 'Input',
  'usage.output': 'Output',
  'usage.cacheRead': 'Cache read',
  'usage.cacheWrite': 'Cache write',
  'usage.turns': 'Turns',
  'usage.time': 'Working time',
  'usage.cost': 'Cost',
  'usage.costNote': 'API-equivalent estimate, not billed on a subscription.',
  'usage.limits': 'Plan limits',
  'usage.limitsAt': 'as of {time}',
  'usage.resets': 'Resets at {time}',
  'usage.window.fiveHour': '5-hour window',
  'usage.window.sevenDay': 'Weekly',
});
