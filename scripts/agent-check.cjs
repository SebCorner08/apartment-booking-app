// Evidence consistency only. A declaration cannot prove who acted or what they read.
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const definitions = {
  'AGT-LEAD-001': 'agents/AGT-LEAD-001-LEAD-INTEGRATOR.md',
  'AGT-DATA-001': 'agents/AGT-DATA-001-DATABASE-PAYMENTS.md',
  'AGT-QA-001': 'agents/AGT-QA-001-TESTING-ARCHITECTURE.md'
};
const governance = new Set([
  'AGENTS.md', 'BUILD_VERIFICATION.md', 'DEVELOPMENT_PROCESS.md', ...Object.values(definitions),
  'agents/AGT-CRIT-001-CRITICAL-REVIEWER.md',
  '.github/AI_ISSUE_GUARD.md', '.github/copilot-instructions.md', '.github/PULL_REQUEST_TEMPLATE.md'
]);
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trimEnd();
const requireOk = (condition, message) => { if (!condition) throw Error(message); };
const text = s => typeof s === 'string' && s.trim().length > 0;
const id = s => text(s) && !/^agt[-_.]/i.test(s) && /^[a-z0-9][a-z0-9._-]*$/.test(s);
const includes = (scope, file) => scope.endsWith('/') ? file.startsWith(scope) : file === scope;
const riskPrefixes = [
  '.github/workflows/', 'scripts/agent-check', 'server/index.js'
];
function sensitive(path) {
  const name = path.toLowerCase();
  if (name === 'netlify.toml' || name === 'render.yaml') return true;
  // Only plans use trailing slashes. Check both descendants and ancestors of protected prefixes.
  const directory = name.endsWith('/');
  if (riskPrefixes.some(prefix => name.startsWith(prefix) || (directory && prefix.startsWith(name)))) return true;
  // Any page or module can contain booking controls or handle guest data.
  if (name.startsWith('public/')) return directory || /\.(?:[cm]?[jt]sx?|html?)$/.test(name);
  // Protect new executable modules even if their names do not describe the risk.
  return name.startsWith('server/') && (directory || /\.[cm]?[jt]sx?$/.test(name) ||
    /payment|stripe|database|migrat|auth|session/.test(name));
}

function parseUniqueJSON(source) {
  // JSON.parse checks syntax but silently retains the last duplicate value.
  // Scan complete strings so escaped quotes and braces inside values stay inert.
  const value = JSON.parse(source);
  const objects = [];
  for (const [token] of source.matchAll(/"(?:[^"\\]|\\.)*"\s*:?|[{}]/g)) {
    if (token === '{') objects.push(new Set());
    else if (token === '}') objects.pop();
    else if (token.endsWith(':')) {
      const key = JSON.parse(token.slice(0, -1));
      const keys = objects.at(-1);
      requireOk(!keys.has(key), 'Duplicate JSON key');
      keys.add(key);
    }
  }
  return value;
}

// A dedented line can continue a list paragraph, but not after a blank
// line or when a new block (heading, fence, list, quote or rule) begins.
function paragraphText(line) {
  const value = line.trim();
  return value && !/^(?:#{1,6}(?:\s|$)|>|<|`{3,}|~{3,}|(?:[-+*]|0{0,8}1[.)])(?:\s|$))/.test(value) &&
    !/^(?:=+|(?:-\s*){3,}|(?:_\s*){3,}|(?:\*\s*){3,})$/.test(value);
}

// Raw HTML can hide a declaration even across blank lines. Ignore literal
// examples in inline code and ignore Markdown while inside a raw block.
function htmlContext(line, context = '') {
  const tokens = /`+|<!--|-->|<\/?(pre|script|style|textarea)(?=[\s>]|$)/gi;
  // Only backtick runs of the same length can delimit inline code.
  const nextRun = new Map();
  const ends = new Map();
  for (const run of [...line.matchAll(/`+/g)].reverse()) {
    ends.set(run.index, nextRun.get(run[0]));
    nextRun.set(run[0], run.index + run[0].length);
  }
  let skipUntil = 0;
  for (const match of line.matchAll(tokens)) {
    if (match.index < skipUntil) continue;
    const token = match[0].toLowerCase();
    if (context) {
      if (token === context && (token === '-->' || /^\s*>/.test(line.slice(match.index + token.length)))) context = '';
    } else if (token[0] === '`') {
      skipUntil = ends.get(match.index) ?? 0;
    } else if (token === '<!--') context = '-->';
    else if (match[1] && token[1] !== '/') context = '</' + match[1].toLowerCase();
  }
  return context;
}

