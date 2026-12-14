"""Unit tests for law2markdown dataset module."""

import json
import tempfile
from pathlib import Path

import pyarrow.parquet as pq

from law2markdown.dataset import (
    collect_article_records,
    create_markdown_tar_zst,
    export_articles_parquet,
    export_summary_json,
    generate_dataset_card,
    parse_frontmatter,
)


def test_parse_frontmatter() -> None:
    text = """---
title: "テスト法律 第一条"
law_id: "123TEST"
outbound_references:
  - "art_002_第二条"
  - "art_003_第三条"
inbound_references: []
---

# 第一条
本文テキストです。
"""
    meta, body = parse_frontmatter(text)
    assert meta["title"] == "テスト法律 第一条"
    assert meta["law_id"] == "123TEST"
    assert meta["outbound_references"] == ["art_002_第二条", "art_003_第三条"]
    assert meta["inbound_references"] == []
    assert "# 第一条\n本文テキストです。" in body


def test_collect_and_export_parquet() -> None:
    with tempfile.TemporaryDirectory() as tmpdir:
        kb_dir = Path(tmpdir) / "test_law"
        art_dir = kb_dir / "articles"
        art_dir.mkdir(parents=True)

        sample_article = art_dir / "art_001_第一条.md"
        sample_article.write_text(
            """---
title: "テスト法 第一条"
law_id: "999TEST"
law_num: "令和四年法律第一号"
article_num: "1"
hierarchy_path: "テスト法 > 第一条"
outbound_references: []
inbound_references: []
defined_terms: ["テスト用語"]
child_anchors:
  - id: "p1"
    level: "paragraph"
    label: "第1項"
    start_offset: 10
    end_offset: 50
---

<a id="p1"></a>テスト本文
""",
            encoding="utf-8",
        )

        records = collect_article_records(Path(tmpdir))
        assert len(records) == 1
        rec = records[0]
        assert rec.law_id == "999TEST"
        assert rec.title == "テスト法 第一条"
        assert rec.defined_terms == ["テスト用語"]
        assert "p1" in rec.child_anchors_json

        parquet_out = Path(tmpdir) / "output.parquet"
        export_articles_parquet(records, parquet_out)
        assert parquet_out.exists()

        table = pq.read_table(parquet_out)
        assert table.num_rows == 1
        assert "hierarchy_path" in table.column_names
        assert table["law_id"][0].as_py() == "999TEST"


def test_create_markdown_archive() -> None:
    with tempfile.TemporaryDirectory() as tmpdir:
        src = Path(tmpdir) / "kb"
        src.mkdir()
        (src / "test.md").write_text("hello law", encoding="utf-8")

        archive_out = Path(tmpdir) / "kb.tar.zst"
        res_path = create_markdown_tar_zst(src, archive_out)
        assert res_path.exists()
        assert res_path.stat().st_size > 0


def test_generate_dataset_card() -> None:
    card = generate_dataset_card(14, 500)
    assert "Chottokun/japan-laws-md" in card
    assert "**収録法令数**: 14 件" in card
    assert "**総条文レコード数**: 500 条" in card


def test_collect_skips_index_and_exports_deduped_summary_json() -> None:
    with tempfile.TemporaryDirectory() as tmpdir:
        art_dir = Path(tmpdir) / "law_a" / "articles"
        art_dir.mkdir(parents=True)
        (art_dir / "index.md").write_text(
            "---\ntitle: 'テスト法 目次'\nlaw_id: '129AC0000000089_20250401_001'\n---\n目次",
            encoding="utf-8",
        )
        (art_dir / "art_001_第一条.md").write_text(
            """---
title: "テスト法 第一条"
law_id: "129AC0000000089_20250401_001"
law_num: "明治二十九年法律第八十九号"
article_num: "1"
hierarchy_path: "テスト法 > 第一条"
outbound_references: ["art_002_第二条"]
inbound_references: []
defined_terms: ["契約"]
---
本文1
""",
            encoding="utf-8",
        )

        art_dir_v2 = Path(tmpdir) / "law_a_2" / "articles"
        art_dir_v2.mkdir(parents=True)
        (art_dir_v2 / "art_001_第一条.md").write_text(
            """---
title: "テスト法 第一条"
law_id: "129AC0000000089_20260401_002"
law_num: "明治二十九年法律第八十九号"
article_num: "1"
hierarchy_path: "テスト法 > 第一条"
outbound_references: []
inbound_references: []
defined_terms: ["契約", "債権"]
---
本文2
""",
            encoding="utf-8",
        )

        records = collect_article_records(Path(tmpdir))
        assert len(records) == 2

        summary_path = Path(tmpdir) / "laws_summary.json"
        export_summary_json(records, summary_path)
        data = json.loads(summary_path.read_text(encoding="utf-8"))

        assert len(data["catalog"]) == 2
        assert data["analytics"]["totalLaws"] == 1
        assert data["analytics"]["totalLawVersions"] == 2
        assert data["analytics"]["totalArticles"] == 2
        assert data["analytics"]["totalOutboundEdges"] == 1
        assert data["analytics"]["totalDefinedTerms"] == 3
        assert len(data["analytics"]["topLawsByArticles"]) == 1
        assert len(data["analytics"]["topLawsByTerms"]) == 1


def test_parse_frontmatter_matches_yaml_and_fallbacks() -> None:
    import yaml

    from law2markdown.models import ArticleContent, ChildAnchor, LawMetadata
    from law2markdown.renderer.frontmatter import render_article_frontmatter

    meta = LawMetadata(
        law_num_text="令和元年法律第一号",
        title="テスト「法」",
        title_kana="てすとほう",
        law_id="501AC0000000001",
        promulgate_date="令和元年五月一日",
        enforce_date="令和二年四月一日",
        amend_law_title="改正法",
        amend_law_num="令和二年法律第二号",
        law_type="Act",
    )
    art = ArticleContent(
        article_id="art_001_第一条",
        num="1",
        title="第一条",
        caption="（目的）",
        chapter="第一章　総則",
        hierarchy_path="テスト法 > 第一章　総則 > 第一条（目的）",
        outbound_references=["art_002_第二条"],
        inbound_references=[],
        external_references=["322AC0000000049#art_032_第三十二条"],
        defined_terms=["労働者"],
        child_anchors=[
            ChildAnchor(id="p1", level="paragraph", label="第1項", start_offset=10, end_offset=50)
        ],
    )
    fm = render_article_frontmatter(meta, art, timestamp="2026-01-01T00:00:00+00:00")
    md_doc = f"{fm}\n\n# 第一条\n本文---\n段落\n"

    fm_raw = fm.split("---\n", 1)[1].rsplit("\n---", 1)[0]
    expected_meta = yaml.safe_load(fm_raw)
    parsed_meta, parsed_body = parse_frontmatter(md_doc)
    assert parsed_meta == expected_meta
    assert parsed_body == "# 第一条\n本文---\n段落\n"

    # Fallback on YAML flow lists and multiline literal scalars
    fallback_doc = """---
title: "テスト法"
tags: [law, Act]
note: |
  複数行の
  コメント
extra: null
---

本文
"""
    fb_meta, fb_body = parse_frontmatter(fallback_doc)
    assert fb_meta["tags"] == ["law", "Act"]
    assert fb_meta["note"] == "複数行の\nコメント\n"
    assert fb_meta["extra"] is None
    assert fb_body == "本文\n"
