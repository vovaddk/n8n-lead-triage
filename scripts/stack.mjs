// The two ways to run n8n, Postgres, the gate and the stand-ins: in containers, or as ordinary
// processes with everything they write kept in .local/. The rest of the scripts and the
// e2e tests use the functions returned by stackFor() and do not care which one it is.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, openSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { loadEnv, root } from './lib.mjs';

// The version in docker-compose.yml. A unit test compares them.
export const N8N_VERSION = '2.50.19';
// npm would take the newest versions of n8n's two thousand dependencies on every install, and
// a broken release of any of them would break this one. Versions after this time are ignored.
// It is when the end-to-end tests passed; move it together with N8N_VERSION.
const N8N_DEPENDENCIES_BEFORE = '2026-12-23T19:00:00Z';

// n8n settings that must be the same in both ways to run it. Also compared by a unit test.
export const N8N_SETTINGS = {
  N8N_BLOCK_ENV_ACCESS_IN_NODE: 'true',
  N8N_PAYLOAD_SIZE_MAX: '1',
  EXECUTIONS_DATA_PRUNE: 'true',
  EXECUTIONS_DATA_MAX_AGE: '72',
  N8N_DIAGNOSTICS_ENABLED: 'false',
  N8N_VERSION_NOTIFICATIONS_ENABLED: 'false',
  N8N_PERSONALIZATION_ENABLED: 'false',
};

const windows = process.platform === 'win32';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function isAlive(pid) {
  try {
    return process.kill(pid, 0);
  } catch (error) {
    return error.code === 'EPERM';
  }
}

export function stackFor({ project, envFile, demo = false }) {
  const settings = loadEnv(envFile);
  // Variables already set in the shell would win over the env file, so they are dropped.
  const shellEnv = { ...process.env };
  for (const key of Object.keys(settings)) delete shellEnv[key];
  const create = settings.RUN_WITH === 'local' ? localStack : dockerStack;
  return create({ project, envFile, demo, settings, shellEnv });
}

