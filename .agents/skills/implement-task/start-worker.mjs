#!/usr/bin/env node
// Builds a worker spec from worker-briefs.md and starts the worker with Orca, in one command.
// Run it from the integration worktree; its branch is the integration branch and names the topic.
// Usage: start-worker.mjs <role> [--task N] [--round K] [--slot N] [--terminal <handle>]
//          [--retain <dispatch_id>] [--ui] [--base-moved] [--doc product|architecture]
//          [--set field=<text> | --set field=@<file>]... [--dry-run] [-- <extra worker-start flags>]
// Roles: product-writer, architecture-writer, writer-round, writer-close, gate-product,
//        gate-design, solo, implementer, reviewer, fix-round, verifier, documentation, ci-fixer.
// It prints the dispatch id, terminal handle and workspace, and appends them to <state dir>/workers.log.
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const OPUS = 'claude-opus-5-6';
const SONNET = 'claude-sonnet-5-6';
const CODE_COMMON = ['common-context', 'common-constraints', 'common-questions', 'common-test-isolation'];
// The compaction window is a setting per model and worktree (worktree-claude-settings.json), and the writers share both
// with the coordinator. A writer holds a whole draft, so it gets a larger window through the environment of its own terminal.
const WRITER_COMPACT_WINDOW = 400000;
const DOCUMENT_COMMON = ['common-context', 'common-constraints-documents'];

// place: where the worker runs. integration = the integration worktree, child = a new child worktree,
// task = the existing worktree of the task, terminal = the terminal of a worker that already ran.
const ROLES = {
  'product-writer': { brief: 'product-writer', common: DOCUMENT_COMMON, model: OPUS, place: 'integration', compactWindow: WRITER_COMPACT_WINDOW },
  'architecture-writer': { brief: 'architecture-writer', common: DOCUMENT_COMMON, model: OPUS, place: 'integration', compactWindow: WRITER_COMPACT_WINDOW },
  'writer-round': { brief: 'writer-round', common: [], place: 'terminal', needsRound: true },
  'writer-close': { brief: 'writer-close', common: [], place: 'terminal', needsDoc: true },
  'gate-product': { gate: 'product', role: 'product and UX/UI', slug: 'product', model: OPUS },
  'gate-design': { gate: 'architecture', role: 'design and performance', slug: 'design', model: OPUS },
  solo: { brief: 'solo', common: CODE_COMMON, model: OPUS, place: 'integration', needsSlot: true },
  implementer: { brief: 'implementer', common: CODE_COMMON, model: SONNET, place: 'child', needsTask: true, defaults: { merged: 'nothing', parallel: 'none' } },
  reviewer: { brief: 'reviewer', common: CODE_COMMON, model: OPUS, place: 'task', needsTask: true, defaults: { notes: 'none declared' } },
  'fix-round': { brief: 'fix-round', common: [], place: 'terminal', needsTask: true, needsRound: true },
  verifier: { brief: 'verifier', common: CODE_COMMON, model: SONNET, place: 'integration', needsSlot: true },
  documentation: { brief: 'documentation', common: DOCUMENT_COMMON, model: SONNET, place: 'integration' },
  'ci-fixer': { brief: 'ci-fixer', common: CODE_COMMON, model: SONNET, place: 'child', needsSlot: true },
};
for (const role of Object.values(ROLES)) {
  if (!role.gate) continue;
  Object.assign(role, { brief: 'gate-reviewer', common: DOCUMENT_COMMON, place: 'integration' });
}

const GATES = {
  product: { draft: (topic) => `docs/drafts/${topic}.md`, guide: '.agents/skills/product/product-guide.md', buildsOn: () => '', skill: 'Product' },
  architecture: { draft: (topic) => `docs/drafts/${topic}-technical.md`, guide: 'the Architecture skill and its guide', buildsOn: (topic) => `, docs/drafts/${topic}.md`, skill: 'Architecture' },
};

function fail(message) {
  console.error(`start-worker: ${message}`);
  process.exit(1);
}

function run(command, args, options = {}) {
  return execFileSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...options }).trim();
}

function parseArgs(argv) {
  const options = { fields: {}, extra: [], round: 1 };
  const [role, ...rest] = argv;
  options.role = role;
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i];
    const value = () => rest[(i += 1)] ?? fail(`${arg} needs a value`);
    if (arg === '--') { options.extra = rest.slice(i + 1); break; }
    else if (arg === '--task') options.task = Number(String(value()).replace(/^t/i, ''));
    else if (arg === '--round') options.round = Number(value());
    else if (arg === '--slot') options.slot = Number(value());
    else if (arg === '--terminal') options.terminal = value();
    else if (arg === '--retain') options.retain = value();
    else if (arg === '--doc') options.doc = value();
    else if (arg === '--ui') options.fields.ui = 'yes';
    else if (arg === '--base-moved') options.fields.base_moved = 'yes';
    else if (arg === '--dry-run') options.dryRun = true;
    else if (arg === '--set') {
      const pair = value();
      const at = pair.indexOf('=');
      if (at < 1) fail(`--set expects field=<text> or field=@<file>, got: ${pair}`);
      const text = pair.slice(at + 1);
      options.fields[pair.slice(0, at)] = text.startsWith('@') ? readFileSync(text.slice(1), 'utf8').trim() : text;
    } else fail(`unknown argument: ${arg}`);
  }
  return options;
}

