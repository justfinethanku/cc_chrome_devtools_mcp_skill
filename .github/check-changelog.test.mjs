import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./check-changelog.mjs', import.meta.url));

test('the PR check sees only the changes introduced by the merge', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'changelog-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const event = join(cwd, 'event.json');
  const git = (args, input) => execFileSync('git', args, { cwd, input, encoding: 'utf8' }).trim();
  git(['init', '--bare', '-q']);
  git(['config', 'user.name', 'Fixture']);
  git(['config', 'user.email', 'fixture@example.invalid']);
  function commit(files, message, ...parents) {
    if (parents.length) git(['read-tree', parents[0]]);
    for (const [path, text] of Object.entries(files)) {
      if (text === null) {
        git(['update-index', '--index-info'], '0 ' + '0'.repeat(40) + '\t' + path + '\n');
        continue;
      }
      const hash = git(['hash-object', '-w', '--stdin'], text);
      git(['update-index', '--add', '--cacheinfo', '100644', hash, path]);
    }
    return git(['commit-tree', git(['write-tree']), ...parents.flatMap(p => ['-p', p]), '-m', message]);
  }

  const old = 'changelog/2026-12-01-old.md';
  const entry = 'changelog/2026-12-30-export.md';
  const note = '# CSV exports\n\nKeep accented names readable in spreadsheets.';
  const code = { 'SKILL.md': 'export const bom = true;' };
  const base = commit({ [old]: '# Other fix\n\nAn older change.' }, 'base');
  const bot = { type: 'Bot', login: 'dependabot[bot]' };
  function run(revision, pullRequest) {
    git(['update-ref', 'HEAD', revision]);
    writeFileSync(event, JSON.stringify({ pull_request: pullRequest }));
    return spawnSync(process.execPath, [script, event], { cwd, encoding: 'utf8' });
  }
  function check(files, message = 'Update', user = { type: 'User' }, firstParent = base) {
    const head = commit(files, message, base);
    const merge = commit(files, 'Merge', firstParent, head);
    const result = run(merge, { base: { sha: base }, head: { sha: head }, user });
    if (result.status !== 0) assert.match(result.stderr, /Changelog required/);
    return result.status;
  }

  const advanced = commit({ 'package-lock.json': '{}' }, 'Dependency update on main', base);
  const docs = { 'docs/guide.md': 'Example' };
  const docsHead = commit(docs, 'Docs only', base);
  const merge = commit(docs, 'Merge', advanced, docsHead);
  const pr = { base: { sha: base }, head: { sha: docsHead } };
  const result = run(merge, pr);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /No product paths changed/);
  const withEntry = commit({ [entry]: note }, 'Unrelated changelog entry on main', advanced);
  assert.equal(check(code, 'Feature', undefined, withEntry), 1);
  assert.equal(check({ ...code, [entry]: note }, 'Feature', undefined, advanced), 0);

  function rejectsMerge(revision, eventPr) {
    const failure = run(revision, eventPr);
    assert.equal(failure.status, 1);
    assert.match(failure.stderr, /Expected the GitHub PR merge and its two parents/);
  }
  rejectsMerge(merge, { base: { sha: advanced }, head: { sha: base } });
  rejectsMerge(merge, undefined);
  rejectsMerge(docsHead, pr);
  rejectsMerge(commit(docs, 'Octopus', advanced, docsHead, base), pr);

  assert.equal(check(code), 1);
  assert.equal(check({ ...code, [old]: null, [entry]: '# Other fix\n\nAn older change.' }), 1);
  assert.equal(check({ ...code, [old]: note, 'changelog/README.md': note }), 1);
  assert.equal(check({ ...code, [entry]: '# Title only\n\n**Keywords:** CSV' }), 1);
  assert.equal(check({ ...code, 'changelog/2026-02-30-export.md': note }), 1);
  assert.equal(check({ ...code, [entry]: note }), 0);
  assert.equal(check(code, 'Refactor\n\nNo changelog needed, because ...'), 1);
  assert.equal(check(code, 'Refactor\n\nNo changelog needed, because behavior is unchanged'), 0);
  assert.equal(check({ 'package-lock.json': '{}' }, 'Update', bot), 0);
  assert.equal(check({ ...code, 'package-lock.json': '{}' }, 'Update', bot), 1);
  assert.equal(check({ 'package-lock.json': '{}' }, 'Update', { ...bot, type: 'User' }), 1);
  assert.equal(check({ 'tests/example.test.js': 'test', 'docs/guide.md': 'note' }), 0);
});
