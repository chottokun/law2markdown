import { describe, expect, it } from 'vitest';
import {
  analyzeLegalStructure,
  annotateDefinedTermsHtml,
  classifyMarkdownHref,
  enhanceLegalStructureHtml,
  parseChildAnchors,
  parseMarkdownArticleHref,
  rewriteRelativeMarkdownLinksHtml,
} from './readerEnhancer';

describe('parseChildAnchors', () => {
  it('parses valid child anchor JSON arrays and rejects invalid inputs', () => {
    expect(
      parseChildAnchors(
        JSON.stringify([
          { id: 'p1', level: 'paragraph', label: '第1項', start_offset: 0, end_offset: 20 },
          { id: 'p1-i1', level: 'item', label: '第一号' },
        ]),
      ),
    ).toEqual([
      { id: 'p1', level: 'paragraph', label: '第1項', start_offset: 0, end_offset: 20 },
      { id: 'p1-i1', level: 'item', label: '第一号', start_offset: undefined, end_offset: undefined },
    ]);

    expect(parseChildAnchors(undefined)).toEqual([]);
    expect(parseChildAnchors('not-json')).toEqual([]);
  });
});

describe('parseMarkdownArticleHref', () => {
  it('parses internal, external, and anchor-only markdown links', () => {
    expect(parseMarkdownArticleHref('./art_002_第二条.md#p2')).toEqual({
      isExternal: false,
      dirName: null,
      articleNum: '2',
      anchorId: 'p2',
    });

    expect(parseMarkdownArticleHref('art_032_2_第三十二条の二.md')).toEqual({
      isExternal: false,
      dirName: null,
      articleNum: '32_2',
      anchorId: null,
    });

    expect(
      parseMarkdownArticleHref('../../労働基準法/articles/art_032_第三十二条.md#p1'),
    ).toEqual({
      isExternal: true,
      dirName: '労働基準法',
      articleNum: '32',
      anchorId: 'p1',
    });

    expect(parseMarkdownArticleHref('#p3-i2')).toEqual({
      isExternal: false,
      dirName: null,
      articleNum: null,
      anchorId: 'p3-i2',
    });

    expect(parseMarkdownArticleHref('https://laws.e-gov.go.jp/document')).toBeNull();
  });
});

describe('annotateDefinedTermsHtml', () => {
  it('highlights defined terms in plain text without touching links, code, or headings', () => {
    const html =
      '<h1>労働基準法 第一条</h1>' +
      '<p><a href="./art_009_第九条.md">労働者</a>とは、事業に使用される者及び労働契約当事者をいう。</p>' +
      '<code>労働契約</code>';
    const map = new Map<string, string>([
      ['労働者', '9'],
      ['労働契約', '2'],
      ['労働', '1'],
    ]);

    const annotated = annotateDefinedTermsHtml(html, map);
    // Inside <a> and <code> and <h1> must NOT be wrapped in <mark>
    expect(annotated).toContain('<a href="./art_009_第九条.md">労働者</a>');
    expect(annotated).toContain('<code>労働契約</code>');
    // Longest match in plain text wraps 労働契約 rather than shorter 労働
    expect(annotated).toContain(
      '<mark class="term-inline" data-term="労働契約" data-def-article="2" tabindex="0">労働契約</mark>',
    );
  });
});

describe('analyzeLegalStructure & enhanceLegalStructureHtml', () => {
  it('computes parenthesis depth, collapsible count, and proviso count while ignoring footer', () => {
    const raw = [
      '### （目的）',
      '# テスト法 第一条',
      '**階層文脈**: [テスト法](../index.md) > 本則',
      '',
      '<a id="p1"></a>事業者は、規定（前項の規定（政令で定めるもの（軽微なもの）を除く。）を含む。）に従う。ただし、災害時は、この限りでない。',
      '',
      '---',
      '## 参照・関連規定',
      '（（（（フッター））））ただし、無視。',
    ].join('\n');

    const stats = analyzeLegalStructure(raw);
    expect(stats.parenCount).toBe(3);
    expect(stats.maxParenDepth).toBe(3);
    expect(stats.collapsibleCount).toBe(1);
    expect(stats.provisoCount).toBe(1);
  });

  it('wraps nested parens, collapse pills, and depth-0 proviso clauses safely while preserving attrs across annotateDefinedTermsHtml', () => {
    const html =
      '<p>事業者は、申請（前条の規定（政令で定める手続を含む。）ただし、特別の場合を除く。）をする。ただし、やむを得ない場合は省略できる。</p>' +
      '<hr><h2>参照・関連規定</h2><p>（フッターの長大な括弧書きで無視されるべきテキスト）ただし、無視。</p>';

    const structured = enhanceLegalStructureHtml(html, {
      highlightParens: true,
      collapseParens: true,
      highlightProviso: true,
    });

    expect(structured).toContain('data-collapsed="true"');
    expect(structured).toContain('class="paren-pill"');
    expect(structured).toContain('class="paren-depth paren-d2"');
    // Only top-level ただし、 should be wrapped as proviso-clause, not nested inside parens
    const provisoCount = (structured.match(/class="proviso-clause"/g) ?? []).length;
    expect(provisoCount).toBe(1);
    // Footer must remain untouched
    expect(structured).toContain('（フッターの長大な括弧書きで無視されるべきテキスト）ただし、無視。');

    // Combining with annotateDefinedTermsHtml keeps data-paren-toggle and skips buttons
    const combined = annotateDefinedTermsHtml(
      structured,
      new Map([['事業者', '2'], ['字', '3']]),
    );
    expect(combined).toContain('data-paren-toggle="pg-1"');
    expect(combined).toContain('aria-expanded="false"');
    expect(combined).toContain('<mark class="term-inline" data-term="事業者" data-def-article="2" tabindex="0">事業者</mark>');
    expect(combined).not.toMatch(/<button[^>]*>[^<]*<mark/);

    // Unbalanced parens and script tags stay safe
    const unbalanced = enhanceLegalStructureHtml('<p>閉じていない（括弧<script>alert(1)</script></p>', {
      highlightParens: true,
      collapseParens: true,
      highlightProviso: true,
    });
    expect(unbalanced).toContain('閉じていない（括弧');
    expect(unbalanced).not.toContain('<script');
  });
});