function readBriefs() {
  const text = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'worker-briefs.md'), 'utf8');
  const briefs = {};
  for (const match of text.matchAll(/<!-- brief: ([\w-]+) -->\n```text\n([\s\S]*?)\n```/g)) briefs[match[1]] = match[2];
  return briefs;
}

function fill(template, fields) {
  const lines = template.split('\n').flatMap((line) => {
    const conditional = line.match(/^\{\{\?(\w+)\}\}(.*)$/);
    if (!conditional) return [line];
    return fields[conditional[1]] ? [conditional[2]] : [];
  });
  const missing = new Set();
  const text = lines.join('\n').replace(/\{\{(\w+)\}\}/g, (_, name) => {
    if (fields[name] === undefined) { missing.add(name); return ''; }
    return String(fields[name]);
  });
  if (missing.size) fail(`missing fields: ${[...missing].join(', ')} (pass them with --set field=<text> or the matching flag)`);
  return text;
}

function taskWorktree(branch) {
  const blocks = run('git', ['worktree', 'list', '--porcelain']).split('\n\n');
  const block = blocks.find((entry) => entry.split('\n').includes(`branch refs/heads/${branch}`));
  if (!block) fail(`no worktree has branch ${branch}`);
  return block.split('\n')[0].replace(/^worktree /, '');
}

function reviewedCommit(reportPath) {
  if (!existsSync(reportPath)) fail(`previous report not found: ${reportPath} (pass --set sha=<commit>)`);
  const line = readFileSync(reportPath, 'utf8').split('\n').reverse().find((entry) => /commit reviewed/i.test(entry) && /\b[0-9a-f]{7,40}\b/.test(entry));
  if (!line) fail(`${reportPath} does not name the commit it reviewed (pass --set sha=<commit>)`);
  return line.match(/\b[0-9a-f]{7,40}\b/)[0];
}

function portsInUse(slot) {
  const ports = [`556${slot}0`, `116${slot}0`, `186${slot}0`, `46${slot}0`];
  let listening = '';
  try { listening = run('ss', ['-ltn']); } catch { return []; }
  return ports.filter((port) => new RegExp(`:${port}\\s`).test(listening));
}

const options = parseArgs(process.argv.slice(2));
const role = ROLES[options.role] ?? fail(`unknown role: ${options.role}. Roles: ${Object.keys(ROLES).join(', ')}`);

const root = run('git', ['rev-parse', '--show-toplevel']);
const branch = run('git', ['rev-parse', '--abbrev-ref', 'HEAD']);
if (['main', 'HEAD'].includes(branch) || /-(t|ci)\d+$/.test(branch)) fail(`run it from the integration worktree; this branch is ${branch}`);
const topic = branch;
const stateDir = join(root, '.implement-task');
const fields = { ...role.defaults, ...options.fields, topic, integration: branch, round: options.round, prev_round: options.round - 1, state_dir: stateDir };

if (role.needsTask && !Number.isInteger(options.task)) fail(`${options.role} needs --task <number>`);
if (role.needsRound && !(options.round >= 2)) fail(`${options.role} needs --round <K> with K of 2 or more`);
// Every round of a review goes to the reviewer that did the first one: it already read the draft or the diff.
const sameReviewer = options.round >= 2 && (Boolean(role.gate) || options.role === 'reviewer');
const place = sameReviewer ? 'terminal' : role.place;
const common = sameReviewer ? [] : role.common;
if (place === 'terminal' && !options.terminal) fail(`${options.role} round ${options.round} needs --terminal <handle> of the worker that continues`);
if (Number.isInteger(options.task)) fields.task = options.task;

let brief = role.brief;
let worktreePath = root;
if (role.place === 'task' || (place === 'terminal' && Number.isInteger(options.task))) worktreePath = taskWorktree(`${topic}-t${options.task}`);

