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


def test_yomikae_parquet_macro_graph_and_integrity_summary() -> None:
    from law2markdown.analyzer.integrity import IntegrityIssue, IntegrityReport
    from law2markdown.dataset import export_integrity_summary_json

    with tempfile.TemporaryDirectory() as tmpdir:
        base = Path(tmpdir)

        # Law A (省令) citing Law B (法律) + having yomikae.json
        law_a_dir = base / "施行規則A"
        (law_a_dir / "articles").mkdir(parents=True)
        (law_a_dir / "yomikae.json").write_text(
            json.dumps(
                {
                    "law_id": "501M60000000001",
                    "rules": [
                        {
                            "source_article_id": "art_001_第一条",
                            "source_paragraph": 1,
                            "target_law_id": "322AC0000000049",
                            "target_article_num": "32",
                            "target_paragraph": None,
                            "before_text": "使用者",
                            "after_text": "特定使用者",
                            "kind": "inline",
                        }
                    ],
                },
                ensure_ascii=False,
            ),
            encoding="utf-8",
        )
        (law_a_dir / "articles" / "art_001_第一条.md").write_text(
            """---
title: "施行規則A 第一条"
law_id: "501M60000000001"
law_num: "令和元年厚生労働省令第一号"
article_num: "1"
hierarchy_path: "施行規則A > 第一条"
outbound_references: []
inbound_references: []
external_references:
  - "322AC0000000049#art_032_第三十二条"
---
本文A
""",
            encoding="utf-8",
        )

        # Law B (法律)
        law_b_dir = base / "労働基準法"
        (law_b_dir / "articles").mkdir(parents=True)
        (law_b_dir / "articles" / "art_032_第三十二条.md").write_text(
            """---
title: "労働基準法 第三十二条"
law_id: "322AC0000000049"
law_num: "昭和二十二年法律第四十九号"
article_num: "32"
hierarchy_path: "労働基準法 > 第三十二条"
outbound_references: []
inbound_references: []
---
本文B
""",
            encoding="utf-8",
        )

        records = collect_article_records(base)
        assert len(records) == 2
        rec_a = next(r for r in records if r.law_id == "501M60000000001")
        parsed_rules = json.loads(rec_a.yomikae_rules_json)
        assert len(parsed_rules) == 1
        assert parsed_rules[0]["after_text"] == "特定使用者"

        pq_path = base / "laws.parquet"
        export_articles_parquet(records, pq_path)
        table = pq.read_table(pq_path)
        assert "yomikae_rules_json" in table.column_names

        summary_path = base / "laws_summary.json"
        export_summary_json(records, summary_path)
        summary = json.loads(summary_path.read_text(encoding="utf-8"))
        analytics = summary["analytics"]
        assert analytics["totalExternalEdges"] == 1
        type_map = {d["lawType"]: d["count"] for d in analytics["lawTypeDistribution"]}
        assert type_map["法律"] == 1
        assert type_map["府省令"] == 1
        assert analytics["topLawsByExternalInbound"][0]["law_id"] == "322AC0000000049"
        assert analytics["topLawsByExternalOutbound"][0]["law_id"] == "501M60000000001"
        macro = summary["macroGraph"]
        assert {n["law_id"] for n in macro["nodes"]} == {"501M60000000001", "322AC0000000049"}
        assert macro["edges"] == [
            {"source": "501M60000000001", "target": "322AC0000000049", "weight": 1}
        ]

        # Integrity summary capping and Japanese article_num extraction
        issues = [
            IntegrityIssue(
                category="missing_ref_target",
                severity="error",
                law_id="501M60000000001",
                law_title="施行規則A",
                location="第十二条の二 第1項",
                message="参照先がありません",
                evidence="第99条",
            ),
            IntegrityIssue(
                category="missing_ref_target",
                severity="error",
                law_id="501M60000000001",
                law_title="施行規則A",
                location="第十三条",
                message="参照先がありません2",
                evidence="第98条",
            ),
            IntegrityIssue(
                category="unbalanced_brackets",
                severity="warning",
                law_id="322AC0000000049",
                law_title="労働基準法",
                location="第三十二条 第2項",
                message="括弧不一致",
                evidence="（",
            ),
        ]
        report = IntegrityReport(laws_checked=2, articles_checked=2, issues=issues)
        int_path = base / "laws_integrity.json"
        export_integrity_summary_json(report, int_path, max_issues_per_category=1)
        int_data = json.loads(int_path.read_text(encoding="utf-8"))
        assert int_data["laws_checked"] == 2
        assert int_data["total_issues"] == 3
        assert int_data["counts_by_category"] == {
            "missing_ref_target": 2,
            "unbalanced_brackets": 1,
        }
        assert len(int_data["issues"]) == 2
        missing_issue = next(i for i in int_data["issues"] if i["category"] == "missing_ref_target")
        assert missing_issue["article_num"] == "12_2"
        assert int_data["top_laws"][0]["law_id"] == "501M60000000001"
        assert int_data["top_laws"][0]["total"] == 2


