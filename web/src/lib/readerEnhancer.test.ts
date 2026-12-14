import { describe, expect, it } from 'vitest';
import {
  annotateDefinedTermsHtml,
  parseChildAnchors,
  parseMarkdownArticleHref,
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
