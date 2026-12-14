"""Tests for cross-law corpus index, abbreviation scoping, and 2-pass ZIP conversion."""

import zipfile
from pathlib import Path

from law2markdown.analyzer.corpus_index import LawCorpusIndex, build_law_summary
from law2markdown.converter import convert_law_zip_file
from law2markdown.dataset import collect_article_records, export_articles_parquet
from law2markdown.parser.xml_parser import parse_law_xml
from law2markdown.query import trace_references
from law2markdown.validator import validate_directory_links

PARENT_LAW_XML = """<?xml version="1.0" encoding="UTF-8"?>
<Law Era="Reiwa" Year="1" Num="10" LawType="Act" Lang="ja">
  <LawNum>令和元年法律第十号</LawNum>
  <LawBody>
    <LawTitle>サンプル基本法</LawTitle>
    <MainProvision>
      <Article Num="1">
        <ArticleCaption>（目的）</ArticleCaption>
        <ArticleTitle>第一条</ArticleTitle>
        <Paragraph Num="1">
          <ParagraphNum/>
          <ParagraphSentence>
            <Sentence>この法律は、基準法（昭和二十二年法律第四十九号。以下「基準法」という。）第二条の原則に基づき定める。</Sentence>
          </ParagraphSentence>
        </Paragraph>
      </Article>
      <Article Num="2">
        <ArticleCaption>（委任）</ArticleCaption>
        <ArticleTitle>第二条</ArticleTitle>
        <Paragraph Num="1">
          <ParagraphNum/>
          <ParagraphSentence>
            <Sentence>基準法第一条及び同法第二条の規定を準用する。</Sentence>
          </ParagraphSentence>
        </Paragraph>
      </Article>
    </MainProvision>
  </LawBody>
</Law>"""

ORDER_XML = """<?xml version="1.0" encoding="UTF-8"?>
<Law Era="Reiwa" Year="1" Num="20" LawType="CabinetOrder" Lang="ja">
  <LawNum>令和元年政令第二十号</LawNum>
  <LawBody>
    <LawTitle>サンプル基本法施行令</LawTitle>
    <MainProvision>
      <Article Num="1">
        <ArticleCaption>（手続）</ArticleCaption>
        <ArticleTitle>第一条</ArticleTitle>
        <Paragraph Num="1">
          <ParagraphNum/>
          <ParagraphSentence>
            <Sentence>法第一条の規定による届出は、書面で行う。</Sentence>
          </ParagraphSentence>
        </Paragraph>
      </Article>
    </MainProvision>
  </LawBody>
</Law>"""

RULE_XML = """<?xml version="1.0" encoding="UTF-8"?>
<Law Era="Reiwa" Year="1" Num="30" LawType="MinisterialOrdinance" Lang="ja">
  <LawNum>令和元年総務省令第三十号</LawNum>
  <LawBody>
    <LawTitle>サンプル基本法施行規則</LawTitle>
    <MainProvision>
      <Article Num="1">
        <ArticleCaption>（細目）</ArticleCaption>
        <ArticleTitle>第一条</ArticleTitle>
        <Paragraph Num="1">
          <ParagraphNum/>
          <ParagraphSentence>
            <Sentence>法第二条及び令第一条の規定の細目を定める。</Sentence>
          </ParagraphSentence>
        </Paragraph>
      </Article>
    </MainProvision>
  </LawBody>
</Law>"""

OTHER_LAW_XML = """<?xml version="1.0" encoding="UTF-8"?>
<Law Era="Showa" Year="22" Num="49" LawType="Act" Lang="ja">
  <LawNum>昭和二十二年法律第四十九号</LawNum>
  <LawBody>
    <LawTitle>労働基準サンプル法</LawTitle>
    <MainProvision>
      <Article Num="1">
        <ArticleCaption>（原則）</ArticleCaption>
        <ArticleTitle>第一条</ArticleTitle>
        <Paragraph Num="1">
          <ParagraphNum/>
          <ParagraphSentence><Sentence>原則を定める。</Sentence></ParagraphSentence>
        </Paragraph>
      </Article>
      <Article Num="2">
        <ArticleCaption>（適用）</ArticleCaption>
        <ArticleTitle>第二条</ArticleTitle>
        <Paragraph Num="1">
          <ParagraphNum/>
          <ParagraphSentence><Sentence>適用を定める。</Sentence></ParagraphSentence>
        </Paragraph>
      </Article>
    </MainProvision>
  </LawBody>
</Law>"""


