const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { verify, replay } = require('./agent-sessions.cjs');

const head = 'a'.repeat(40);
const run = { issue: 96, head, actors: [{ id: 'dev', scope: ['scripts/'] }],
  qa: { status: 'conform', reviewer: 'audit' } };
const jsonl = rows => rows.map(row => JSON.stringify(row)).join('\n');
const pr = (rows, data = run) => ({ head: { sha: head }, body:
  ['```agent-run', JSON.stringify(data), '```', '', '```agent-sessions', jsonl(rows), '```', 'Refs #96'].join('\n') });
function example() {
  const at = '2026-01-01T10:00:00.000Z';
  return [['dev', 'contributor', 'RESULT_SUBMITTED'], ['audit', 'qa', 'QA_CONFORM'],
    ['crit', 'critic', 'NO_BLOCKING_FINDINGS']].flatMap(([id, kind, result]) => {
    const session = crypto.randomUUID();
    return [{ event: 'start', id, kind, runtime: '/root/' + id, head, session, at },
      { event: 'finish', id, result, head, session, at }];
  });
}

test('replays a private CLI log and archives exactly its validated bytes', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sessions-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const cli = (...args) => execFileSync(process.execPath, [require.resolve('./agent-sessions.cjs'), ...args],
    { cwd: dir, stdio: 'pipe', env: { ...process.env, AGENT_SESSION_PUBLIC_KEY: '' } });
  for (const row of example()) {
    if (row.event === 'start') cli('start', 'log', row.id, row.kind, row.runtime, row.kind === 'contributor' ? 'b'.repeat(40) : head);
    else cli('finish', 'log', row.id, row.result, head);
  }
  const log = path.join(dir, 'log');
  assert.equal(fs.statSync(log).mode & 0o077, 0);
  const bytes = fs.readFileSync(log, 'utf8');
  assert.throws(() => cli('finish', 'log', 'crit', 'QA_CONFORM', head));
  assert.equal(fs.readFileSync(log, 'utf8'), bytes);
  fs.writeFileSync(path.join(dir, 'event'), JSON.stringify({ pull_request: pr(bytes.trim().split('\n').map(JSON.parse)) }));
  cli('--pr', 'event', 'archive');
  assert.equal(fs.readFileSync(path.join(dir, 'archive'), 'utf8'), bytes);
});

test('rejects reused identities, stale heads, invalid lifecycle, wrong coverage and duplicate keys', () => {
  const rows = example();
  assert.equal(verify(pr(rows)), jsonl(rows));
  for (const mutate of [
    r => r[2].runtime = r[0].runtime, r => r[2].session = r[0].session,
    r => r[2].head = 'b'.repeat(40), r => r[3].result = 'RESULT_SUBMITTED',
    r => r[1].at = '2025-01-01T10:00:00.000Z', r => r[5].head = 'b'.repeat(40),
    r => r.splice(1, 0, r.splice(2, 1)[0]), r => r.pop(), r => r.splice(4),
    r => r.splice(2, 2), r => r.push(r[5]), r => r[3].session = r[0].session
  ]) {
    const copy = example();
    mutate(copy);
    assert.throws(() => verify(pr(copy)));
  }
  assert.throws(() => verify(pr(rows, { ...run, actors: [{ id: 'other', scope: [] }] })));
  assert.throws(() => verify(pr(rows, { ...run, qa: { ...run.qa, reviewer: 'dev' } })));
  assert.throws(() => replay(jsonl(rows).replace('{"event"', '{"event":"finish","event"')));
  const duplicate = pr(rows);
  duplicate.body += '\n```agent-sessions\n```';
  assert.throws(() => verify(duplicate));
});

test('preserves human and risk-based exemptions', () => {
  assert.equal(verify({ body: '```agent-run\n{"mode":"human"}\n```' }), null);
  const rows = example().slice(0, 2);
  const docs = { ...run, actors: [{ id: 'dev', scope: ['AGENTS.md'] }], qa: { status: 'not_required' } };
  assert.equal(verify(pr(rows, docs)), jsonl(rows));
  assert.throws(() => verify(pr(rows, { ...docs, actors: run.actors })), /critical/);
});

test('configured Ed25519 keys require one matching signature over normalized LF bytes', () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  const key = publicKey.export({ type: 'spki', format: 'pem' });
  const rows = example(), event = pr(rows);
  assert.throws(() => verify(event, key), /signature/);
  const signature = crypto.sign(null, Buffer.from(jsonl(rows)), privateKey).toString('base64');
  event.body = event.body.replace('Refs #96', 'Session-Signature: ' + signature + '\nRefs #96').replaceAll('\n', '\r\n');
  assert.equal(verify(event, key), jsonl(rows));
  assert.throws(() => verify({ ...event, body: event.body.replace('/root/dev', '/root/other') }, key), /signature/);
  assert.throws(() => verify({ ...event, body: event.body + '\nSession-Signature: ' + signature }, key), /signature/);
});

test('keep sessions visible and unambiguous directly after the declaration', () => {
  const event = pr(example());
  const human = '```agent-run\n{"mode":"human"}\n```\n';
  const marker = '```agent-sessions';
  const sign = 'Session-Signature: ' + Buffer.alloc(64).toString('base64');
  for (const extra of [marker, '~~~agent-sessions', '> ```agent-sessions', '1. ~~~~ agent-sessions', '> ' + sign]) {
    assert.throws(() => verify({ ...event, body: event.body + '\n' + extra }));
    assert.throws(() => verify({ body: human + extra }));
  }
  for (const prefix of ['<!--\n', 'prose\n', '  ', '> ', '~~~\n']) {
    assert.throws(() => verify({ ...event, body: event.body.replace(marker, prefix + marker) }));
  }
  const exampleFence = '\n```agent-sessions-example\nexample\n```';
  assert.equal(verify({ ...event, body: event.body + exampleFence }), verify(event));
  assert.equal(verify({ body: human + exampleFence }), null);
  const signed = event.body.replace('Refs #96', sign + '\nRefs #96');
  assert.equal(verify({ ...event, body: signed }), verify(event));
  assert.throws(() => verify({ ...event, body: signed + '\n' + sign }));
  assert.throws(() => verify({ ...event, body: signed.replace(sign, '\n' + sign) }));
  assert.throws(() => verify({ ...event, body: signed.replace(sign, 'Session-Signature: short') }));
});