describe('classifyMarkdownHref & rewriteRelativeMarkdownLinksHtml', () => {
  it('classifies law_index, definitions, article, unsupported_md, and ignores external URLs and SPA routes', () => {
    expect(classifyMarkdownHref('../index.md')).toEqual({
      kind: 'law_index',
      isExternal: false,
      dirName: null,
      articleNum: null,
      anchorId: null,
      label: 'index.md',
    });
    expect(classifyMarkdownHref('../../労働基準法/index.md')).toEqual({
      kind: 'law_index',
      isExternal: true,
      dirName: '労働基準法',
      articleNum: null,
      anchorId: null,
      label: '労働基準法',
    });
    expect(classifyMarkdownHref('../../%E5%8A%B4%E5%83%8D%E5%9F%BA%E6%BA%96%E6%B3%95/index.md')).toEqual({
      kind: 'law_index',
      isExternal: true,
      dirName: '労働基準法',
      articleNum: null,
      anchorId: null,
      label: '労働基準法',
    });
    expect(classifyMarkdownHref('../definitions.md#%E5%8A%B4%E5%83%8D%E8%80%85')).toEqual({
      kind: 'definitions',
      isExternal: false,
      dirName: null,
      articleNum: null,
      anchorId: '労働者',
      label: '労働者',
    });
    expect(classifyMarkdownHref('../appendix/table_001_別表第一.md')).toEqual({
      kind: 'unsupported_md',
      isExternal: false,
      dirName: null,
      articleNum: null,
      anchorId: null,
      label: 'table_001_別表第一.md',
    });
    expect(classifyMarkdownHref('./art_002_第二条.md#p2')).toEqual({
      kind: 'article',
      isExternal: false,
      dirName: null,
      articleNum: '2',
      anchorId: 'p2',
      label: '2',
    });
    expect(classifyMarkdownHref('https://laws.e-gov.go.jp/document')).toBeNull();
    expect(classifyMarkdownHref('#/viewer?law=X')).toBeNull();
  });

  it('rewrites relative .md hrefs to SPA hash routes while preserving data-md-href, id anchors, and https links', () => {
    const html = [
      '<p><a id="p1"></a><strong>階層文脈</strong>: <a href="../index.md">日本国憲法</a></p>',
      '<p><a href="./art_002_第二条.md#p2">第二条</a></p>',
      '<p><a href="../../%E5%8A%B4%E5%83%8D%E5%9F%BA%E6%BA%96%E6%B3%95/index.md">労働基準法</a></p>',
      '<p><a href="../definitions.md#%E4%BA%8B%E6%A5%AD%E5%A0%B4">事業場</a></p>',
      '<p><a href="../appendix/table_001_%E5%88%A5%E8%A1%A8%E7%AC%AC%E4%B8%80.md">別表第一</a></p>',
      '<p><a href="https://laws.e-gov.go.jp/document">e-Gov</a></p>',
    ].join('');

    const out = rewriteRelativeMarkdownLinksHtml(html, {
      currentLawId: '321CONSTITUTION',
      currentArticleNum: '1',
      resolveExternalLawId: (dir) => (dir === '労働基準法' ? '322AC0000000049' : null),
      termToDefArticle: new Map([['事業場', '9']]),
    });

    expect(out).not.toMatch(/\shref="[^"]*\.md/);
    expect(out).toContain('<a id="p1"></a>');
    expect(out).toContain('href="#/viewer?law=321CONSTITUTION"');
    expect(out).toContain('data-md-href="../index.md"');
    expect(out).toContain('href="#/viewer?law=321CONSTITUTION&amp;article=2"');
    expect(out).toContain('href="#/viewer?law=322AC0000000049"');
    expect(out).toContain('href="#/viewer?law=321CONSTITUTION&amp;article=9"');
    expect(out).toContain('href="https://laws.e-gov.go.jp/document"');
  });
});