def test_corpus_index_resolution():
    idx = LawCorpusIndex()
    for lid, xml_str, dname in [
        ("501AC0000000010", PARENT_LAW_XML, "サンプル基本法"),
        ("501CO0000000020", ORDER_XML, "サンプル基本法施行令"),
        ("501M60000000030", RULE_XML, "サンプル基本法施行規則"),
        ("322AC0000000049", OTHER_LAW_XML, "労働基準サンプル法"),
    ]:
        parsed = parse_law_xml(xml_str, law_id=lid)
        idx.register(build_law_summary(parsed, dir_name=dname))

    assert idx.resolve_by_law_num("昭和二十二年法律第四十九号") is not None
    assert idx.resolve_by_law_num("昭和二十二年法律第四十九号").law_id == "322AC0000000049"  # type: ignore[union-attr]

    parent = idx.resolve_parent_law("サンプル基本法施行令")
    assert parent is not None
    assert parent.law_id == "501AC0000000010"

    order = idx.resolve_cabinet_order("サンプル基本法施行規則")
    assert order is not None
    assert order.law_id == "501CO0000000020"


def test_two_pass_zip_conversion_cross_law_links_and_parquet(tmp_path: Path):
    zip_path = tmp_path / "laws.zip"
    out_dir = tmp_path / "kb"

    with zipfile.ZipFile(zip_path, "w") as zf:
        zf.writestr("501AC0000000010/501AC0000000010.xml", PARENT_LAW_XML)
        zf.writestr("501CO0000000020/501CO0000000020.xml", ORDER_XML)
        zf.writestr("501M60000000030/501M60000000030.xml", RULE_XML)
        zf.writestr("322AC0000000049/322AC0000000049.xml", OTHER_LAW_XML)

    convert_law_zip_file(str(zip_path), str(out_dir))

    # 1. All relative links (including cross-law links) must be valid
    report = validate_directory_links(out_dir)
    assert report.is_valid, f"Broken links found: {report.broken_links}"

    # 2. Parent law cites OTHER_LAW via law number, abbreviation, and 同法
    art1_md = (out_dir / "サンプル基本法" / "articles" / "art_001_第一条.md").read_text(
        encoding="utf-8"
    )
    assert "322AC0000000049#art_002_第二条" in art1_md
    assert "../../労働基準サンプル法/articles/art_002_第二条.md" in art1_md

    art2_md = (out_dir / "サンプル基本法" / "articles" / "art_002_第二条.md").read_text(
        encoding="utf-8"
    )
    assert "322AC0000000049#art_001_第一条" in art2_md
    assert "322AC0000000049#art_002_第二条" in art2_md

    # 3. Rule resolves implicit 法 -> サンプル基本法 and 令 -> サンプル基本法施行令
    rule_md = (out_dir / "サンプル基本法施行規則" / "articles" / "art_001_第一条.md").read_text(
        encoding="utf-8"
    )
    assert "501AC0000000010#art_002_第二条" in rule_md
    assert "501CO0000000020#art_001_第一条" in rule_md
    assert "../../サンプル基本法/articles/art_002_第二条.md" in rule_md
    assert "../../サンプル基本法施行令/articles/art_001_第一条.md" in rule_md

    # 4. trace_references includes external_references
    tr = trace_references(out_dir, "サンプル基本法施行規則", "1", direction="outbound")
    assert tr["found"] is True
    assert len(tr["external_references"]) == 2

    # 5. Parquet export includes external_references column
    records = collect_article_records(out_dir)
    parquet_path = tmp_path / "laws.parquet"
    export_articles_parquet(records, parquet_path)
    rule_rec = next(r for r in records if r.law_id == "501M60000000030")
    assert "501AC0000000010#art_002_第二条" in rule_rec.external_references
    assert "501CO0000000020#art_001_第一条" in rule_rec.external_references


