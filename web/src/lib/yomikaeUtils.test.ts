import { describe, expect, it } from 'vitest';
import { applyYomikaeRules, groupYomikaeRulesByTarget, parseYomikaeRules } from './yomikaeUtils';

describe('yomikaeUtils', () => {
  it('parses and groups yomikae rules by target law and article', () => {
    const raw = JSON.stringify([
      {
        source_article_id: 'art_038_第三十八条',
        source_paragraph: 1,
        target_law_id: '',
        target_article_num: '36',
        target_paragraph: null,
        before_text: '使用者',
        after_text: '事業主',
        kind: 'inline',
      },
      {
        source_article_id: 'art_038_第三十八条',
        source_paragraph: 1,
        target_law_id: '322AC0000000049',
        target_article_num: '32',
        target_paragraph: 2,
        before_text: '労働時間',
        after_text: '特定時間',
        kind: 'table',
      },
    ]);

    const rules = parseYomikaeRules(raw);
    expect(rules).toHaveLength(2);

    const groups = groupYomikaeRulesByTarget(rules, '501M60000000001');
    expect(groups).toHaveLength(2);
    expect(groups[0].targetLawId).toBe('501M60000000001');
    expect(groups[0].targetArticleNum).toBe('36');
    expect(groups[1].targetLawId).toBe('322AC0000000049');
    expect(groups[1].targetParagraph).toBe(2);
  });

  it('deterministically applies replacement rules and generates inline diff segments', () => {
    const res = applyYomikaeRules('使用者は、労働者を監督する。適用外条文。', [
      {
        source_article_id: 'art_010_第十条',
        source_paragraph: 1,
        target_law_id: '',
        target_article_num: '1',
        target_paragraph: null,
        before_text: '使用者',
        after_text: '派遣元事業主',
        kind: 'inline',
      },
      {
        source_article_id: 'art_010_第十条',
        source_paragraph: 1,
        target_law_id: '',
        target_article_num: '1',
        target_paragraph: null,
        before_text: '存在しない語句',
        after_text: '置換後',
        kind: 'table',
      },
    ]);

    expect(res.transformedText).toBe('派遣元事業主は、労働者を監督する。適用外条文。');
    expect(res.appliedRules).toHaveLength(1);
    expect(res.appliedRules[0].occurrences).toBe(1);
    expect(res.unmatchedRules).toHaveLength(1);
    expect(res.segments).toEqual([
      { kind: 'removed', text: '使用者' },
      { kind: 'added', text: '派遣元事業主' },
      { kind: 'same', text: 'は、労働者を監督する。適用外条文。' },
    ]);
  });
});
