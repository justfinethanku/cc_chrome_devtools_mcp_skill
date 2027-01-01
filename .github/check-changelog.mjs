import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' });
const dependencies = /(^|\/)(package(?:-lock)?\.json|pnpm-lock\.yaml|yarn\.lock|Cargo\.(toml|lock)|deno\.lock|requirements\.txt|Package\.resolved)$/;
const product = ['SKILL.md', 'TOOLS.md', 'WORKFLOWS.md', 'scripts/'];

function affectsProduct(path) {
  if (/(^|\/)(__tests__|__mocks__|tests?|Tests|fixtures|vendor|node_modules)\/|(^|\/)test_[^/]+\.py$|[._](test|spec)\.[cm]?[jt]sx?$/.test(path)) return false;
  return dependencies.test(path) || product.some(part => part.endsWith('/') ? path.startsWith(part) : path === part);
}

function isEntry(path, revision) {
  const date = /^changelog\/(\d{4}-\d{2}-\d{2})-[\w-]+\.md$/.exec(path)?.[1];
  if (!date || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) return false;
  if (!git('ls-tree', revision, '--', path).startsWith('100')) return false;
  const note = git('show', revision + ':' + path).replace(/<!--[\s\S]*?-->/g, '');
  return /^#[ \t]+\S/m.test(note) && note.split(/\r?\n/).some(line =>
    !/^(#|\**(?:keywords|date):)/i.test(line.trim()) && /[\p{L}\p{N}]/u.test(line));
}

function checkChangelog(base, merge, head, author) {
  const changed = git('diff', '--name-only', '-z', '--no-renames', base, merge, '--').split('\0').filter(Boolean);
  if (author?.type === 'Bot' && author.login === 'dependabot[bot]' &&
      changed.every(path => dependencies.test(path))) return 'Dependabot dependency update';
  if (!changed.some(affectsProduct)) return 'No product paths changed';

  const message = git('log', '-1', '--format=%B', head);
  if (/^No changelog needed, because[ \t]+[^\r\n]*[\p{L}\p{N}]/imu.test(message)) return 'Reason in the PR head commit';

  const added = git('diff', '--name-only', '-z', '--find-renames', '--diff-filter=A', base, merge, '--');
  if (added.split('\0').some(path => isEntry(path, merge))) return 'New dated changelog entry';
  throw new Error('Changelog required. Add changelog/YYYY-MM-DD-description.md with a heading and an explanation of what changed and why. ' +
    'For internal work, put a line like "No changelog needed, because this only reorganizes imports" in the latest commit message.');
}

const { pull_request: pr } = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const parents = git('show', '-s', '--format=%P', 'HEAD').trim().split(' ');
const [base, head] = parents;
if (parents.length !== 2 || head !== pr?.head?.sha) throw new Error('Expected the GitHub PR merge and its two parents');
console.log(checkChangelog(base, 'HEAD', head, pr.user));