function run(file, args, { input, show = false, ...options } = {}) {
  const out = show ? 'inherit' : 'pipe';
  const result = spawnSync(file, args, {
    input,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: [input === undefined ? 'ignore' : 'pipe', out, out],
    ...options,
  });
  if (result.error) throw result.error;
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`;
  if (result.status !== 0) throw new Error(`${path.basename(file)} ${args.slice(0, 8).join(' ')} failed\n${output}`);
  return output;
}

// --- containers ---------------------------------------------------------------

function dockerStack({ project, envFile, demo, shellEnv }) {
  const files = ['docker-compose.yml', ...(demo ? ['docker-compose.mock.yml'] : [])];
  const base = ['compose', '-p', project, '--env-file', envFile, ...files.flatMap((file) => ['-f', path.join(root, file)])];
  const compose = (args, options) => run('docker', [...base, ...args], { env: shellEnv, ...options });

  return {
    database: { host: 'postgres', port: 5432 },
    mocksUrl: 'http://mocks:8080',
    logs: 'docker compose logs n8n runners gate',
    startPostgres: async () => compose(['up', '-d', '--wait', 'postgres'], { show: true }),
    startN8n: async () => compose(['up', '-d', '--wait', '--remove-orphans'], { show: true }),
    psqlCommand: (database) => ({
      file: 'docker',
      args: [...base, 'exec', '-T', 'postgres', 'psql', '-U', 'n8n', '-d', database],
      env: shellEnv,
    }),
    // The document goes through a private temporary file inside the container, so secrets
    // touch neither the command line nor the disk of this machine.
    importItems(kind, items) {
      const script = `umask 077; f=$(mktemp); cat > "$f"; n8n import:${kind} --input="$f"; code=$?; rm -f "$f"; exit $code`;
      return compose(['exec', '-T', 'n8n', 'sh', '-c', script], { input: JSON.stringify(items) });
    },
    publish(ids) {
      return compose(['exec', '-T', 'n8n', 'sh', '-c', ids.map((id) => `n8n publish:workflow --id=${id}`).join(' && ')]);
    },
    restartN8n: async () => compose(['restart', 'n8n', 'runners']),
    stop: async () => compose(['stop']),
    remove: async () => compose(['down', '-v', '--remove-orphans']),
  };
}

// --- ordinary processes ---------------------------------------------------------

function localStack({ project, demo, settings, shellEnv }) {
  const home = path.join(root, '.local', project);
  const data = path.join(home, 'postgres');
  const appDir = path.join(root, '.local', `n8n-${N8N_VERSION}`);
  const n8nBin = path.join(appDir, 'node_modules', 'n8n', 'bin', 'n8n');
  const n8nPort = Number(settings.N8N_PORT || 5679);
  const gatePort = Number(settings.GATE_PORT || 5680);
  const pgPort = Number(settings.POSTGRES_PORT || 55432);
  const mockPort = Number(settings.MOCK_PORT || 5690);
  mkdirSync(home, { recursive: true });

  const pgBin = (name) => {
    const file = windows ? `${name}.exe` : name;
    const folder = settings.PG_BIN || process.env.PG_BIN;
    if (folder) return path.join(folder, file);
    // Debian and Ubuntu keep the server programs out of PATH.
    const debian = '/usr/lib/postgresql';
    const newest = existsSync(debian) ? readdirSync(debian).sort((a, b) => b - a)[0] : undefined;
    return newest ? path.join(debian, newest, 'bin', file) : file;
  };

  const n8nEnv = {
    ...shellEnv,
    ...N8N_SETTINGS,
    N8N_USER_FOLDER: home,
    N8N_PORT: String(n8nPort),
    N8N_LISTEN_ADDRESS: '127.0.0.1',
    N8N_EDITOR_BASE_URL: `http://localhost:${n8nPort}`,
    WEBHOOK_URL: `http://localhost:${gatePort}/`,
    N8N_ENCRYPTION_KEY: settings.N8N_ENCRYPTION_KEY,
    DB_TYPE: 'postgresdb',
    DB_POSTGRESDB_HOST: '127.0.0.1',
    DB_POSTGRESDB_PORT: String(pgPort),
    DB_POSTGRESDB_DATABASE: 'n8n',
    DB_POSTGRESDB_USER: 'n8n',
    DB_POSTGRESDB_PASSWORD: settings.POSTGRES_PASSWORD,
    // Code nodes run in a child process of n8n. Its broker listens on 5679 by default,
    // which is the port of the editor here.
    N8N_RUNNERS_MODE: 'internal',
    N8N_RUNNERS_BROKER_PORT: String(n8nPort + 1000),
  };

  const scripts = {
    n8n: n8nBin,
    gate: path.join(root, 'gate', 'server.mjs'),
    mocks: path.join(root, 'tests', 'mocks', 'server.mjs'),
  };
  const logFile = (name) => path.join(home, `${name}.log`);
  const pidFile = (name) => path.join(home, `${name}.pid`);
  const logTail = (name) => readFileSync(logFile(name), 'utf8').split('\n').slice(-25).join('\n');

  // The id of a process started here, or null. A process id can be reused after a restart
  // of the machine, so the command line has to name the right script as well.
  function runningPid(name) {
    if (!existsSync(pidFile(name))) return null;
    const pid = Number(readFileSync(pidFile(name), 'utf8'));
    if (!Number.isInteger(pid) || pid <= 1) return null;
    const { stdout } = windows
      ? spawnSync('powershell', ['-NoProfile', '-Command', `(Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}').CommandLine`], { encoding: 'utf8' })
      : spawnSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8' });
    // n8n renames its process, so on Linux and macOS its command line is only "n8n start".
    const renamed = name === 'n8n' && stdout?.trim().startsWith('n8n');
    return renamed || stdout?.includes(scripts[name]) ? pid : null;
  }

  async function stopProcess(name) {
    const pid = runningPid(name);
    if (pid && windows) spawnSync('taskkill', ['/PID', String(pid), '/T', '/F']);
    // Only the process itself gets the signal. n8n finishes its active executions first, and
    // for that it needs its task runner, which it stops on its own.
    else if (pid) process.kill(pid, 'SIGTERM');
    // By the id alone: the command line of a process that is shutting down cannot be relied on.
    for (const deadline = Date.now() + 60_000; pid && isAlive(pid); await sleep(300)) {
      if (Date.now() < deadline) continue;
      if (!windows) process.kill(-pid, 'SIGKILL');
      break;
    }
    rmSync(pidFile(name), { force: true });
  }

  const portInUse = (port) =>
    new Promise((resolve) => {
      const socket = net.connect(port, '127.0.0.1');
      socket.once('connect', () => resolve(true) || socket.destroy());
      socket.once('error', () => resolve(false));
    });

  async function startProcess(name, { args = [], env, port, health }) {
    await stopProcess(name);
    if (await portInUse(port)) throw new Error(`Port ${port} is taken by another program. Change it in the env file.`);
    const log = openSync(logFile(name), 'w');
    const child = spawn(process.execPath, [scripts[name], ...args], { cwd: home, env, detached: true, windowsHide: true, stdio: ['ignore', log, log] });
    writeFileSync(pidFile(name), String(child.pid));
    let exited = false;
    child.once('exit', () => (exited = true));
    child.unref();
    for (const deadline = Date.now() + 180_000; Date.now() < deadline && !exited; await sleep(500)) {
      const response = await fetch(`http://127.0.0.1:${port}${health}`).catch(() => null);
      if (response?.ok) return;
    }
    throw new Error(`${name} did not start. The end of ${logFile(name)}:\n${logTail(name)}`);
  }

  const startN8n = () => startProcess('n8n', { args: ['start'], env: n8nEnv, port: n8nPort, health: '/healthz/readiness' });
  const startScript = (name, { port, ...env }) =>
    startProcess(name, { env: { ...shellEnv, ...env, PORT: String(port) }, port, health: '/health' });
  const cli = (args) => run(process.execPath, [n8nBin, ...args], { cwd: home, env: n8nEnv });

  function pgRunning() {
    if (!existsSync(data)) return false;
    const { status, error } = spawnSync(pgBin('pg_ctl'), ['status', '-D', data]);
    if (error) throw new Error(`${pgBin('pg_ctl')} cannot be started (${error.code}). Set PG_BIN in the env file.`);
    return status === 0;
  }

  // A document with secrets is on disk only while the callback runs. Ctrl+C would end this
  // script before it can clean up, unless there is a handler; stop() covers a hard kill.
  const privateFile = path.join(home, 'private.tmp');
  function withPrivateFile(content, callback) {
    const interrupted = () => process.exit(130);
    process.on('SIGINT', interrupted).on('SIGTERM', interrupted);
    try {
      writeFileSync(privateFile, content, { mode: 0o600 });
      return callback(privateFile);
    } finally {
      rmSync(privateFile, { force: true });
      process.off('SIGINT', interrupted).off('SIGTERM', interrupted);
    }
  }

  const psqlCommand = (database) => ({
    file: pgBin('psql'),
    args: ['-h', '127.0.0.1', '-p', String(pgPort), '-U', 'n8n', '-d', database],
    env: { ...shellEnv, PGPASSWORD: settings.POSTGRES_PASSWORD, PGCLIENTENCODING: 'UTF8' },
  });

  async function stop() {
    rmSync(privateFile, { force: true });
    await stopProcess('gate');
    await stopProcess('n8n');
    await stopProcess('mocks');
    if (pgRunning()) run(pgBin('pg_ctl'), ['stop', '-D', data, '-m', 'fast', '-w']);
  }

  return {
    database: { host: '127.0.0.1', port: pgPort },
    mocksUrl: `http://127.0.0.1:${mockPort}`,
    logs: logFile('n8n'),
    async startPostgres() {
      if (!existsSync(path.join(data, 'PG_VERSION'))) {
        withPrivateFile(settings.POSTGRES_PASSWORD, (file) =>
          run(pgBin('initdb'), ['-D', data, '-U', 'n8n', '-E', 'UTF8', '--locale=C', '-A', 'scram-sha-256', `--pwfile=${file}`]),
        );
      }
      if (!pgRunning()) {
        if (await portInUse(pgPort)) throw new Error(`Port ${pgPort} is taken by another program. Change POSTGRES_PORT in the env file.`);
        // The server keeps inherited pipes open, which would block this script.
        const options = `-p ${pgPort} -c listen_addresses=127.0.0.1 -c unix_socket_directories=`;
        run(pgBin('pg_ctl'), ['start', '-D', data, '-l', logFile('postgres'), '-w', '-o', options], { stdio: 'ignore' });
      }
      const { file, args, env } = psqlCommand('postgres');
      const exists = run(file, [...args, '-qtAc', "SELECT 1 FROM pg_database WHERE datname = 'n8n'"], { env }).trim();
      if (!exists) run(file, [...args, '-qc', 'CREATE DATABASE n8n'], { env });
    },
    async startN8n() {
      if (!existsSync(path.join(appDir, 'node_modules', '.package-lock.json'))) {
        console.log(`  Installing n8n ${N8N_VERSION} from npm into .local/ (about 2 GB, several minutes)`);
        mkdirSync(appDir, { recursive: true });
        writeFileSync(path.join(appDir, 'package.json'), '{ "private": true }\n');
        run(`npm install n8n@${N8N_VERSION} --before=${N8N_DEPENDENCIES_BEFORE} --no-audit --no-fund --loglevel=error`, [], { cwd: appDir, shell: true, show: true });
      }
      if (demo) {
        await startScript('mocks', { port: mockPort, HOST: '127.0.0.1' });
      } else {
        await stopProcess('mocks');
      }
      await startN8n();
      await startScript('gate', {
        port: gatePort,
        HOST: settings.GATE_BIND || '127.0.0.1',
        N8N_URL: `http://127.0.0.1:${n8nPort}`,
      });
    },
    restartN8n: startN8n,
    psqlCommand,
    importItems: (kind, items) =>
      withPrivateFile(JSON.stringify(items), (file) => cli([`import:${kind}`, `--input=${file}`])),
    publish: (ids) => ids.map((id) => cli(['publish:workflow', `--id=${id}`])).join(''),
    stop,
    async remove() {
      await stop();
      rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
    },
  };
}
