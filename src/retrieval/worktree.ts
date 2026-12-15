import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { KnowledgeError } from '../errors.js';
import { indexWorktree } from '../indexing/indexer.js';
import { openForWrite } from '../indexing/store.js';
import { parseRequest, searchV2 } from './searcher.js';
import type { RetrievalContext } from './types.js';

// 미커밋 자료는 별도 임시 색인에서만 읽고 장기 참조·임대·커밋 근거를 발급하지 않는다.
export function previewWorktree(context: RetrievalContext, raw: unknown) {
  const parsed = parseRequest(raw, context.retrieval);
  if (parsed.responseVersion !== 2 || !context.sources || parsed.scope.links.length || Object.hasOwn(raw as object, 'version')) {
    throw new KnowledgeError('invalid-request', '작업 트리에는 설정과 형식 2가 필요합니다. 버전 고정이나 연결 프로젝트는 사용할 수 없습니다.');
  }
  const sources = context.sources.sources.filter(s => parsed.scope.projects.includes(s.project));
  if (!parsed.scope.projects.every(p => sources.some(s => s.project === p && s.ref === 'HEAD')) || sources.some(s => s.ref !== 'HEAD')) {
    throw new KnowledgeError('invalid-request', '작업 트리 검색은 HEAD로 등록한 프로젝트만 지원합니다.');
  }
  const dir = mkdtempSync(join(tmpdir(), 'knowledge-preview-'));
  try {
    const dbPath = join(dir, 'preview.sqlite');
    const config = { ...context.sources, sources, database: { path: dbPath } };
    const store = openForWrite(dbPath);
    try { indexWorktree(config, store); } finally { store.close(); }
    const response = searchV2({ ...context, sources: config, dbPath }, raw);
    return { schema: 'agent-knowledge.worktree-preview', schemaVersion: 1, status: response.status,
      notice: '미커밋 작업 트리 미리보기입니다. 확정 근거로 인계할 수 없습니다.',
      ranker: response.retrieval.ranker,
      items: response.items.map(({ projectId, sourceId, title, excerpt, provenance, selection }) => ({
        projectId, sourceId, title, excerpt, path: provenance.path, startLine: provenance.excerptStartLine,
        endLine: provenance.excerptEndLine, documentSha256: provenance.documentSha256, score: selection.score, confirmed: false,
      })) };
  } finally { rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); }
}
