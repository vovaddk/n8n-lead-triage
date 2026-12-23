import { interpretClaudeResponse } from '../triage.js';

return [{ json: interpretClaudeResponse($input.first().json) }];
