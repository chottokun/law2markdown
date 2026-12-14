import DOMPurify from 'dompurify';
import { parseRefArticleKey } from './graphBuilder';
import type { ChildAnchor } from './types';

export interface ParsedMarkdownHref {
  isExternal: boolean;
  dirName: string | null;
  articleNum: string | null;
  anchorId: string | null;
}

const SKIP_ANNOTATE_TAGS = new Set(['a', 'code', 'pre', 'h1', 'h2', 'h3', 'mark']);

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * child_anchors_json を安全にパースする。
 */
export function parseChildAnchors(jsonStr: string | undefined): ChildAnchor[] {
  if (!jsonStr) return [];
  try {
    const parsed = JSON.parse(jsonStr);
    if (!Array.isArray(parsed)) return [];
    const out: ChildAnchor[] = [];
    for (const item of parsed) {
      if (
        item &&
        typeof item === 'object' &&
        typeof item.id === 'string' &&
        typeof item.level === 'string' &&
        typeof item.label === 'string'
      ) {
        out.push({
          id: item.id,
          level: item.level,
          label: item.label,
          start_offset: typeof item.start_offset === 'number' ? item.start_offset : undefined,
          end_offset: typeof item.end_offset === 'number' ? item.end_offset : undefined,
        });
      }
    }
    return out;
  } catch {
    return [];
  }
}

/**
 * 条文 Markdown 内の相対リンク（例: `./art_002_第二条.md#p2`, `../../労働基準法/articles/art_032_第三十二条.md#p1`）を分解する。
 */
export function parseMarkdownArticleHref(href: string): ParsedMarkdownHref | null {
  const trimmed = href.trim();
  if (!trimmed || /^(?:https?:|mailto:|tel:|javascript:)/i.test(trimmed)) {
    return null;
  }

  const hashIdx = trimmed.indexOf('#');
  const pathPart = hashIdx >= 0 ? trimmed.slice(0, hashIdx) : trimmed;
  const rawAnchor = hashIdx >= 0 ? trimmed.slice(hashIdx + 1) : '';
  const anchorId = rawAnchor ? decodeURIComponent(rawAnchor) : null;

  if (!pathPart) {
    return anchorId
      ? { isExternal: false, dirName: null, articleNum: null, anchorId }
      : null;
  }

  if (!pathPart.endsWith('.md') && !pathPart.includes('art_')) {
    return null;
  }

  const segments = pathPart.split('/').filter(Boolean);
  const articlesIdx = segments.indexOf('articles');
  let dirName: string | null = null;
  let isExternal = false;
  if (articlesIdx > 0 && segments.includes('..')) {
    const candidate = segments[articlesIdx - 1];
    if (candidate && candidate !== '..' && candidate !== '.') {
      dirName = decodeURIComponent(candidate);
      isExternal = true;
    }
  }

  const articleNum = parseRefArticleKey(pathPart);
  if (!articleNum && !dirName) {
    return null;
  }

  return { isExternal, dirName, articleNum, anchorId };
}

/**
 * サニタイズ済み条文 HTML 内のプレーンテキスト部分に出現する定義用語を `<mark class="term-inline">` でハイライトする。
 */
export function annotateDefinedTermsHtml(
  sanitizedHtml: string,
  termToDefArticle: ReadonlyMap<string, string>,
): string {
  if (!sanitizedHtml || termToDefArticle.size === 0) {
    return sanitizedHtml;
  }

  const termEntries = Array.from(termToDefArticle.entries())
    .filter(([term]) => term.length >= 2)
    .sort((a, b) => b[0].length - a[0].length || a[0].localeCompare(b[0], 'ja'));

  if (termEntries.length === 0) {
    return sanitizedHtml;
  }

  let skipDepth = 0;
  let totalAnnotated = 0;
  const MAX_TOTAL_ANNOTATIONS = 60;
  const termCounts = new Map<string, number>();
  const MAX_PER_TERM = 6;

  const chunks: string[] = [];
  const tokenRe = /(<[^>]+>|[^<]+)/g;
  let match: RegExpExecArray | null;

  while ((match = tokenRe.exec(sanitizedHtml)) !== null) {
    const token = match[0];
    if (token.startsWith('<')) {
      const tagMatch = /^<\s*(\/?)\s*([a-zA-Z0-9]+)/.exec(token);
      if (tagMatch) {
        const isClosing = tagMatch[1] === '/';
        const tagName = tagMatch[2].toLowerCase();
        const selfClosing = token.endsWith('/>');
        if (SKIP_ANNOTATE_TAGS.has(tagName) && !selfClosing) {
          if (isClosing) {
            skipDepth = Math.max(0, skipDepth - 1);
          } else {
            skipDepth += 1;
          }
        }
      }
      chunks.push(token);
      continue;
    }

    if (skipDepth > 0 || totalAnnotated >= MAX_TOTAL_ANNOTATIONS) {
      chunks.push(token);
      continue;
    }

    let cursor = 0;
    let modified = false;
    while (cursor < token.length && totalAnnotated < MAX_TOTAL_ANNOTATIONS) {
      let bestPos = -1;
      let bestTerm = '';
      let bestDefArticle = '';

      for (const [term, defArticle] of termEntries) {
        if ((termCounts.get(term) ?? 0) >= MAX_PER_TERM) continue;
        const idx = token.indexOf(term, cursor);
        if (idx < 0) continue;
        if (
          bestPos < 0 ||
          idx < bestPos ||
          (idx === bestPos && term.length > bestTerm.length)
        ) {
          bestPos = idx;
          bestTerm = term;
          bestDefArticle = defArticle;
        }
      }

      if (bestPos < 0) break;

      if (bestPos > cursor) {
        chunks.push(token.slice(cursor, bestPos));
      }
      chunks.push(
        `<mark class="term-inline" data-term="${escapeHtmlAttr(bestTerm)}" data-def-article="${escapeHtmlAttr(bestDefArticle)}" tabindex="0">${bestTerm}</mark>`,
      );
      totalAnnotated += 1;
      termCounts.set(bestTerm, (termCounts.get(bestTerm) ?? 0) + 1);
      cursor = bestPos + bestTerm.length;
      modified = true;
    }

    if (!modified) {
      chunks.push(token);
    } else if (cursor < token.length) {
      chunks.push(token.slice(cursor));
    }
  }

  return DOMPurify.sanitize(chunks.join(''), {
    USE_PROFILES: { html: true },
    ADD_ATTR: ['id', 'class', 'data-term', 'data-def-article', 'tabindex'],
  });
}
