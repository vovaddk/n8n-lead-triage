// Copies the code and SQL from src/ into workflows/*.json.
//   node scripts/build-workflows.mjs          write the files
//   node scripts/build-workflows.mjs --check  fail when a file is out of date
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const SOURCES = {
  'intake.json': {
    'Read request': 'nodes/read-request.js',
    'Check request': 'nodes/check-request.js',
    'Insert lead': 'sql/insert-lead.sql',
  },
  'triage.json': {
    'Claim lead': 'sql/claim-lead.sql',
    'Build Claude request': 'nodes/build-claude-request.js',
    'Interpret answer': 'nodes/interpret-answer.js',
    'Skip Claude': 'nodes/skip-claude.js',
    'Store triage': 'sql/store-triage.sql',
    'Build notification': 'nodes/build-notification.js',
    'Mark notified': 'sql/mark-notified.sql',
    'Schedule retry': 'sql/schedule-retry.sql',
  },
  'sweeper.json': {
    'Fail exhausted leads': 'sql/fail-exhausted-leads.sql',
    'Find due leads': 'sql/find-due-leads.sql',
  },
};

const IMPORT = /^import \{[^}]*\} from '(\.[^']+)';\n/gm;

const read = (file) => readFileSync(file, 'utf8').replaceAll('\r\n', '\n');

// A Code node is one script without modules, so imported files are placed above the
// code that uses them, each of them once, with their `export` keywords removed.
export function bundle(file, seen = new Set()) {
  if (seen.has(file)) return '';
  seen.add(file);
  const source = read(file);
  const imported = [...source.matchAll(IMPORT)].map(([, target]) => bundle(path.resolve(path.dirname(file), target), seen));
  const own = source.replace(IMPORT, '').replace(/^export (?=const|function)/gm, '').trim();
  return [...imported, own].filter(Boolean).join('\n\n');
}

function build(name) {
  const file = path.join(root, 'workflows', name);
  const before = read(file);
  const workflow = JSON.parse(before);

  const targets = SOURCES[name];
  for (const [nodeName, source] of Object.entries(targets)) {
    const node = workflow.nodes.find((candidate) => candidate.name === nodeName);
    if (!node) throw new Error(`${name}: node "${nodeName}" does not exist`);
    const sourceFile = path.join(root, 'src', source);
    if (source.endsWith('.sql')) node.parameters.query = read(sourceFile).trim();
    else node.parameters.jsCode = bundle(sourceFile);
  }
  for (const node of workflow.nodes) {
    if ((node.parameters.jsCode ?? node.parameters.query) !== undefined && !targets[node.name]) {
      throw new Error(`${name}: node "${node.name}" has code that does not come from src/`);
    }
  }
  return { file, before, after: `${JSON.stringify(workflow, null, 2)}\n` };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const check = process.argv.includes('--check');
  let stale = 0;
  for (const name of Object.keys(SOURCES)) {
    const { file, before, after } = build(name);
    if (before === after) continue;
    stale += 1;
    if (check) console.error(`workflows/${name} does not match src/. Run "npm run build".`);
    else {
      writeFileSync(file, after);
      console.log(`Updated workflows/${name}`);
    }
  }
  if (check && stale > 0) process.exit(1);
  if (stale === 0) console.log('Workflows match src/.');
}
