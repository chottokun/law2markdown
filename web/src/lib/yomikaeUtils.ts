import type { YomikaeRuleItem } from './types';

export interface YomikaeTargetGroup {
  key: string;
  targetLawId: string;
  targetArticleNum: string;
  targetParagraph: number | null;
  rules: YomikaeRuleItem[];
}

export interface YomikaeDiffSegment {
  kind: 'same' | 'removed' | 'added';
  text: string;
}

export interface YomikaeAppliedEntry {
  before: string;
  after: string;
  kind: string;
  occurrences: number;
}

export interface YomikaeApplyResult {
  originalText: string;
  transformedText: string;
  appliedRules: YomikaeAppliedEntry[];
  unmatchedRules: YomikaeAppliedEntry[];
  segments: YomikaeDiffSegment[];
}

/**
 * yomikae_rules_json 文字列を安全にパースする。
 */
export function parseYomikaeRules(jsonStr: string | undefined): YomikaeRuleItem[] {
  if (!jsonStr) return [];
  try {
    const parsed = JSON.parse(jsonStr);
    if (!Array.isArray(parsed)) return [];
    const rules: YomikaeRuleItem[] = [];
    for (const item of parsed) {
      if (
        item &&
        typeof item === 'object' &&
        typeof item.before_text === 'string' &&
        item.before_text.length > 0 &&
        typeof item.after_text === 'string' &&
        typeof item.target_article_num === 'string'
      ) {
        rules.push({
          source_article_id: String(item.source_article_id ?? ''),
          source_paragraph:
            typeof item.source_paragraph === 'number' ? item.source_paragraph : null,
          target_law_id: String(item.target_law_id ?? ''),
          target_article_num: item.target_article_num,
          target_paragraph:
            typeof item.target_paragraph === 'number' ? item.target_paragraph : null,
          before_text: item.before_text,
          after_text: item.after_text,
          kind: String(item.kind ?? 'inline'),
        });
      }
    }
    return rules;
  } catch {
    return [];
  }
}

/**
 * 読替えルール一覧を準用先（法令ID × 条番号 × 項番号）ごとにグルーピングする。
 */
export function groupYomikaeRulesByTarget(
  rules: YomikaeRuleItem[],
  currentLawId: string,
): YomikaeTargetGroup[] {
  const groups = new Map<string, YomikaeTargetGroup>();
  for (const rule of rules) {
    const targetLawId = rule.target_law_id || currentLawId;
    const paraKey = rule.target_paragraph !== null ? String(rule.target_paragraph) : '';
    const key = `${targetLawId}#${rule.target_article_num}#${paraKey}`;
    let grp = groups.get(key);
    if (!grp) {
      grp = {
        key,
        targetLawId,
        targetArticleNum: rule.target_article_num,
        targetParagraph: rule.target_paragraph,
        rules: [],
      };
      groups.set(key, grp);
    }
    grp.rules.push(rule);
  }
  return Array.from(groups.values());
}

/**
 * 読替えルールリストを条文テキストに決定論的に適用し、仮想条文テキストとインライン差分セグメントを返す。
 */
export function applyYomikaeRules(
  originalText: string,
  rules: YomikaeRuleItem[],
): YomikaeApplyResult {
  let transformed = originalText;
  const appliedRules: YomikaeAppliedEntry[] = [];
  const unmatchedRules: YomikaeAppliedEntry[] = [];
  let segments: YomikaeDiffSegment[] = originalText
    ? [{ kind: 'same', text: originalText }]
    : [];

  for (const rule of rules) {
    const parts = transformed.split(rule.before_text);
    const occurrences = parts.length - 1;
    const entry: YomikaeAppliedEntry = {
      before: rule.before_text,
      after: rule.after_text,
      kind: rule.kind,
      occurrences,
    };

    if (occurrences > 0) {
      transformed = parts.join(rule.after_text);
      appliedRules.push(entry);

      const nextSegs: YomikaeDiffSegment[] = [];
      for (const seg of segments) {
        if (seg.kind === 'removed' || !seg.text.includes(rule.before_text)) {
          nextSegs.push(seg);
          continue;
        }
        const subParts = seg.text.split(rule.before_text);
        for (let i = 0; i < subParts.length; i++) {
          if (subParts[i]) {
            nextSegs.push({ kind: seg.kind, text: subParts[i] });
          }
          if (i < subParts.length - 1) {
            nextSegs.push({ kind: 'removed', text: rule.before_text });
            if (rule.after_text) {
              nextSegs.push({ kind: 'added', text: rule.after_text });
            }
          }
        }
      }
      segments = nextSegs;
    } else {
      unmatchedRules.push(entry);
    }
  }

  return {
    originalText,
    transformedText: transformed,
    appliedRules,
    unmatchedRules,
    segments,
  };
}
