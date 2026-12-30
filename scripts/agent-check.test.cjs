const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');
const { validate, parseBody } = require('./agent-check.cjs');

const baseline = 'a'.repeat(40);
const head = 'b'.repeat(40);
const branch = 'issue-12/booking';
const owner = 'AGT-LEAD-001';
const actor = { id: 'lead', roleBlob: 'c'.repeat(40), role: owner, scope: ['public/'] };
const qa = { status: 'conform', verdict: 'QA_CONFORM', reviewer: 'auditor', head, evidence: 'node test.js passed' };
const record = { issue: 12, branch, baseline, head, owner, actors: [actor], qa };
const actual = { branch, baseline, head, files: ['public/home.md'], roles: { [owner]: actor.roleBlob } };
const fence = '```';
const block = fence + 'agent-run\n' + JSON.stringify(record) + '\n' + fence;

test('exactly one record and explicit human declaration', () => {
  assert.deepEqual(parseBody('Summary #12\r\n' + block.replaceAll('\n', '\r\n')), record);
  for (const ref of ['(#12)', '[#12](url)', 'Refs:#12', '**#12**']) {
    assert.deepEqual(parseBody(ref + '\n' + block), record);
  }
  for (const ref of ['(#123)', 'issue#12', '_#12', '#12abc', 'other/project#12']) {
    assert.throws(() => parseBody(ref + '\n' + block), /same #issue/);
  }
  for (const bad of ['', block, 'Refs #123\n' + block, block + '\n' + block, block.slice(0, -4)]) {
    assert.throws(() => parseBody(bad));
  }
  assert.equal(validate({ mode: 'human' }, actual), 'human');
  assert.throws(() => validate({ ...record, mode: 'human' }, actual));
});

test('reject ambiguous Markdown declarations, including a second human declaration', () => {
  const human = fence + 'agent-run\n{"mode":"human"}\n' + fence;
  const valid = 'Refs #12\n' + block + '\n';
  assert.deepEqual(parseBody(human), { mode: 'human' });
  assert.deepEqual(parseBody(valid + '~~~text\nnotes\n~~~'), record);
  assert.deepEqual(parseBody(valid + '```agent-runner\nnotes\n```'), record);
  assert.deepEqual(parseBody(valid + '~~~agent-run-example\nnotes\n~~~'), record);
  assert.throws(() => parseBody(valid + '~~~agent-run extra\n{}\n~~~'), /exactly one/);
  assert.deepEqual(parseBody(valid + '```agent-run example```'), record);
  assert.deepEqual(parseBody('> ```agent-run example```\n' + valid), record);
  assert.throws(() => parseBody(valid + '~~~agent-run `metadata`\n{}\n~~~'), /exactly one/);
  assert.throws(() => parseBody(valid + '```agent-run metadata\n{}\n```'), /exactly one/);
  assert.deepEqual(parseBody(valid + 'The opener is ```agent-run followed by JSON.'), record);
  assert.deepEqual(parseBody('> Explain ~~~agent-run here.\n' + valid), record);
  assert.throws(() => parseBody(valid + ' > 1) - > ```` AgEnT-RuN\n{}\n````'), /exactly one/);
  for (const prefix of ['  ```', '~~~', '````', '``` ', '> ```', '- ```', '1. ~~~ ', '> >  ~~~~  ']) {
    const second = prefix + 'agent-run\n{"mode":"human"}\n' + prefix;
    assert.throws(() => parseBody(valid + second), /exactly one/);
    assert.throws(() => parseBody(second + '\n' + human), /exactly one/);
  }
});

test('example fences cannot supply the actual declaration', () => {
  const human = fence + 'agent-run\n{"mode":"human"}\n' + fence;
  for (const outer of ['````', '~~~', '~~~~~']) {
    for (const inner of [human, block]) {
      const wrapped = 'Refs #12\n  ' + outer + 'markdown\n' + inner + '\n' + outer;
      assert.throws(() => parseBody(wrapped), /exactly one/);
    }
    const example = outer + 'text\nhello\n' + outer + outer[0] + '\n';
    assert.deepEqual(parseBody(example + human), { mode: 'human' });
    assert.deepEqual(parseBody(example + 'Refs #12\n' + block), record);
  }
  for (const fakeClose of ['```', '~~~~', '```` more', '    ````']) {
    assert.throws(() => parseBody('````md\n' + fakeClose + '\n' + human + '\n````'), /exactly one/);
  }
});

test('HTML comments and raw HTML examples cannot supply the actual declaration', () => {
  const human = fence + 'agent-run\n{"mode":"human"}\n' + fence;
  for (const [open, close] of [['<!-- example', '-->'], ['notes <!--', '-->'],
    ['<PRE class="example">', '</pre>'], ['<script type="application/json">', '</SCRIPT>'],
    ['<sTyLe>', '</style>'], ['<textarea\nrows="3">', '</textarea>']]) {
    for (const inner of [human, block]) {
      assert.throws(() => parseBody('Refs #12\n' + open + '\n\n' + inner + '\n' + close), /exactly one/);
    }
    assert.deepEqual(parseBody(open + '\n~~~\n' + close + '\n' + human), { mode: 'human' });
    assert.deepEqual(parseBody(open + ' sample ' + close + '\nRefs #12\n' + block), record);
  }
  for (const example of ['Examples: `<!--` and ``<pre>``', '~~~html\n<pre>\n<!--\n~~~', '<prefix>']) {
    assert.deepEqual(parseBody(example + '\n' + human), { mode: 'human' });
  }
  assert.throws(() => parseBody('` <!-- ``\n' + human), /exactly one/);
  assert.throws(() => parseBody('<!-- closed --> <pre>\n' + human), /exactly one/);
  assert.throws(() => parseBody('- Notes\ncontinued <!--\n' + human), /exactly one/);
});

test('list-local examples end on a closing line or a dedent to the declaration', () => {
  const human = fence + 'agent-run\n{"mode":"human"}\n' + fence;
  for (const marker of ['- ', '1. ', '2) ', '10. ']) {
    const indent = ' '.repeat(marker.length);
    for (const outer of ['~~~', '````']) {
      const prefix = marker + 'Notes\n' + indent + outer + 'text\n' + indent + 'sample\n\n';
      assert.deepEqual(parseBody(prefix + human), { mode: 'human' });
      assert.deepEqual(parseBody(prefix + indent + outer + '\n' + human), { mode: 'human' });
      assert.deepEqual(parseBody(marker + outer + 'text\n' + indent + outer + '\n' + human), { mode: 'human' });
      assert.deepEqual(parseBody('Refs #12\n' + prefix + block), record);
      assert.throws(() => parseBody(prefix + outer + 'md\n' + human + '\n' + outer), /exactly one/);
    }
  }
  assert.throws(() => parseBody('1. Notes\n  ~~~text\n' + human + '\n~~~'), /exactly one/);
  assert.throws(() => parseBody(' ~~~text\n- Notes\n' + human + '\n~~~'), /exactly one/);
});

test('only lazy paragraph lines preserve list context across a dedent', () => {
  const declaration = fence + 'agent-run\n{"mode":"human"}\n' + fence;
  for (const [notes, indent] of [['- Notes', '  '], ['1. Notes', '   '], ['- Outer\n  - Notes', '    ']]) {
    const prefix = notes + '\ncontinued paragraph\n\n' + indent + '~~~text\n' + indent + 'sample\n\n';
    assert.deepEqual(parseBody(prefix + declaration), { mode: 'human' });
    assert.deepEqual(parseBody('Refs #12\n' + prefix + block), record);
  }
  for (const marker of ['2.', '7)', '20.']) {
    const prefix = '- Notes\n' + marker + ' item\n\n  ~~~text\n  example\n\n';
    assert.deepEqual(parseBody(prefix + declaration), { mode: 'human' });
  }
  for (const interrupt of ['\nnew paragraph', '# Heading', '1. Separate list', '1) List', '\n2. New list', '> Quote', '---']) {
    const example = '- Notes\n' + interrupt + '\n\n  ~~~text\n' + declaration + '\n~~~';
    assert.throws(() => parseBody(example), /exactly one/);
  }
  assert.throws(() => parseBody('- Notes\n~~~text\n' + declaration + '\n~~~'), /exactly one/);
  assert.throws(() => parseBody('- # Heading\nnew paragraph\n  ~~~text\n' + declaration + '\n~~~'), /exactly one/);
});

test('reject duplicate decoded JSON keys even inside objects in arrays', () => {
  const parse = json => parseBody('Refs #12\n' + fence + 'agent-run\n' + json + '\n' + fence);
  const good = { ...record, actors: [actor, { ...actor, id: 'other' }],
    qa: { ...qa, evidence: 'quoted "key": {} and \\ backslash' } };
  assert.deepEqual(parse(JSON.stringify(good)), good);
  for (const json of ['{"mode":"ai","mode":"human"}',
    '{"qa":{"status":"required","\\u0073tatus":"not_required"}}',
    '{"actors":[{"id":"one","id":"two"}]}',
    '{"items":[{"x":1},{"x":{},"\\u0078":2}]}']) {
    assert.throws(() => parse(json), /Duplicate JSON key/);
  }
});

test('QA status must carry only the fields for its own decision', () => {
  const plan = { ...record, qa: { status: 'required' } };
  delete plan.head;
  validate(plan, actual, true);
  for (const extra of [{ head: baseline }, { evidence: 'old' }, { reviewer: 'auditor' }, { other: false }]) {
    assert.throws(() => validate({ ...plan, qa: { ...plan.qa, ...extra } }, actual, true));
    const exempt = { status: 'not_required', reason: 'copy only', ...extra };
    assert.throws(() => validate({ ...plan, qa: exempt }, actual, true));
    assert.throws(() => validate({ ...record, qa: exempt }, actual));
  }
  assert.throws(() => validate({ ...record, qa: { ...qa, reason: 'not required' } }, actual));
});

test('record matches actual branch, files, contributor definitions and QA', () => {
  validate(record, actual);
  const optional = { status: 'not_required', reason: 'copy only' };
  validate({ ...record, qa: optional }, actual);
  for (const edit of [
    { issue: 0 }, { branch: 'main' }, { baseline: head }, { head: baseline },
    { owner: 'AGT-DATA-001' }, { actors: [] }, { actors: [actor, actor] },
    { actors: [{ ...actor, role: 'AGT-OTHER' }], owner: 'AGT-OTHER' },
    { actors: [{ ...actor, roleBlob: undefined }] },
    { actors: [{ ...actor, roleBlob: baseline }] },
    { actors: [{ ...actor, scope: ['public'] }] },
    { actors: [{ ...actor, scope: ['public/', 'public/home.md'] }] },
    { actors: [{ ...actor, scope: ['../'] }] },
    { qa: { status: 'required' } }, { qa: { status: 'not_required' } },
    { qa: { ...qa, reviewer: actor.id } }, { qa: { ...qa, head: baseline } },
    { qa: { ...qa, evidence: '' } }
  ]) assert.throws(() => validate({ ...record, ...edit }, actual), JSON.stringify(edit));
  for (const evidence of ['pending', 'N/A', 'none', ' TODO ']) {
    assert.throws(() => validate({ ...record, qa: { ...qa, evidence } }, actual));
  }
  assert.throws(() => validate(record, { ...actual, files: ['public/home.md', 'outside'] }));
  const backend = { id: 'data', roleBlob: 'd'.repeat(40), role: 'AGT-DATA-001', scope: ['server/'] };
  const split = { ...record, actors: [actor, backend] };
  const change = { ...actual, roles: { ...actual.roles, [backend.role]: backend.roleBlob }, files: [...actual.files, 'server/payment.js'] };
  validate(split, change);
  assert.throws(() => validate({ ...split, actors: [actor, { ...backend, role: [backend.role] }] }, change));
  assert.throws(() => validate({ ...split, qa: optional }, change));
  assert.throws(() => validate({ ...split, qa: { ...qa, reviewer: backend.id } }, change));
});

test('partial checks, role-shaped IDs and early verdicts cannot certify a candidate', () => {
  const partial = { status: 'conform', reviewer: 'auditor', head, evidence: 'partial tests only' };
  assert.throws(() => validate({ ...record, qa: partial }, actual));
  assert.throws(() => validate({ ...record, qa: { ...qa, verdict: 'partial' } }, actual));
  assert.throws(() => validate({ ...record, qa: { ...qa, reviewer: 'agt-qa-001' } }, actual));
  assert.throws(() => validate({ ...record, actors: [{ ...actor, id: 'agt-lead-001' }] }, actual));
  const plan = { ...record, qa: { status: 'required', verdict: 'QA_CONFORM' } };
  delete plan.head;
  assert.throws(() => validate(plan, actual, true));
  assert.throws(() => validate({ ...record, qa: {
    status: 'not_required', reason: 'copy only', verdict: 'QA_CONFORM'
  } }, actual));
});

test('owner-request records are limited to specific governance documents', () => {
  const docs = { ...record, issue: 'owner-request', actors: [{ ...actor, scope: ['AGENTS.md'] }] };
  const docChange = { ...actual, files: ['AGENTS.md'] };
  validate(docs, docChange);
  const plan = { ...docs, qa: { status: 'required' } };
  delete plan.head;
  validate(plan, { ...actual, files: [] }, true);
  assert.throws(() => validate({ ...plan, actors: [actor] }, { ...actual, files: [] }, true));
  assert.throws(() => validate({ ...docs, actors: [{ ...actor, scope: ['AGENTS.md', 'server/'] }] }, docChange));
  assert.throws(() => validate({ ...docs, actors: [actor] }, actual));
  assert.throws(() => validate(docs, actual));
});

test('critical reviewer definition is a governance document, never an implementation role', () => {
  const file = 'agents/AGT-CRIT-001-CRITICAL-REVIEWER.md';
  const reviewer = { id: 'critic', role: 'AGT-CRIT-001', roleBlob: 'd'.repeat(40), scope: [file] };
  const change = { ...actual, roles: { ...actual.roles, [reviewer.role]: reviewer.roleBlob }, files: [file] };
  const docs = { ...record, issue: 'owner-request', actors: [{ ...actor, scope: [file] }] };
  validate(docs, change);
  assert.throws(() => validate({ ...docs, owner: reviewer.role, actors: [reviewer] }, change), /role definition/);
  assert.throws(() => validate({ ...record, actors: [actor, reviewer] }, change), /role definition/);
});

test('preflight considers sensitive descendants while PRs check actual paths', () => {
  const optional = { status: 'not_required', reason: 'documentation only' };
  const prepare = (path, qa = optional) => validate({
    issue: 12, branch, baseline, owner, actors: [{ ...actor, scope: [path] }], qa
  }, { ...actual, files: [] }, true);
  for (const path of ['.github/', '.GitHub/workflows/', 'scripts/', 'public/', 'server/',
    'Server/routes/nested/', 'public/js/', 'public/images/', 'public/features/nested/', '.github/workflows/test.yml', 'scripts/agent-check.cjs',
    'PUBLIC/LOGIN.html', 'server/routes/payments.js', 'server/index.js']) {
    assert.throws(() => prepare(path), /Sensitive changes/);
    prepare(path, { status: 'required' });
  }
  for (const path of ['docs/', '.github/notes/', 'public/images/booking.png', 'public/style.css', 'public/help.md', 'public/booking.jpg',
    'scripts/format.js', 'server/notes.md']) prepare(path);
  for (const file of ['public/images/booking.png', 'public/style.css', 'public/help.md']) {
    validate({ ...record, actors: [{ ...actor, scope: [file] }], qa: optional }, { ...actual, files: [file] });
  }
  const github = { ...record, actors: [{ ...actor, scope: ['.github/'] }], qa: optional };
  validate(github, { ...actual, files: ['.github/notes.md'] });
  assert.throws(() => validate(github, { ...actual, files: ['.github/workflows/test.yml'] }),
    /Sensitive changes/);
});

test('deployment controls and sensitive modules require QA in both plans and actual changes', () => {
  const optional = { status: 'not_required', reason: 'copy only' };
  for (const file of ['server/confirmed-booking.js', 'server/db-promises.js', 'server/pricing-settings.js',
    'server/services/pricing-service.js', 'server/routes/admin-routes.js', 'server/new.cjs',
    'public/index.html', 'public/measurement.js', 'public/help.html', 'public/assets/NEW.HTM',
    'public/js/new.mjs', 'public/modules/app.cjs', 'public/new.ts', 'public/ui/widget.tsx',
    'public/booking.js', 'public/images/booking.js', 'public/tax-settings.html', 'public/js/checkout.mjs', 'public/admin/index.html',
    'public/features/authentication.ts', 'public/Payment/Form.tsx', 'public/pricing/main.js',
    'public/modules/price.js', 'public/js/stripe.cjs', 'public/success.html', 'public/cancel.html',
    'server/services/new.mjs', 'Server/NEW.TS', 'netlify.toml', 'render.yaml', 'NETLIFY.TOML', 'Render.Yaml']) {
    const change = { ...actual, files: [file] };
    const submission = { ...record, actors: [{ ...actor, scope: [file] }], qa: optional };
    const plan = { ...submission };
    delete plan.head;
    assert.throws(() => validate(plan, change, true), /Sensitive changes/);
    assert.throws(() => validate(submission, change), /Sensitive changes/);
    validate({ ...plan, qa: { status: 'required' } }, change, true);
    validate({ ...submission, qa }, change);
  }
  validate({ ...record, actors: [{ ...actor, scope: ['server/'] }], qa: optional },
    { ...actual, files: ['server/notes.md'] });
});

test('CLI preflight, actual Git rename, role lookup and stale QA', (t) => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-check-'));
  t.after(() => fs.rmSync(cwd, { recursive: true, force: true }));
  const run = (bin, ...args) => execFileSync(bin, args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();
  const git = (...args) => run('git', ...args);
  const cli = (...args) => run(process.execPath, require.resolve('./agent-check.cjs'), ...args);
  const write = (file, data) => fs.writeFileSync(path.join(cwd, file), data);
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Fixture');
  git('config', 'user.email', 'fixture@example.invalid');
  fs.mkdirSync(path.join(cwd, 'agents'));
  write('agents/AGT-LEAD-001-LEAD-INTEGRATOR.md', '---\nagent_id: AGT-LEAD-001\nstatus: ACTIVE\n---\n');
  write('old.txt', 'rename fixture');
  git('add', '.');
  git('commit', '-qm', 'base');
  const base = git('rev-parse', 'HEAD');
  git('update-ref', 'refs/remotes/origin/main', base);
  git('switch', '-qc', branch);
  const contributor = { ...actor, roleBlob: git('rev-parse', 'HEAD:agents/AGT-LEAD-001-LEAD-INTEGRATOR.md') };
  const plan = { ...record, baseline: base, actors: [{ ...contributor, scope: ['old.txt', 'new.txt'] }],
    qa: { status: 'required' } };
  delete plan.head;
  write('.git/plan', JSON.stringify(plan));
  write('.git/duplicate', JSON.stringify(plan).replace('"id":', '"\\u0069d":"other","id":'));
  assert.throws(() => cli('--preflight', '.git/duplicate'), /Duplicate JSON key/);
  write('.git/stale', JSON.stringify({ ...plan, qa: { status: 'required', evidence: 'old' } }));
  assert.throws(() => cli('--preflight', '.git/stale'), /QA fields/);
  write('.git/pricing', JSON.stringify({ ...plan, actors: [{ ...contributor, scope: ['server/pricing-settings.js'] }],
    qa: { status: 'not_required', reason: 'copy only' } }));
  assert.throws(() => cli('--preflight', '.git/pricing'), /Sensitive changes/);
  write('.git/false-claim', JSON.stringify({ ...plan, qa }));
  assert.throws(() => cli('--preflight', '.git/false-claim'));
  write('.git/old-role', JSON.stringify({ ...plan, actors: [actor] }));
  assert.throws(() => cli('--preflight', '.git/old-role'), /roleBlob/);
  const broad = { ...plan, actors: [{ ...contributor, scope: ['.github/'] }] };
  write('.git/broad', JSON.stringify({ ...broad, qa: { status: 'not_required', reason: 'docs' } }));
  assert.throws(() => cli('--preflight', '.git/broad'), /Sensitive changes/);
  write('.git/broad', JSON.stringify(broad));
  cli('--preflight', '.git/broad');
  cli('--preflight', '.git/plan');
  git('mv', 'old.txt', 'new.txt');
  assert.throws(() => cli('--preflight', '.git/plan'));
  git('commit', '-qm', 'rename');
  let sha = git('rev-parse', 'HEAD');
  function check(edits) {
    const data = { ...plan, head: sha, qa: { ...qa, head: sha }, ...edits };
    write('.git/event', JSON.stringify({ pull_request: {
      base: { sha: base, ref: 'main' }, head: { sha, ref: branch },
      body: 'Refs #12\n' + fence + 'agent-run\n' + JSON.stringify(data) + '\n' + fence
    } }));
    cli('--pr', '.git/event');
  }
  check({});
  assert.throws(() => check({ actors: [{ ...contributor, scope: ['new.txt'] }] }));
  assert.throws(() => check({ qa }));
  write('agents/AGT-LEAD-001-LEAD-INTEGRATOR.md', '---\nagent_id: WRONG\nstatus: ACTIVE\n---\n');
  git('commit', '-qam', 'replace role');
  sha = git('rev-parse', 'HEAD');
  assert.throws(() => check({ actors: [{ ...contributor, scope: ['old.txt', 'new.txt', 'agents/'] }] }),
    /drops or replaces/);
});