// The declaration must start outside any earlier Markdown example. A valid
// closing line uses the same character at least as many times, with no info.
function insideExample(prefix) {
  let outer = '';
  let html = '';
  let paragraph = false;
  const indents = [0];
  for (const raw of prefix.split(/\r\n?|\n/)) {
    if (!raw.trim()) {
      paragraph = false;
      continue;
    }
    if (html) {
      html = htmlContext(raw, html);
      paragraph = false;
      continue;
    }
    const indent = raw.match(/^ */)[0].length;
    if (paragraph && indent < indents.at(-1) && paragraphText(raw)) {
      html = htmlContext(raw);
      continue;
    }
    paragraph = false;
    while (indent < indents.at(-1)) {
      indents.pop();
      outer = '';
    }
    let line = raw.slice(indents.at(-1));
    if (outer) {
      const close = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line);
      if (close && close[1].startsWith(outer)) outer = '';
      continue;
    }
    const list = /^ {0,3}(?:[-+*]|\d{1,9}[.)]) {1,4}(?=\S)/.exec(line);
    if (list) {
      indents.push(indents.at(-1) + list[0].length);
      line = line.slice(list[0].length);
    }
    const open = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (open && (open[1][0] === '~' || !open[2].includes('`'))) outer = open[1];
    else {
      html = htmlContext(line);
      paragraph = indents.length > 1 && !/^ {4}/.test(line) && paragraphText(line);
    }
  }
  // The canonical declaration is in column zero, outside every list item.
  return Boolean(html) || (Boolean(outer) && indents.length === 1);
}