def test_law_complexity_helpers_and_summary_export() -> None:
    from law2markdown.dataset import (
        _article_body_char_count,
        _max_paren_depth,
        _parse_promulgation_year,
    )

    # Promulgation year parsing
    assert _parse_promulgation_year("明治二十九年法律第八十九号") == 1896
    assert _parse_promulgation_year("大正十一年法律第一号") == 1922
    assert _parse_promulgation_year("昭和二十二年法律第四十九号") == 1947
    assert _parse_promulgation_year("平成十七年法律第八十六号") == 2005
    assert _parse_promulgation_year("令和元年法律第一号") == 2019
    assert _parse_promulgation_year("令和6年政令第12号") == 2024
    assert _parse_promulgation_year("不明な法令番号") is None

    # Body char count & parenthesis nesting depth (footer ignored)
    sample_body = (
        '<a id="p1"></a>甲（乙（丙（丁）ホ）ヘ）とする。\n'
        "## 参照・関連規定\n"
        "（（（（フッター内の深い括弧））））"
    )
    assert _max_paren_depth(sample_body) == 3
    assert _max_paren_depth("括弧のない条文。") == 0
    assert _max_paren_depth("閉じていない（括弧（ネスト）") == 2
    assert _article_body_char_count(sample_body) == len("甲（乙（丙（丁）ホ）ヘ）とする。")

    with tempfile.TemporaryDirectory() as tmpdir:
        base = Path(tmpdir)
        law_a = base / "法A"
        (law_a / "articles").mkdir(parents=True)
        (law_a / "yomikae.json").write_text(
            json.dumps(
                {
                    "law_id": "322AC0000000049",
                    "rules": [
                        {
                            "source_article_id": "art_001_第一条",
                            "source_paragraph": 1,
                            "target_law_id": "129AC0000000089",
                            "target_article_num": "1",
                            "target_paragraph": None,
                            "before_text": "甲",
                            "after_text": "乙",
                            "kind": "inline",
                        },
                        {
                            "source_article_id": "art_001_第一条",
                            "source_paragraph": 1,
                            "target_law_id": "129AC0000000089",
                            "target_article_num": "2",
                            "target_paragraph": None,
                            "before_text": "丙",
                            "after_text": "丁",
                            "kind": "table",
                        },
                    ],
                },
                ensure_ascii=False,
            ),
            encoding="utf-8",
        )
        (law_a / "articles" / "art_001_第一条.md").write_text(
            """---
title: "労働基準法 第一条"
law_id: "322AC0000000049"
law_num: "昭和二十二年法律第四十九号"
article_num: "1"
hierarchy_path: "労働基準法 > 第一条"
outbound_references:
  - "art_001_002_第一条の二"
inbound_references: []
external_references:
  - "129AC0000000089#art_001_第一条"
defined_terms: ["労働者"]
---
<a id="p1"></a>甲（乙（丙）丁）とする。
## 参照・関連規定
（（（フッター）））
""",
            encoding="utf-8",
        )
        (law_a / "articles" / "art_001_002_第一条の二.md").write_text(
            """---
title: "労働基準法 第一条の二"
law_id: "322AC0000000049"
law_num: "昭和二十二年法律第四十九号"
article_num: "1_2"
hierarchy_path: "労働基準法 > 第一条の二"
outbound_references: []
inbound_references:
  - "art_001_第一条"
---
本文。
""",
            encoding="utf-8",
        )

        law_b = base / "民法"
        (law_b / "articles").mkdir(parents=True)
        (law_b / "articles" / "art_001_第一条.md").write_text(
            """---
title: "民法 第一条"
law_id: "129AC0000000089"
law_num: "明治二十九年法律第八十九号"
article_num: "1"
hierarchy_path: "民法 > 第一条"
outbound_references: []
inbound_references: []
---
基本原則。
""",
            encoding="utf-8",
        )

        records = collect_article_records(base)
        summary_path = base / "laws_summary.json"
        export_summary_json(records, summary_path)
        summary = json.loads(summary_path.read_text(encoding="utf-8"))
        complexity = {item["law_id"]: item for item in summary["lawComplexity"]}

        assert set(complexity) == {"322AC0000000049", "129AC0000000089"}
        c_a = complexity["322AC0000000049"]
        assert c_a["year"] == 1947
        assert c_a["law_type"] == "法律"
        assert c_a["article_count"] == 2
        assert c_a["branch_count"] == 1
        assert c_a["branch_rate"] == 50.0
        assert c_a["max_bracket_depth"] == 2
        assert c_a["avg_bracket_depth"] == 1.0
        assert c_a["avg_chars"] == round((len("甲（乙（丙）丁）とする。") + len("本文。")) / 2)
        assert c_a["in_weight"] == 0
        assert c_a["out_weight"] == 1
        assert c_a["internal_edges"] == 1
        assert c_a["term_count"] == 1
        assert c_a["yomikae_count"] == 2

        c_b = complexity["129AC0000000089"]
        assert c_b["year"] == 1896
        assert c_b["in_weight"] == 1
        assert c_b["out_weight"] == 0
        assert c_b["yomikae_count"] == 0
