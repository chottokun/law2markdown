import DOMPurify from 'dompurify';
import { parseRefArticleKey } from './graphBuilder';
import type { ChildAnchor } from './types';

export interface ParsedMarkdownHref {
  isExternal: boolean;
  dirName: string | null;
  articleNum: string | null;
  anchorId: string | null;
}

const SKIP_ANNOTATE_TAGS = new Set(['a', 'code', 'pre', 'h1', 'h2', 'h3', 'button', 'mark']);
const READER_SANITIZE_ATTRS = [
  'id',
  'class',
  'data-term',
  'data-def-article',
  'data-paren-id',
  'data-paren-toggle',
  'data-collapsed',
  'data-md-href',
  'aria-expanded',
  'aria-label',
  'title',
  'tabindex',
];

export interface StructureEnhanceOptions {
  highlightParens: boolean;
  collapseParens: boolean;
  minCollapseChars?: number;
  highlightProviso: boolean;
}

export interface StructureStats {
  parenCount: number;
  maxParenDepth: number;
  collapsibleCount: number;
  provisoCount: number;
}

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

export type MarkdownHrefKind =
  | 'anchor'
  | 'article'
  | 'law_index'
  | 'definitions'
  | 'unsupported_md';

export interface ClassifiedMarkdownHref {
  kind: MarkdownHrefKind;
  isExternal: boolean;
  dirName: string | null;
  articleNum: string | null;
  anchorId: string | null;
  label: string;
}

export interface RewriteLinksOptions {
  currentLawId: string | null;
  currentArticleNum: string | null;
  resolveExternalLawId?: (dirName: string, articleNum: string | null) => string | null;
  termToDefArticle?: ReadonlyMap<string, string>;
}

function safeDecodeURIComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

/**
 * 条文 Markdown 内の相対リンクを種別ごとに分類する（`../index.md`, `../../他法令/index.md`,
 * `../definitions.md#用語`, `../appendix/...md`, `./art_...md` 等）。
 */
export function classifyMarkdownHref(href: string): ClassifiedMarkdownHref | null {
  const trimmed = href.trim();
  if (
    !trimmed ||
    trimmed.startsWith('#/') ||
    /^(?:https?:|mailto:|tel:|javascript:)/i.test(trimmed)
  ) {
    return null;
  }

  const hashIdx = trimmed.indexOf('#');
  const pathPart = hashIdx >= 0 ? trimmed.slice(0, hashIdx) : trimmed;
  const rawAnchor = hashIdx >= 0 ? trimmed.slice(hashIdx + 1) : '';
  const anchorId = rawAnchor ? safeDecodeURIComponent(rawAnchor) : null;

  if (!pathPart) {
    return anchorId
      ? {
          kind: 'anchor',
          isExternal: false,
          dirName: null,
          articleNum: null,
          anchorId,
          label: anchorId,
        }
      : null;
  }

  const decodedPath = safeDecodeURIComponent(pathPart);
  const segments = decodedPath.split('/').filter(Boolean);
  const basename = segments[segments.length - 1] ?? decodedPath;

  if (basename === 'definitions.md') {
    return {
      kind: 'definitions',
      isExternal: false,
      dirName: null,
      articleNum: null,
      anchorId,
      label: anchorId || 'definitions.md',
    };
  }

  if (basename === 'index.md') {
    const prevSegment = segments.length >= 2 ? segments[segments.length - 2] : '';
    const isExternalLawIndex =
      segments.includes('..') &&
      prevSegment !== '' &&
      prevSegment !== '.' &&
      prevSegment !== '..';
    if (isExternalLawIndex) {
      return {
        kind: 'law_index',
        isExternal: true,
        dirName: prevSegment,
        articleNum: null,
        anchorId,
        label: prevSegment,
      };
    }
    return {
      kind: 'law_index',
      isExternal: false,
      dirName: null,
      articleNum: null,
      anchorId,
      label: 'index.md',
    };
  }

  const parsedArticle = parseMarkdownArticleHref(trimmed);
  if (parsedArticle) {
    return {
      kind: 'article',
      isExternal: parsedArticle.isExternal,
      dirName: parsedArticle.dirName,
      articleNum: parsedArticle.articleNum,
      anchorId: parsedArticle.anchorId,
      label: parsedArticle.dirName ?? parsedArticle.articleNum ?? basename,
    };
  }

  if (decodedPath.toLowerCase().endsWith('.md')) {
    return {
      kind: 'unsupported_md',
      isExternal: false,
      dirName: null,
      articleNum: null,
      anchorId,
      label: basename,
    };
  }

  return null;
}

function buildSpaViewerHref(lawId: string | null, articleNum: string | null): string {
  const params = new URLSearchParams();
  if (lawId) params.set('law', lawId);
  if (articleNum) params.set('article', articleNum);
  const qs = params.toString();
  return qs ? `#/viewer?${qs}` : '#/viewer';
}

