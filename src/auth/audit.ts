import { Logger } from '@nestjs/common';

const logger = new Logger('audit');

// Every auth-relevant decision goes through here: who, what, outcome.
// One JSON line per event so it can be grepped/shipped as-is.
export function audit(event: string, fields: Record<string, unknown> = {}) {
  logger.log(JSON.stringify({ event, ...fields }));
}
