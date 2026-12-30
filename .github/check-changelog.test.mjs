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
  function check(files, message = 'Update', user = { type: 'User' }) {
    const head = commit(files, message, base);
    const merge = commit(files, 'Merge', base, head);
    git(['update-ref', 'HEAD', merge]);
    writeFileSync(event, JSON.stringify({ pull_request: { base: { sha: base }, head: { sha: head }, user } }));
    const result = spawnSync(process.execPath, [script, event], { cwd, encoding: 'utf8' });
    if (result.status !== 0) assert.match(result.stderr, /Changelog required/);
    return result.status;
  }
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
