import { closeSync, fstatSync, lstatSync, openSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { compareStrings } from '../util/compare.js';
import { globToRegExp } from '../util/glob.js';
import { sha256 } from '../util/hash.js';
import { normalizeRepoPath } from '../util/paths.js';
import type { CollectedSource } from './collect.js';
import type { SourceConfig } from './config.js';
import { assertGitToplevel, resolveCommit, worktreePaths } from './git.js';
import { isBlockedPath, isMarkdownPath } from './path-policy.js';

export function collectWorktree(cfg: SourceConfig): CollectedSource {
  const root = realpathSync.native(cfg.path);
  assertGitToplevel(root);
  const commit = resolveCommit(root, 'HEAD');
  const include = cfg.include.map(globToRegExp), exclude = cfg.exclude.map(globToRegExp);
  const source: CollectedSource = { commit, requestedRef: 'HEAD', tracked: new Set(), candidates: [], skipped: [] };
  for (const path of [...new Set(worktreePaths(root))].sort(compareStrings)) {
    if (normalizeRepoPath(path) !== path || isBlockedPath(path) || !isMarkdownPath(path) ||
        !include.some(re => re.test(path)) || exclude.some(re => re.test(path))) continue;
    let file = root;
    const safe = path.split('/').every(part => {
      if (!part || part === '.' || part.includes(':')) return false;
      file = join(file, part);
      const stat = lstatSync(file, { throwIfNoEntry: false });
      return stat && !stat.isSymbolicLink();
    });
    if (!safe || realpathSync.native(file) !== file) continue;
    const stat = lstatSync(file, { bigint: true });
    if (!stat.isFile() || stat.nlink !== 1n || stat.size > cfg.maxFileBytes) continue;
    const fd = openSync(file, 'r');
    try {
      const opened = fstatSync(fd, { bigint: true });
      if (opened.dev !== stat.dev || opened.ino !== stat.ino || opened.size !== stat.size || opened.nlink !== 1n) continue;
      const bytes = readFileSync(fd);
      if (bytes.length > cfg.maxFileBytes || fstatSync(fd, { bigint: true }).mtimeNs !== opened.mtimeNs) continue;
      source.candidates.push({ path, sha: sha256(bytes), size: bytes.length, bytes });
    } finally { closeSync(fd); }
  }
  return source;
}
