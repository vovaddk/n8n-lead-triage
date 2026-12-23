//   npm run leads              the 20 newest leads and their state
//   npm run leads -- requeue   give every failed lead a fresh set of attempts
import { commandLine, fail, psql } from './lib.mjs';
import { stackFor } from './stack.mjs';

const { project, envFile, positionals } = commandLine();
const stack = stackFor({ project, envFile });
const rows = (sql) => JSON.parse(psql(stack, 'lead_triage', `SELECT coalesce(json_agg(t), '[]') FROM (${sql}) t`));

if (positionals[0] === 'requeue') {
  const ids = psql(
    stack,
    'lead_triage',
    "UPDATE leads SET status = 'retry', attempts = 0, next_attempt_at = now() WHERE status = 'failed' RETURNING id",
  );
  console.log(ids ? `Requeued, the sweeper takes them within a minute:\n${ids}` : 'No failed leads.');
} else if (positionals.length === 0) {
  console.table(
    rows(`SELECT id, to_char(received_at, 'YYYY-MM-DD HH24:MI') AS received, status, attempts, triage_status AS triage,
                 coalesce(last_error, triage_reason) AS note
          FROM leads ORDER BY received_at DESC LIMIT 20`),
  );
} else {
  fail('Usage: npm run leads [-- requeue]');
}