def test_multi_version_same_base_law_id_resolution(tmp_path: Path):
    zip_path = tmp_path / "multi_ver.zip"
    out_dir = tmp_path / "kb"

    # Two enforcement versions of the same base law_id (322AC0000000049) with NO CSV
    ver2_xml = OTHER_LAW_XML.replace(
        "<Sentence>適用を定める。</Sentence>",
        "<Sentence>労働基準サンプル法第一条を準用する。</Sentence>",
    )
    with zipfile.ZipFile(zip_path, "w") as zf:
        zf.writestr("322AC0000000049_20250401_001/322AC0000000049.xml", OTHER_LAW_XML)
        zf.writestr("322AC0000000049_20270401_002/322AC0000000049.xml", ver2_xml)
        zf.writestr("501AC0000000010/501AC0000000010.xml", PARENT_LAW_XML)

    convert_law_zip_file(str(zip_path), str(out_dir))

    report = validate_directory_links(out_dir)
    assert report.is_valid, f"Broken links found: {report.broken_links}"

    # PARENT_LAW_XML citing 昭和二十二年法律第四十九号 resolves to primary version (idx 0)
    parent_art1 = (out_dir / "サンプル基本法" / "articles" / "art_001_第一条.md").read_text(
        encoding="utf-8"
    )
    assert "322AC0000000049_20250401_001#art_002_第二条" in parent_art1
    assert "../../労働基準サンプル法/articles/art_002_第二条.md" in parent_art1

    # Second version citing its own title resolves as local, NOT external reference
    ver2_art2 = (out_dir / "労働基準サンプル法_2" / "articles" / "art_002_第二条.md").read_text(
        encoding="utf-8"
    )
    assert "external_references:" not in ver2_art2
    assert "./art_001_第一条.md" in ver2_art2


def test_alias_parenthetical_external_resolution():
    from law2markdown.analyzer.corpus_index import LawSummary
    from law2markdown.analyzer.reference import build_reference_graph
    from law2markdown.models import ArticleContent, LawMetadata, ParagraphContent

    idx = LawCorpusIndex()
    idx.register(
        LawSummary(
            law_id="322AC0000000049",
            law_num="昭和二十二年法律第四十九号",
            title="労働基準法",
            article_ids={"32": "art_032_第三十二条"},
            article_titles={"art_032_第三十二条": "第三十二条"},
            article_order=["32"],
            paragraph_counts={"32": 1},
        )
    )
    curr_meta = LawMetadata(law_id="501M60000000099", title="テスト規則")
    art1 = ArticleContent(
        article_id="art_001_第一条",
        num="1",
        title="第一条",
        paragraphs=[
            ParagraphContent(
                xml_num="1",
                sentences=["労働基準法（以下「法」という。）第三十二条の規定を準用する。"],
            )
        ],
    )
    build_reference_graph([art1], corpus_index=idx, law_meta=curr_meta)
    ext = [r for r in art1.structured_references if r.law_id]
    assert len(ext) == 1
    assert ext[0].law_id == "322AC0000000049"
    assert ext[0].article_id == "art_032_第三十二条"


def test_comma_separated_old_title_trie_regex():
    from law2markdown.analyzer.corpus_index import LawSummary

    idx = LawCorpusIndex()
    idx.register(
        LawSummary(
            law_id="501AC0000000001",
            law_num="令和元年法律第一号",
            title="現行テスト法",
            old_title="旧テスト甲法, 旧テスト乙法",
        )
    )
    assert "旧テスト甲法" in idx.by_old_title
    assert "旧テスト乙法" in idx.by_old_title
    pat = idx.old_title_regex()
    assert pat is not None
    assert [m.group(0) for m in pat.finditer("旧テスト甲法及び旧テスト乙法に基づく措置")] == [
        "旧テスト甲法",
        "旧テスト乙法",
    ]
