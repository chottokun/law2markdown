"""Tests for legal definition analyzer and definitions.md generator."""

from law2markdown.analyzer.definition import (
    build_definition_registry,
    extract_definitions_from_text,
)
from law2markdown.models import ArticleContent, LawMetadata, ParagraphContent
from law2markdown.renderer.frontmatter import render_definitions_frontmatter
from law2markdown.renderer.markdown import render_article_markdown, render_definitions_markdown


def test_extract_definitions_from_text():
    text1 = (
        "この法律において「労働者」とは、職業の種類を問わず、"
        "事業又は事務所に使用される者で、賃金を支払われる者をいう。"
    )
    defs1 = extract_definitions_from_text(text1)
    assert len(defs1) == 1
    assert defs1[0].term == "労働者"
    assert "事業又は事務所に使用される者で" in defs1[0].definition_text

    text2 = "労働条件通知書（以下「通知書」という。）を交付しなければならない。"
    defs2 = extract_definitions_from_text(text2)
    assert len(defs2) == 1
    assert defs2[0].term == "通知書"


def test_build_definition_registry():
    art1 = ArticleContent(
        article_id="art_001_第一条",
        num="1",
        title="第一条",
        paragraphs=[
            ParagraphContent(
                sentences=[
                    "この法律において「賃金」とは、労働の対償として使用者が労働者に支払うすべてのものをいう。"
                ]
            )
        ],
    )
    art2 = ArticleContent(
        article_id="art_002_第二条",
        num="2",
        title="第二条",
        paragraphs=[
            ParagraphContent(
                sentences=["使用者は、労働者に対して適正な賃金を支払わなければならない。"]
            )
        ],
    )

    articles = [art1, art2]
    registry = build_definition_registry(articles)

    assert len(registry) == 1
    assert registry[0].term == "賃金"
    assert registry[0].article_id == "art_001_第一条"

    assert "賃金" in art1.defined_terms
    assert "賃金" in art2.referenced_terms

    # Test rendering definitions.md
    meta = LawMetadata(title="テスト法", law_id="322AC0000000049")
    fm = render_definitions_frontmatter(meta, timestamp="2026-11-08T00:00:00Z")
    assert "type: law_definitions" in fm
    assert 'title: "テスト法 用語定義レジストリ"' in fm

    md = render_definitions_markdown(meta, registry)
    assert "# テスト法 用語定義レジストリ" in md
    assert '<a id="賃金"></a>' in md
    assert "[第一条](./articles/art_001_第一条.md)" in md

    # Test article markdown has definitions section
    art2_md = render_article_markdown(meta, art2, definitions=registry)
    assert "## 定義用語" in art2_md
    assert "[賃金](../definitions.md#賃金)" in art2_md


def test_scoped_definitions_chapter_and_article_override():
    from law2markdown.analyzer.definition import resolve_effective_definitions

    art1 = ArticleContent(
        article_id="art_001_第一条",
        num="1",
        title="第一条",
        chapter="第一章　総則",
        paragraphs=[
            ParagraphContent(
                sentences=["この法律において「事業者」とは、事業を行うすべての者をいう。"]
            )
        ],
    )
    art2 = ArticleContent(
        article_id="art_002_第二条",
        num="2",
        title="第二条",
        chapter="第二章　特則",
        paragraphs=[
            ParagraphContent(
                sentences=[
                    "この章において「事業者」とは、大規模な事業を行う者をいう。"
                    "また、特定契約（この条において「特約」という。）を締結できる。"
                ]
            )
        ],
    )
    art3 = ArticleContent(
        article_id="art_003_第三条",
        num="3",
        title="第三条",
        chapter="第二章　特則",
        paragraphs=[
            ParagraphContent(sentences=["事業者は、特約の有無にかかわらず報告しなければならない。"])
        ],
    )
    art4 = ArticleContent(
        article_id="art_004_第四条",
        num="4",
        title="第四条",
        chapter="第三章　雑則",
        paragraphs=[ParagraphContent(sentences=["事業者は、記録を保存しなければならない。"])],
    )

    registry = build_definition_registry([art1, art2, art3, art4])

    # 事業者は全法と第二章の2つが保持される
    biz_defs = [d for d in registry if d.term == "事業者"]
    assert len(biz_defs) == 2
    assert {d.scope_level for d in biz_defs} == {"law", "chapter"}

    # art3（第二章）では第二章の「事業者」が有効、art2限りの「特約」は参照対象にならない
    eff_art3 = resolve_effective_definitions(art3, registry)
    assert eff_art3["事業者"].article_id == "art_002_第二条"
    assert "特約" not in eff_art3
    assert "事業者" in art3.referenced_terms
    assert "特約" not in art3.referenced_terms

    # art4（第三章）では全法スコープの「事業者」(第一条) が有効
    eff_art4 = resolve_effective_definitions(art4, registry)
    assert eff_art4["事業者"].article_id == "art_001_第一条"
    assert "事業者" in art4.referenced_terms
