'use strict';
// This records coordinator observations. It cannot discover an agent's identity.
const fs = require('node:fs');
const crypto = require('node:crypto');
const { parseBody } = require('./agent-check.cjs');
const results = { contributor: 'RESULT_SUBMITTED', qa: 'QA_CONFORM', critic: 'NO_BLOCKING_FINDINGS' };
const check = (ok, message) => { if (!ok) throw Error(message); };
const matches = (value, re) => typeof value === 'string' && re.test(value);

function replay(log) {
  const starts = new Map(), ends = new Map(), sessions = new Set(), runtimes = new Set();
  let last = '', reviewing = false, candidate;
  for (const line of log.split('\n')) {
    let row;
    try { row = JSON.parse(line); } catch { throw Error('Invalid session JSONL'); }
    check(row && JSON.stringify(row) === line, 'Use compact recorder output without duplicate keys');
    const { event, id, kind, runtime, head, session, at, result } = row;
    check(matches(id, /^[a-z0-9][a-z0-9._-]*$/) && matches(head, /^[a-f0-9]{40}$/), 'Invalid actor or SHA');
    check(matches(at, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/) &&
      Number.isFinite(Date.parse(at)) && new Date(at).toISOString() === at &&
      at >= last && Date.parse(at) <= Date.now() + 60000, 'Invalid session time or order');
    last = at;
    if (event === 'start') {
      check(Object.keys(row).length === 7 && typeof kind === 'string' && Object.hasOwn(results, kind), 'Invalid start');
      check(matches(session, /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/) &&
        matches(runtime, /^\/root(?:\/[a-z0-9_]+)*$/), 'Invalid session or runtime');
      check(!starts.has(id) && !sessions.has(session) && !runtimes.has(runtime), 'Actor, session or runtime reused');
      if (kind === 'contributor') {
        check(!reviewing, 'Late contributor');
      } else {
        check(candidate && [...starts.values()].every(s => s.kind !== 'contributor' || ends.has(s.id)),
          'Review before submission');
        check(head === candidate, 'Stale review');
        check(![...starts.values()].some(s => s.kind === kind), 'Duplicate reviewer role');
        reviewing = true;
      }
      starts.set(id, row);
      sessions.add(session);
      runtimes.add(runtime);
    } else {
      const start = starts.get(id);
      check(event === 'finish' && Object.keys(row).length === 6 && start && !ends.has(id) &&
        session === start.session && result === results[start.kind], 'Invalid finish or verdict');
      candidate ??= head;
      check(head === candidate, 'Mixed submission heads');
      ends.set(id, row);
    }
  }
  return { starts, ends, candidate };
}

function record([command, file, id, ...args]) {
  check((command === 'start' && args.length === 3) || (command === 'finish' && args.length === 2),
    'Use start LOG ID KIND RUNTIME HEAD or finish LOG ID RESULT HEAD');
  const lock = file + '.lock';
  fs.mkdirSync(lock, { mode: 0o700 });
  try {
    const fd = fs.openSync(file, fs.constants.O_APPEND | fs.constants.O_CREAT | fs.constants.O_RDWR |
      fs.constants.O_NOFOLLOW, 0o600);
    try {
      const info = fs.fstatSync(fd);
      check(info.isFile() && info.nlink === 1 && !(info.mode & 0o077), 'Use a private regular log (0600)');
      const previous = fs.readFileSync(fd, 'utf8');
      check(!previous || previous.endsWith('\n'), 'Truncated log');
      const at = new Date().toISOString();
      const entry = command === 'start'
        ? { event: command, id, kind: args[0], runtime: args[1], head: args[2], session: crypto.randomUUID(), at }
        : { event: command, id, result: args[0], head: args[1],
            session: replay(previous.slice(0, -1)).starts.get(id)?.session, at };
      const line = JSON.stringify(entry);
      replay(previous + line);
      fs.writeFileSync(fd, line + '\n');
      console.log(line);
    } finally { fs.closeSync(fd); }
  } finally { fs.rmdirSync(lock); }
}

function verify({ body, head }, key) {
  const data = parseBody(body);
  const lines = body.replaceAll('\r\n', '\n').split('\n');
  // Count alternative markers conservatively even inside quotes, lists or comments.
  const markers = lines.filter(line => /(?:`{3}|~{3})[ \t]*agent-sessions(?=\s|$)/i.test(line));
  const signatures = lines.filter(line => /Session-Signature[ \t]*:/i.test(line));
  if (data.mode === 'human') {
    check(!markers.length && !signatures.length, 'Human declarations cannot carry agent sessions');
    return null;
  }
  // parseBody established the first fence. Allow no prose that could hide the next one.
  let index = lines.findIndex(line => /^```[ \t]*$/.test(line)) + 1;
  while (index < lines.length && /^[ \t]*$/.test(lines[index])) index++;
  const end = lines.indexOf('```', index + 1);
  check(markers.length === 1 && lines[index] === '```agent-sessions' && end > index + 1,
    'Place one agent-sessions JSONL block directly after agent-run');
  const log = lines.slice(index + 1, end).join('\n');
  if (key || signatures.length) {
    check(signatures.length === 1 && lines[end + 1] === signatures[0] &&
      /^Session-Signature: [a-zA-Z0-9+/]{86}==$/.test(signatures[0]), 'Invalid or misplaced signature');
    const signature = signatures[0].slice('Session-Signature: '.length);
    const bytes = Buffer.from(signature, 'base64');
    check(bytes.toString('base64') === signature, 'Invalid signature encoding');
    if (key) {
      const pub = crypto.createPublicKey(key);
      check(pub.asymmetricKeyType === 'ed25519' &&
        crypto.verify(null, Buffer.from(log), pub, bytes), 'Invalid coordinator signature');
    }
  }
  const { starts, ends, candidate } = replay(log);
  check(starts.size === ends.size && candidate === head.sha && candidate === data.head, 'Incomplete or stale sessions');
  const contributors = [...starts.values()].filter(s => s.kind === 'contributor');
  check(contributors.length === data.actors.length && data.actors.every(a => starts.get(a.id)?.kind === 'contributor'),
    'Contributor sessions do not match the declaration');
  if (data.actors.some(actor => actor.scope.some(path => !/\.md$/i.test(path)))) {
    check([...starts.values()].some(s => s.kind === 'critic'), 'Missing critical review');
  }
  const qa = [...starts.values()].find(s => s.kind === 'qa');
  check(data.qa.status === 'conform' ? qa && qa.id === data.qa.reviewer : data.qa.status === 'not_required' && !qa,
    'QA session does not match the declaration');
  return log;
}

if (require.main === module) {
  const args = process.argv.slice(2);
  if (args[0] !== '--pr') record(args);
  else {
    const key = process.env.AGENT_SESSION_PUBLIC_KEY;
    const log = verify(JSON.parse(fs.readFileSync(args[1], 'utf8')).pull_request, key);
    if (log !== null) {
      if (!key) console.warn('::warning::No trusted key configured. Coordinator identity is unverified.');
      if (args[2]) fs.writeFileSync(args[2], log + '\n', { flag: 'wx', mode: 0o600 });
      console.log('Session ordering and declared separation verified. SHA256 ' +
        crypto.createHash('sha256').update(log).digest('hex'));
    }
  }
}
module.exports = { verify, replay };