function parseBody(body) {
  const blocks = [...body.matchAll(/^```agent-run[ \t]*\r?\n([\s\S]*?)^```[ \t]*\r?$/gm)];
  // Require the canonical opener and reject other declarations even in lists or quotes.
  // Backtick fence info cannot contain another backtick on that line. Tilde fences allow it.
  const markers = body.match(/^[ \t]*(?:(?:>|(?:[-+*]|\d{1,9}[.)]|\[[ x]\])(?=[ \t]))[ \t]*)*(?:`{3,}(?=[^`\r\n]*$)|~{3,})[ \t]*agent-run(?=\s|$)/gim);
  requireOk(blocks.length === 1 && markers?.length === 1 && !insideExample(body.slice(0, blocks[0].index)),
    'Include exactly one fenced agent-run JSON block');
  const data = parseUniqueJSON(blocks[0][1]);
  if (Number.isSafeInteger(data.issue)) {
    const prose = body.slice(0, blocks[0].index) + body.slice(blocks[0].index + blocks[0][0].length);
    const references = prose.matchAll(/(?:^|[\s([{,;:!?"'“‘*])#(\d+)(?![\p{L}\p{N}_])/gu);
    requireOk([...references].some(match => match[1] === String(data.issue)), 'Reference the same #issue outside the block');
  }
  return data;
}

function validate(data, actual, preflight = false) {
  if (data.mode === 'human') {
    requireOk(!preflight && Object.keys(data).length === 1, 'Human declaration must stand alone on a PR');
    return 'human';
  }
  const docsOnly = data.issue === 'owner-request';
  requireOk(docsOnly || (Number.isSafeInteger(data.issue) && data.issue > 0),
    'Expected a positive issue number or a governance-only owner-request');
  requireOk(data.branch === actual.branch && data.branch && data.branch !== 'main', 'Wrong issue branch');
  requireOk(data.baseline === actual.baseline, 'Baseline must equal the Git merge base');
  requireOk(preflight ? !('head' in data) : data.head === actual.head, 'Missing, unexpected or stale head');
  const { actors, owner, qa } = data;
  requireOk(Array.isArray(actors) && actors.filter(a => a.role === owner).length === 1,
    'Declare a single implementation owner by role');
  const ids = new Set();
  const scopes = [];
  for (const actor of actors) {
    requireOk(id(actor.id) && !ids.has(actor.id), 'Provide unique lowercase actor IDs');
    ids.add(actor.id);
    requireOk(typeof actor.role === 'string' && Object.hasOwn(definitions, actor.role) &&
      Object.hasOwn(actual.roles, actor.role), 'Unknown or inactive implementation role definition');
    requireOk(typeof actor.roleBlob === 'string' && /^[a-f0-9]{40}$/.test(actor.roleBlob) &&
      actor.roleBlob === actual.roles[actor.role], 'Missing or stale baseline roleBlob');
    requireOk(Array.isArray(actor.scope) && actor.scope.length, 'Each contributor needs a scope');
    for (const path of actor.scope) {
      requireOk(text(path) && !/[\\*?\x00-\x1f]/.test(path) &&
        !path.replace(/\/$/, '').split('/').some(s => !s || s === '.' || s === '..'), 'Invalid scope path');
      requireOk(!scopes.some(s => includes(s, path) || includes(path, s)), 'Overlapping scopes');
      scopes.push(path);
    }
  }
  if (docsOnly) {
    requireOk([...scopes, ...actual.files].every(path => governance.has(path)),
      'owner-request only covers exact governance document paths');
  }
  requireOk(actual.files.every(f => scopes.some(s => includes(s, f))), 'Changed file outside declared scope');
  const qaFields = {
    required: ['status'],
    not_required: ['status', 'reason'],
    conform: ['status', 'verdict', 'reviewer', 'head', 'evidence']
  };
  requireOk(typeof qa?.status === 'string' && Object.hasOwn(qaFields, qa.status),
    'Unknown QA status');
  const expected = qaFields[qa.status];
  requireOk(Object.keys(qa).length === expected.length && expected.every(k => Object.hasOwn(qa, k)),
    'QA fields must match the declared status exactly');
  if (qa.status === 'not_required') {
    requireOk(text(qa.reason) && !(preflight ? scopes : actual.files).some(sensitive),
      'State the QA rationale. Sensitive changes require independent review');
  } else if (preflight) {
    requireOk(qa?.status === 'required', 'Plan QA before work. Do not claim conformance');
  } else {
    requireOk(qa.status === 'conform' && qa.verdict === 'QA_CONFORM', 'Independent QA still pending');
    requireOk(id(qa.reviewer) && !ids.has(qa.reviewer), 'QA must be separate from every contributor');
    requireOk(qa.head === actual.head && text(qa.evidence) &&
      !/^(?:pending|n\/a|none|todo)$/i.test(qa.evidence.trim()), 'Missing evidence or stale QA head');
  }
  return 'agent';
}

function roleBlobs(sha) {
  return Object.fromEntries(Object.entries(definitions).filter(([role, file]) => {
    if (!git('ls-tree', sha, '--', file).startsWith('100644 blob ')) return false;
    const metadata = git('show', sha + ':' + file).split(/^---\r?$/m)[1]?.split(/\r?\n/) || [];
    return metadata.includes('agent_id: ' + role) && metadata.includes('status: ACTIVE');
  }).map(([role, file]) => [role, git('rev-parse', sha + ':' + file)]));
}

function main(mode, file) {
  requireOk(['--preflight', '--pr'].includes(mode) && file, 'Use --preflight plan.json or --pr event.json');
  const input = parseUniqueJSON(fs.readFileSync(file, 'utf8'));
  const preflight = mode === '--preflight';
  const pr = input.pull_request;
  const branch = preflight ? git('branch', '--show-current') : pr.head.ref;
  const head = preflight ? git('rev-parse', 'HEAD') : pr.head.sha;
  const base = preflight ? git('rev-parse', 'origin/main') : pr.base.sha;
  requireOk([head, base].every(s => /^[0-9a-f]{40}$/.test(s)), 'Full Git SHAs required');
  const baseline = git('merge-base', base, head);
  if (preflight) {
    requireOk(head === baseline && !git('status', '--porcelain'), 'Start from a clean issue branch at baseline');
  } else requireOk(pr.base.ref === 'main', 'Expected main as the target');
  const roles = roleBlobs(baseline);
  const current = roleBlobs(head);
  requireOk(Object.keys(roles).every(role => Object.hasOwn(current, role)), 'Candidate drops or replaces a role definition');
  // Treat renames as delete + add so that both paths require authorization.
  const files = git('diff', '--name-only', '--no-renames', '-z', baseline, head, '--').split('\0').filter(Boolean);
  const result = validate(preflight ? input : parseBody(pr.body || ''), { branch, baseline, head, files, roles }, preflight);
  console.log(result === 'human'
    ? '::warning::Human-only declaration requires separate human confirmation. AI records were not checked.'
    : 'Agent declaration matches Git evidence. Identity, reading and approvals require separate verification.');
}

module.exports = { validate, parseBody };
if (require.main === module) main(...process.argv.slice(2));
