"""Tests for reference analyzer and citation graph builder."""

from law2markdown.analyzer.reference import (
    build_reference_graph,
    extract_references_from_text,
    kanji_to_int,
)
from law2markdown.models import ArticleContent, LawMetadata
from law2markdown.renderer.frontmatter import render_article_frontmatter
from law2markdown.renderer.markdown import render_article_markdown


def test_kanji_to_int():
    assert kanji_to_int("一") == 1
    assert kanji_to_int("十二") == 12
    assert kanji_to_int("百二十三") == 123
    assert kanji_to_int("四百三十六") == 436
    assert kanji_to_int("二千十五") == 2015


def test_extract_references():
    text = (
        "労働条件については、前条の規定によるほか、第十二条及び第百二十三条第一項の規定を準用する。"
        "詳細は政令で定める。"
    )
    refs = extract_references_from_text(text)
    assert "前条" in refs["relative"]
    assert "第十二条" in refs["articles"]
    assert "第百二十三条" in refs["articles"]
    assert any("政令で定める" in d for d in refs["delegations"])


def test_build_reference_graph():
    # Art 1 refers to Art 2 and has "次条"
    # Art 2 refers to "前条" (which resolves to Art 1)
    # Art 3 refers to Art 1
    art1 = ArticleContent(
        article_id="art_001_第一条",
        num="1",
        title="第一条",
        caption="（目的）",
    )
    art2 = ArticleContent(
        article_id="art_002_第二条",
        num="2",
        title="第二条",
        caption="（定義）",
    )
    art3 = ArticleContent(
        article_id="art_003_第三条",
        num="3",
        title="第三条",
        caption="（適用）",
    )
    # Give articles paragraph text
    from law2markdown.models import ParagraphContent

    art1.paragraphs = [
        ParagraphContent(sentences=["第一条本文。第二条の基準に従う。詳細は次条による。"])
    ]
    art2.paragraphs = [ParagraphContent(sentences=["前条の規定に基づく。"])]
    art3.paragraphs = [ParagraphContent(sentences=["第一条を準用する。"])]

    articles = [art1, art2, art3]
    build_reference_graph(articles)

    # Check art1
    assert "art_002_第二条" in art1.outbound_references
    assert "art_002_第二条" in art1.inbound_references
    assert "art_003_第三条" in art1.inbound_references

    # Check art2
    assert "art_001_第一条" in art2.outbound_references
    assert "art_001_第一条" in art2.inbound_references

    # Check Frontmatter output
    meta = LawMetadata(title="テスト法")
    fm = render_article_frontmatter(meta, art1)
    assert "outbound_references:" in fm
    assert '  - "art_002_第二条"' in fm
    assert "inbound_references:" in fm
    assert '  - "art_003_第三条"' in fm

    # Check Markdown body output (appended reference section, ASIS body preserved)
    md = render_article_markdown(meta, art1, articles_map={a.article_id: a for a in articles})
    assert "## 参照・関連規定" in md
    assert "[第二条（定義）](./art_002_第二条.md)" in md


def test_mask_quoted_segments_prevents_false_positives():
    from law2markdown.analyzer.reference import mask_quoted_segments

    text = "第一条中「第二条及び「第三条」」とあるのは「第四条」と読み替える。"
    masked = mask_quoted_segments(text)
    assert len(masked) == len(text)
    assert "第二条" not in masked
    assert "第三条" not in masked
    assert "第四条" not in masked
    assert masked.startswith("第一条中「")


def test_build_reference_graph_ignores_quotes_and_foreign_laws():
    from law2markdown.models import ParagraphContent

    art1 = ArticleContent(
        article_id="art_001_第一条",
        num="1",
        title="第一条",
        paragraphs=[
            ParagraphContent(
                xml_num="1",
                sentences=[
                    "民法第二条及び第三条の規定にかかわらず、第五条中「第四条」とあるのは「第一条」とする。"
                ],
            )
        ],
    )
    art2 = ArticleContent(article_id="art_002_第二条", num="2", title="第二条")
    art3 = ArticleContent(article_id="art_003_第三条", num="3", title="第三条")
    art4 = ArticleContent(article_id="art_004_第四条", num="4", title="第四条")
    art5 = ArticleContent(article_id="art_005_第五条", num="5", title="第五条")

    build_reference_graph([art1, art2, art3, art4, art5])

    # 民法第二条・第三条（並列継承）と引用句内の第四条は自法令参照に含めない
    assert art1.outbound_references == ["art_005_第五条"]


def test_compound_relative_and_range_references():
    from law2markdown.models import ItemContent, ParagraphContent

    art1 = ArticleContent(
        article_id="art_001_第一条",
        num="1",
        title="第一条",
        paragraphs=[
            ParagraphContent(xml_num="1", sentences=["第一項の規定。"]),
            ParagraphContent(
                xml_num="2",
                sentences=["前項の規定により、次に掲げる事項を定める。"],
                items=[
                    ItemContent(num="1", title="一", sentences=["第一号の基準。"]),
                    ItemContent(num="2", title="二", sentences=["前号に準ずる基準。"]),
                ],
            ),
        ],
    )
    art2 = ArticleContent(
        article_id="art_002_第二条",
        num="2",
        title="第二条",
        paragraphs=[
            ParagraphContent(
                xml_num="1",
                sentences=[
                    "第一条第二項第一号及び同条第一項の規定並びに第三条から第五条までの規定を適用する。"
                ],
            )
        ],
    )
    art3 = ArticleContent(article_id="art_003_第三条", num="3", title="第三条")
    art4 = ArticleContent(article_id="art_004_第四条", num="4", title="第四条")
    art5 = ArticleContent(article_id="art_005_第五条", num="5", title="第五条")

    build_reference_graph([art1, art2, art3, art4, art5])

    # art2 should reference art1, art3, art4, art5 (range expansion)
    assert set(art2.outbound_references) == {
        "art_001_第一条",
        "art_003_第三条",
        "art_004_第四条",
        "art_005_第五条",
    }

    # Verify structured_references include paragraph & item anchors
    anchors = {
        (r.article_id, r.paragraph_num, r.item_num, r.anchor_id) for r in art2.structured_references
    }
    assert ("art_001_第一条", 2, "1", "p2-i1") in anchors
    assert ("art_001_第一条", 1, "", "p1") in anchors

    # art1 paragraph 2 references paragraph 1 via 前項 (self-article ref)
    assert art1.outbound_references == []
    art1_anchors = {
        (r.article_id, r.paragraph_num, r.anchor_id) for r in art1.structured_references
    }
    assert ("art_001_第一条", 1, "p1") in art1_anchors
    assert ("art_001_第一条", 2, "p2-i1") in art1_anchors


