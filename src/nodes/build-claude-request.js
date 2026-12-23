import { buildClaudeRequest } from '../triage.js';

const lead = $input.first().json;
return [{ json: { url: lead.settings.claude_url, body: buildClaudeRequest(lead, lead.settings) } }];
