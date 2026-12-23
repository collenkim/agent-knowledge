import assert from 'node:assert/strict';
import { test } from 'node:test';
import { getItemV2, searchV2, verifyReferences } from '../src/index.js';
import { knowledgeFixture } from './helpers.js';

function policy(key: string, title: string, status = '확정', extra = ''): string {
  return [
    '### `' + key + '` ' + title, '- 상태: ' + status, '- 근거: docs/basis.md',
    extra, '', title + '에 대한 합성 정책이다.', '',
  ].join('\n');
}

test('합성 업무 문서에서 검색 범위와 확정 근거를 구분한다', async (t) => {
  const basis = { 'docs/basis.md': '# 정책 결정 기록\n\n합성 사례의 근거 자료다.\n' };
  const fixture = knowledgeFixture(t, [
    { id: 'orders', files: {
      ...basis,
      'docs/policy.md': [
        '# 주문', '',
        policy('RETURN', '반품승인번호', '확정', '- 별칭: RMA'),
        policy('OLD', '취소기한 3일', '폐기'),
        policy('ACTIVE', '취소기한 5일'),
        policy('FEE-A', '배송요금 무료', '확정', '- 충돌: `FEE-B`'),
        policy('ORDER-API', 'cancelOrder 주문 취소'),
        policy('DRAFT', '환불수단 포인트', '초안'),
        policy('CARD', '환불수단 원결제 카드'),
      ].join('\n'),
      'docs/delivery.md': '# 배송\n\n' + policy('FEE-B', '배송요금 유료'),
    } },
    { id: 'billing', files: { ...basis, 'docs/payment.md': '# 결제\n\n' + policy('PAY-API', 'cancelOrder 결제 취소') } },
  ]);
  fixture.index();
  const scope = { projects: ['orders'] };
  const request = { responseVersion: 2, profile: 'master', scope } as const;
  function search(query: string, confirmedOnly = false) {
    return searchV2(fixture.context, { ...request, query, filters: confirmedOnly ? { statuses: ['confirmed_policy'] } : undefined }).items;
  }
  function confirmed(query: string, key: string, text: string) {
    const items = search(query, true);
    assert.deepEqual(items.map((item) => [item.projectId, item.key, item.knowledge.confirmed]), [['orders', key, true]]);
    const { id, ref } = items[0]!;
    const { item } = getItemV2(fixture.context, { ...request, id, expect: { itemSha256: ref.itemSha256 } });
    assert.ok(item.content.includes(text));
    const [result] = verifyReferences(fixture.context, { profile: 'master', scope, references: [ref] }).results;
    assert.equal(result!.reference.verdict, 'intact');
    assert.equal(result!.current.state, 'same');
    return id;
  }
  await t.test('명시된 약어와 정식 명칭이 같은 근거를 가리킨다', () => {
    assert.equal(confirmed('RMA', 'RETURN', '반품승인번호'), confirmed('반품승인번호', 'RETURN', '반품승인번호'));
  });
  await t.test('폐기된 기한은 기본 검색과 확정 인용에서 제외한다', () => {
    assert.deepEqual(search('취소기한').map((item) => item.key), ['ACTIVE']);
    confirmed('취소기한', 'ACTIVE', '5일');
  });
  await t.test('서로 충돌하는 두 문서는 모두 확인하되 확정 인용하지 않는다', () => {
    const items = search('배송요금');
    assert.deepEqual(items.map((item) => item.key).sort(), ['FEE-A', 'FEE-B']);
    assert.ok(items.every((item) => item.knowledge.status === 'conflicted' && !item.knowledge.confirmed));
    assert.deepEqual(search('배송요금', true), []);
  });
  await t.test('동명 API 중 허용한 프로젝트만 인용한다', () => {
    confirmed('cancelOrder', 'ORDER-API', '주문 취소');
    const billing = searchV2(fixture.context, { ...request, scope: { projects: ['billing'] }, query: 'cancelOrder' });
    assert.deepEqual(billing.items.map((item) => item.key), ['PAY-API']);
  });
  await t.test('초안과 확정 문서가 섞여 있어도 초안을 확정하지 않는다', () => {
    assert.equal(search('환불수단').find((item) => item.key === 'DRAFT')?.knowledge.confirmed, false);
    confirmed('환불수단', 'CARD', '원결제 카드');
  });
});
