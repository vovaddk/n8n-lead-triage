// Stops n8n, Postgres and the stand-ins. The data stays; "npm run setup" starts them again.
import { commandLine } from './lib.mjs';
import { stackFor } from './stack.mjs';

await stackFor({ ...commandLine(), demo: true }).stop();
console.log('Stopped.');