def test_bracket_depth_context_inheritance():
    from law2markdown.models import ParagraphContent

    art1 = ArticleContent(
        article_id="art_001_第一条",
        num="1",
        title="第一条",
        paragraphs=[
            ParagraphContent(xml_num="1", sentences=["第一項"]),
            ParagraphContent(xml_num="2", sentences=["第二項"]),
        ],
    )
    art2 = ArticleContent(
        article_id="art_002_第二条",
        num="2",
        title="第二条",
        paragraphs=[
            ParagraphContent(
                xml_num="1",
                sentences=[
                    "第三条第一項（第一条第二項において準用する場合を含む。）及び第二項の規定"
                ],
            )
        ],
    )
    art3 = ArticleContent(
        article_id="art_003_第三条",
        num="3",
        title="第三条",
        paragraphs=[
            ParagraphContent(xml_num="1", sentences=["第一項"]),
            ParagraphContent(xml_num="2", sentences=["第二項"]),
        ],
    )

    build_reference_graph([art1, art2, art3])

    # 括弧内の第一条第二項に影響されず、括弧後の「及び第二項」は第三条第二項を継承すべき
    anchors = {(r.article_id, r.paragraph_num) for r in art2.structured_references}
    assert ("art_003_第三条", 1) in anchors
    assert ("art_001_第一条", 2) in anchors
    assert ("art_003_第三条", 2) in anchors


def test_real_law_regression_cases():
    from law2markdown.analyzer.reference import mask_quoted_segments
    from law2markdown.models import ParagraphContent

    art1 = ArticleContent(
        article_id="art_001_第一条",
        num="1",
        title="第一条",
        paragraphs=[ParagraphContent(xml_num="1", sentences=["第一項。"])],
    )
    art2 = ArticleContent(
        article_id="art_002_第二条",
        num="2",
        title="第二条",
        paragraphs=[
            ParagraphContent(xml_num="1", sentences=["第一項。"]),
            ParagraphContent(xml_num="2", sentences=["第二項。"]),
            ParagraphContent(xml_num="3", sentences=["第三項。"]),
        ],
    )
    art3 = ArticleContent(
        article_id="art_003_第三条",
        num="3",
        title="第三条",
        paragraphs=[
            ParagraphContent(
                xml_num="1",
                sentences=["第一条から第二条まで、次項の規定を適用する。"],
            ),
            ParagraphContent(
                xml_num="2",
                sentences=[
                    "第一条（第二号に係る部分に限る。）の規定にかかわらず、"
                    "前条第二項の規定は、前項の代理人について準用し、同条第三項を適用する。"
                ],
            ),
        ],
    )

    build_reference_graph([art1, art2, art3])

    refs = {(r.article_id, r.paragraph_num, r.item_num) for r in art3.structured_references}
    # 次項 must anchor to art3 paragraph 2, not art2
    assert ("art_003_第三条", 2, "") in refs
    assert ("art_002_第二条", 2, "") in refs
    # 同条第三項 must inherit art2 (from 前条), not art3 (from intervening 前項)
    assert ("art_002_第二条", 3, "") in refs
    # Bracketed item ref on art1 must NOT inherit art3's current paragraph (2)
    assert ("art_001_第一条", 2, "2") not in refs
    assert ("art_001_第一条", None, "2") in refs

    # Intentional double opening quote in yomikae must not mask trailing text
    masked = mask_quoted_segments(
        "第一条中「「取締役会」とあるのは「「清算人会」と、同条第二項中「A」とあるのは「B」"
    )
    assert "同条第二項中" in masked


def test_foreign_alias_and_bare_parent_law_filtering():
    from law2markdown.models import ParagraphContent

    art1 = ArticleContent(
        article_id="art_001_第一条",
        num="1",
        title="第一条",
        paragraphs=[
            ParagraphContent(
                xml_num="1",
                sentences=[
                    "労働基準法（以下「法」という。）第三十二条、法第六条第三号及び令第二条第一項の規定並びに本法第六条を適用する。"
                ],
            )
        ],
    )
    art6 = ArticleContent(
        article_id="art_006_第六条",
        num="6",
        title="第六条",
        paragraphs=[ParagraphContent(xml_num="1", sentences=["本文。"])],
    )

    build_reference_graph([art1, art6])

    # Standalone 法/令 and 労働基準法（以下「法」という。） must be treated as foreign, not local
    # 本法第六条 remains local
    assert art1.outbound_references == ["art_006_第六条"]
    local_nums = {r.article_num for r in art1.structured_references if not r.law_id}
    assert local_nums == {"6"}
    assert len([r for r in art1.structured_references if not r.law_id]) == 1
