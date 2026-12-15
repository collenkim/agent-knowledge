import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { searchV2 } from '../src/index.js';
import { previewWorktree } from '../src/retrieval/worktree.js';
import { git, knowledgeFixture, writeFiles } from './helpers.js';

test('작업 트리는 현재 파일만 격리 색인하고 원본과 게시 색인을 보존한다', t => {
  const f = knowledgeFixture(t, [
    { id: 'core', files: { 'docs/a.md': '# Policy\n\noriginal\n', 'docs/b.md': '# Policy\n\ndeleted\n', '.gitignore': 'ignore.md\n' } },
    { id: 'private', files: { 'secret.md': '# Policy\n\noutside\n' } },
  ]);
  f.index();
  const db = readFileSync(f.dbPath);
  const repo = f.repo('core');
  writeFiles(repo, { 'docs/a.md': '# Policy\n\nrevised fox\n', 'docs/b.md': null, 'docs/fresh.md': '# Policy\n\nfresh fox\n', 'ignore.md': '# Policy\n\nignored fox\n', '.aws/data.md': '# Policy\n\nblocked fox\n' });
  symlinkSync(f.repo('private'), join(repo, 'alias'), process.platform === 'win32' ? 'junction' : 'dir');
  git(repo, ['add', 'docs/a.md']);
  const before = git(repo, ['status', '--porcelain']);
  const request = { responseVersion: 2, profile: 'master', scope: { projects: ['core'] }, query: 'fox deleted outside original' };
  const result = previewWorktree(f.context, request);
  assert.deepEqual(result.items.map(i => i.path).sort(), ['docs/a.md', 'docs/fresh.md']);
  assert.ok(result.items.every(i => !i.confirmed && !('ref' in i) && i.documentSha256.length === 64));
  const cli = fileURLToPath(new URL('../src/cli/main.js', import.meta.url));
  const config = f.space.path('preview.json');
  writeFileSync(config, JSON.stringify({ schemaVersion: 1, database: { path: f.dbPath }, sources: [{ id: 'core', project: 'core', path: repo, ref: 'HEAD', include: ['**/*.md'], defaultKind: 'reference' }] }));
  const run = (...args: string[]) => JSON.parse(execFileSync(process.execPath, [cli, ...args, '--config', config, '--response-version', '2'], { encoding: 'utf8' }));
  const preview = run('search', '--worktree', '--profile', 'master', '--project', 'core', '--query', 'fox', '--ranker', 'hybrid');
  assert.equal(preview.schema, 'agent-knowledge.worktree-preview');
  assert.equal(preview.ranker.name, 'hybrid');
  assert.deepEqual(preview.items.map((i: { path: string }) => i.path).sort(), ['docs/a.md', 'docs/fresh.md']);
  assert.deepEqual(run('status').vector, { implemented: true, state: 'local' });
  assert.equal(git(repo, ['status', '--porcelain']), before);
  assert.deepEqual(readFileSync(f.dbPath), db);
  assert.equal(searchV2(f.context, { ...request, query: 'fox' }).items.length, 0);
  assert.throws(() => previewWorktree(f.context, { ...request, version: { generation: 1 } }));
  assert.throws(() => previewWorktree(f.context, { ...request, responseVersion: 1 }));
});