function decodeBasicHtmlEntities(value: string): string {
  return value
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

/**
 * サニタイズ済み条文 HTML 中の相対 `.md` リンクを安全な SPA ハッシュルートへ書き換え、
 * 元のリンクを `data-md-href` に保持する。ホバー表示や中クリックでも GitHub Pages の 404 を防ぐ。
 */
export function rewriteRelativeMarkdownLinksHtml(
  sanitizedHtml: string,
  options: RewriteLinksOptions,
): string {
  if (!sanitizedHtml || !sanitizedHtml.includes('<a')) {
    return sanitizedHtml;
  }

  const rewritten = sanitizedHtml.replace(
    /<a\b([^>]*?)\bhref=(["'])([^"']*)\2([^>]*)>/gi,
    (fullMatch, before: string, quote: string, rawAttrHref: string, after: string) => {
      const href = decodeBasicHtmlEntities(rawAttrHref);
      const classified = classifyMarkdownHref(href);
      if (!classified || classified.kind === 'anchor') {
        return fullMatch;
      }

      let targetHref = buildSpaViewerHref(options.currentLawId, options.currentArticleNum);
      if (classified.kind === 'article' && !classified.isExternal && classified.articleNum) {
        targetHref = buildSpaViewerHref(options.currentLawId, classified.articleNum);
      } else if (
        (classified.kind === 'article' || classified.kind === 'law_index') &&
        classified.isExternal &&
        classified.dirName
      ) {
        const matchedLawId =
          options.resolveExternalLawId?.(classified.dirName, classified.articleNum) ?? null;
        if (matchedLawId) {
          targetHref = buildSpaViewerHref(matchedLawId, classified.articleNum);
        }
      } else if (classified.kind === 'law_index' && !classified.isExternal) {
        targetHref = buildSpaViewerHref(options.currentLawId, null);
      } else if (classified.kind === 'definitions') {
        const defArt = classified.anchorId
          ? options.termToDefArticle?.get(classified.anchorId)
          : undefined;
        targetHref =
          defArt && options.currentLawId
            ? buildSpaViewerHref(options.currentLawId, defArt)
            : '#/glossary';
      }

      const dataAttr = /\bdata-md-href=/i.test(before + after)
        ? ''
        : ` data-md-href="${escapeHtmlAttr(href)}"`;
      return `<a${before}href=${quote}${escapeHtmlAttr(targetHref)}${quote}${dataAttr}${after}>`;
    },
  );

  return DOMPurify.sanitize(rewritten, {
    USE_PROFILES: { html: true },
    ADD_ATTR: READER_SANITIZE_ATTRS,
  });
}

function matchBalancedFullWidthParens(text: string): Map<number, number> {
  const pairs = new Map<number, number>();
  const stack: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '（') {
      stack.push(i);
    } else if (ch === '）' && stack.length > 0) {
      const openIdx = stack.pop()!;
      pairs.set(openIdx, i);
    }
  }
  return pairs;
}

/**
 * 条文本文 Markdown の括弧ネスト・折りたたみ対象・ただし書の件数を解析する。
 * 末尾の参照・定義フッターおよび見出し・階層文脈行は集計対象外とする。
 */
export function analyzeLegalStructure(rawContent: string, minCollapseChars = 14): StructureStats {
  if (!rawContent) {
    return { parenCount: 0, maxParenDepth: 0, collapsibleCount: 0, provisoCount: 0 };
  }
  const withoutFooter = rawContent.split(/\n---\s*\n|\n## /)[0] ?? '';
  const bodyLines = withoutFooter
    .split('\n')
    .map((line) => line.replace(/<[^>]*>/g, '').trim())
    .filter((line) => line && !line.startsWith('#') && !line.startsWith('**階層文脈**'));
  const cleanBody = bodyLines.join('\n');

  const pairs = matchBalancedFullWidthParens(cleanBody);
  const closeIndices = new Set<number>(pairs.values());

  let depth = 0;
  let maxParenDepth = 0;
  let collapsibleCount = 0;
  for (let i = 0; i < cleanBody.length; i++) {
    const closeIdx = pairs.get(i);
    if (closeIdx !== undefined) {
      depth += 1;
      if (depth > maxParenDepth) {
        maxParenDepth = depth;
      }
      if (depth === 1 && closeIdx - i - 1 >= minCollapseChars) {
        collapsibleCount += 1;
      }
    } else if (closeIndices.has(i) && depth > 0) {
      depth -= 1;
    }
  }

  const provisoMatches = cleanBody.match(/ただし、/g);
  return {
    parenCount: pairs.size,
    maxParenDepth,
    collapsibleCount,
    provisoCount: provisoMatches ? provisoMatches.length : 0,
  };
}

function enhanceStructureTextToken(
  token: string,
  options: StructureEnhanceOptions,
  nextIdRef: { current: number },
): string {
  const minCollapseChars = options.minCollapseChars ?? 14;
  const hasParen = token.includes('（') && token.includes('）');
  const hasProviso = options.highlightProviso && token.includes('ただし、');
  if (!hasParen && !hasProviso) {
    return token;
  }

  const pairs = hasParen ? matchBalancedFullWidthParens(token) : new Map<number, number>();
  const closeIndices = new Set<number>(pairs.values());

  const renderRange = (start: number, end: number, depth: number): string => {
    let out = '';
    let i = start;
    while (i < end) {
      const closeIdx = pairs.get(i);
      if (closeIdx !== undefined && closeIdx < end) {
        const innerLen = closeIdx - i - 1;
        const innerHtml = renderRange(i + 1, closeIdx, depth + 1);
        if (
          depth === 1 &&
          innerLen >= minCollapseChars &&
          (options.highlightParens || options.collapseParens)
        ) {
          const pid = `pg-${nextIdRef.current++}`;
          const collapsedAttr = options.collapseParens ? 'true' : 'false';
          const expandedAttr = options.collapseParens ? 'false' : 'true';
          out +=
            `<span class="paren-group paren-d1" data-paren-id="${pid}" data-collapsed="${collapsedAttr}">` +
            `<button type="button" class="paren-pill" data-paren-toggle="${pid}" aria-expanded="${expandedAttr}" title="クリックで括弧内を展開">（…${innerLen}字）</button>` +
            `<span class="paren-content">（${innerHtml}<button type="button" class="paren-close-btn" data-paren-toggle="${pid}" aria-label="この括弧を畳む" title="この括弧を畳む">−</button>）</span>` +
            '</span>';
        } else if (options.highlightParens) {
          const depthClass = `paren-d${Math.min(4, depth)}`;
          out += `<span class="paren-depth ${depthClass}">（${innerHtml}）</span>`;
        } else {
          out += `（${innerHtml}）`;
        }
        i = closeIdx + 1;
      } else {
        out += token[i];
        i += 1;
      }
    }
    return out;
  };

  if (!hasProviso) {
    return renderRange(0, token.length, 1);
  }

  // Split top-level (depth === 0) proviso clauses starting with `ただし、` through the next `。`.
  const parts: { start: number; end: number; isProviso: boolean }[] = [];
  let segStart = 0;
  let i = 0;
  let depth = 0;
  let inProviso = false;

  while (i < token.length) {
    if (pairs.has(i)) {
      depth += 1;
      i += 1;
      continue;
    }
    if (closeIndices.has(i) && depth > 0) {
      depth -= 1;
      i += 1;
      continue;
    }

    if (depth === 0 && !inProviso && token.startsWith('ただし、', i)) {
      if (i > segStart) {
        parts.push({ start: segStart, end: i, isProviso: false });
      }
      segStart = i;
      inProviso = true;
      i += 'ただし、'.length;
      continue;
    }

    if (depth === 0 && inProviso && token[i] === '。') {
      parts.push({ start: segStart, end: i + 1, isProviso: true });
      segStart = i + 1;
      inProviso = false;
      i += 1;
      continue;
    }

    i += 1;
  }

  if (segStart < token.length) {
    parts.push({ start: segStart, end: token.length, isProviso: inProviso });
  }

  return parts
    .map((part) => {
      const rendered = renderRange(part.start, part.end, 1);
      if (part.isProviso) {
        return `<span class="proviso-clause"><span class="proviso-badge">ただし書</span>${rendered}</span>`;
      }
      return rendered;
    })
    .join('');
}

/**
 * サニタイズ済み条文 HTML の本文部分に、括弧ネスト色分け・折りたたみピル・ただし書ハイライトを付与する。
 */
export function enhanceLegalStructureHtml(
  sanitizedHtml: string,
  options: StructureEnhanceOptions,
): string {
  if (
    !sanitizedHtml ||
    (!options.highlightParens && !options.collapseParens && !options.highlightProviso)
  ) {
    return sanitizedHtml;
  }

  let skipDepth = 0;
  let inFooter = false;
  let inH2 = false;
  const nextIdRef = { current: 1 };
  const chunks: string[] = [];
  const tokenRe = /(<[^>]+>|[^<]+)/g;
  let match: RegExpExecArray | null;

  while ((match = tokenRe.exec(sanitizedHtml)) !== null) {
    const token = match[0];
    if (token.startsWith('<')) {
      if (/^<\s*hr\b/i.test(token)) {
        inFooter = true;
      }
      const tagMatch = /^<\s*(\/?)\s*([a-zA-Z0-9]+)/.exec(token);
      if (tagMatch) {
        const isClosing = tagMatch[1] === '/';
        const tagName = tagMatch[2].toLowerCase();
        const selfClosing = token.endsWith('/>');
        if (tagName === 'h2' && !selfClosing) {
          inH2 = !isClosing;
        }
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

    if (inH2 && (token.includes('参照・関連規定') || token.includes('定義されている用語'))) {
      inFooter = true;
    }

    if (inFooter || skipDepth > 0) {
      chunks.push(token);
      continue;
    }

    chunks.push(enhanceStructureTextToken(token, options, nextIdRef));
  }

  return DOMPurify.sanitize(chunks.join(''), {
    USE_PROFILES: { html: true },
    ADD_ATTR: READER_SANITIZE_ATTRS,
  });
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
    ADD_ATTR: READER_SANITIZE_ATTRS,
  });
}