if (role.gate) {
  const gate = GATES[role.gate];
  Object.assign(fields, { gate: role.gate, role: role.role, role_slug: role.slug, draft: gate.draft(topic), guide: gate.guide, builds_on: gate.buildsOn(topic) });
  if (sameReviewer) brief = 'gate-round';
}
if (role.needsDoc) fields.skill = (GATES[options.doc] ?? fail('writer-close needs --doc product|architecture')).skill;
if (options.role === 'reviewer' && options.round >= 2) {
  brief = 're-reviewer';
  fields.sha ??= reviewedCommit(join(worktreePath, `review-t${options.task}-r${options.round - 1}.md`));
}
if (options.role === 'fix-round') {
  fields.findings ??= `every blocker of review-t${options.task}-r${options.round - 1}.md.`;
  fields.rerun ??= 'the checks that report lists as red, and the unit, integration and E2E files that cover what you touch.';
}

const usesPorts = common.includes('common-test-isolation');
if (usesPorts) {
  const slot = options.slot ?? options.task;
  if (!(slot >= 1 && slot <= 9)) fail(`${options.role} needs --slot <1-9> for its test ports`);
  fields.slot = slot;
  // A reviewer reuses the ports of its task, which may still hold the implementer's test stack.
  const busy = role.place === 'task' ? [] : portsInUse(slot);
  if (busy.length) fail(`ports ${busy.join(', ')} of slot ${slot} are in use; pass another --slot`);
}

const briefs = readBriefs();
const blocks = [...common, brief].map((name) => fill(briefs[name] ?? fail(`worker-briefs.md has no brief named ${name}`), { ...fields, focus: role.gate ? briefs[`focus-${role.slug}`] : undefined }));
const spec = blocks.join('\n');

const label = [options.role, Number.isInteger(options.task) ? `t${options.task}` : null, `r${options.round}`].filter(Boolean).join('-');
const title = Number.isInteger(options.task) ? `${options.role} T${options.task}${fields.title ? ` ${fields.title}` : ''}` : `${options.role} ${topic}`;
const args = ['orchestration', 'worker-start', '--task-title', options.round > 1 ? `${title} (round ${options.round})` : title, '--display-name', label];

if (options.dryRun) {
  console.log(spec);
  console.log(`\n--- ${place} | ${place === 'terminal' ? 'model of the terminal' : role.model}${role.compactWindow ? ` window ${role.compactWindow}` : ''} | ${label}`);
  process.exit(0);
}

const repoId = JSON.parse(run('orca', ['repo', 'list', '--json'])).result.repos
  .find((repo) => repo.path === dirname(run('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'])))?.id ?? fail('Orca does not know this repository');
const existing = `id:${repoId}::${worktreePath}`;
if (place === 'terminal') args.push('--terminal', options.terminal, '--worktree', existing);
else if (place === 'child') {
  const name = Number.isInteger(options.task) ? `${topic}-t${options.task}` : `${topic}-ci${options.round}`;
  args.push('--worktree', 'new-child', '--name', name, '--base-branch', branch, '--agent', 'claude', '--model', role.model);
} else if (role.compactWindow) {
  const created = JSON.parse(run('orca', ['terminal', 'create', '--worktree', existing, '--title', label, '--keep-open', '--json',
    '--command', `CLAUDE_CODE_AUTO_COMPACT_WINDOW=${role.compactWindow} claude --model ${role.model}`]));
  const handle = created.result?.terminal?.handle ?? fail(`terminal create failed: ${JSON.stringify(created).slice(0, 400)}`);
  run('orca', ['terminal', 'wait', '--terminal', handle, '--for', 'tui-idle', '--timeout-ms', '60000', '--json']);
  args.push('--terminal', handle, '--worktree', existing);
} else args.push('--worktree', existing, '--agent', 'claude', '--model', role.model);
// A reviewer stays open after its report so the next round can go to it.
if (place !== 'terminal' && (role.gate || options.role === 'reviewer')) args.push('--keep-open');

mkdirSync(join(stateDir, 'specs'), { recursive: true });
const specPath = join(stateDir, 'specs', `${label}.md`);
writeFileSync(specPath, `${spec}\n`);

if (options.retain) run('orca', ['orchestration', 'worker-retain', '--dispatch', options.retain, '--json']);
let receipt;
try {
  receipt = JSON.parse(run('orca', [...args, '--spec-file', specPath, '--json', ...options.extra]));
} catch (error) {
  fail(`worker-start failed: ${String(error.stderr || error.stdout || error.message).trim().slice(0, 600)}`);
}
if (!receipt.ok) fail(`worker-start failed: ${JSON.stringify(receipt).slice(0, 600)}`);
const { dispatchId, terminal, workspace } = receipt.result;
const line = `${label} dispatch=${dispatchId} terminal=${terminal} workspace=${String(workspace).split('::').pop()} model=${place === 'terminal' ? 'terminal' : role.model}${fields.slot ? ` slot=${fields.slot}` : ''}`;
appendFileSync(join(stateDir, 'workers.log'), `${new Date().toISOString()} ${line}\n`);
console.log(`started ${line}`);
