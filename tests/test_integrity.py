"""Tests for statutory source integrity checker and `law2md audit` CLI."""

import json
import sys
import zipfile
from pathlib import Path

from law2markdown.analyzer.integrity import audit_xml_file, audit_zip_file, check_law_integrity
from law2markdown.cli import main as cli_main
from law2markdown.parser.xml_parser import parse_law_xml

CLEAN_XML = """<?xml version="1.0" encoding="UTF-8"?>
<Law Era="Reiwa" Year="6" Num="1" LawType="Act" Lang="ja">
  <LawNum>令和六年法律第一号</LawNum>
  <LawBody>
    <LawTitle>正常テスト法</LawTitle>
    <MainProvision>
      <Article Num="1">
        <ArticleTitle>第一条</ArticleTitle>
        <Paragraph Num="1">
          <ParagraphNum/>
          <ParagraphSentence>
            <Sentence>事業者は、次条の規定に従うものとする。</Sentence>
          </ParagraphSentence>
        </Paragraph>
      </Article>
      <Article Num="2">
        <ArticleTitle>第二条</ArticleTitle>
        <Paragraph Num="1">
          <ParagraphNum/>
          <ParagraphSentence>
            <Sentence>第一条中「事業者」とあるのは「法人」と読み替える。</Sentence>
          </ParagraphSentence>
        </Paragraph>
      </Article>
    </MainProvision>
  </LawBody>
</Law>"""

FAULTY_XML = """<?xml version="1.0" encoding="UTF-8"?>
<Law Era="Reiwa" Year="6" Num="2" LawType="Act" Lang="ja">
  <LawNum>令和六年法律第二号</LawNum>
  <LawBody>
    <LawTitle>不整合テスト法</LawTitle>
    <MainProvision>
      <Article Num="1">
        <ArticleTitle>第一条</ArticleTitle>
        <Paragraph Num="1">
          <ParagraphNum/>
          <ParagraphSentence><Sentence>削除</Sentence></ParagraphSentence>
        </Paragraph>
      </Article>
      <Article Num="2">
        <ArticleTitle>第二条</ArticleTitle>
        <Paragraph Num="1">
          <ParagraphNum/>
          <ParagraphSentence>
            <Sentence>第一条及び第九十九条の規定を準用する。</Sentence>
          </ParagraphSentence>
        </Paragraph>
        <Paragraph Num="2">
          <ParagraphNum>２</ParagraphNum>
          <ParagraphSentence>
            <Sentence>第二条第一項中「存在しない字句」とあるのは「別字句」と読み替える（括弧未閉じ。</Sentence>
          </ParagraphSentence>
          <Item Num="1">
            <ItemTitle>一</ItemTitle>
            <ItemSentence><Sentence>第一号の要件、、重複句点と第二の三条の誤記。</Sentence></ItemSentence>
          </Item>
          <Item Num="1">
            <ItemTitle>二</ItemTitle>
            <ItemSentence><Sentence>重複するNum属性を持つ号。</Sentence></ItemSentence>
          </Item>
        </Paragraph>
      </Article>
    </MainProvision>
  </LawBody>
</Law>"""

RENAMED_TARGET_XML = """<?xml version="1.0" encoding="UTF-8"?>
<Law Era="Heisei" Year="14" Num="151" LawType="Act" Lang="ja">
  <LawNum>平成十四年法律第百五十一号</LawNum>
  <LawBody>
    <LawTitle>現行推進法</LawTitle>
    <MainProvision>
      <Article Num="1">
        <ArticleTitle>第一条</ArticleTitle>
        <Paragraph Num="1">
          <ParagraphNum/>
          <ParagraphSentence><Sentence>現行規定。</Sentence></ParagraphSentence>
        </Paragraph>
      </Article>
    </MainProvision>
  </LawBody>
</Law>"""

OBSOLETE_CITER_XML = """<?xml version="1.0" encoding="UTF-8"?>
<Law Era="Reiwa" Year="6" Num="3" LawType="Act" Lang="ja">
  <LawNum>令和六年法律第三号</LawNum>
  <LawBody>
    <LawTitle>旧名引用テスト法</LawTitle>
    <MainProvision>
      <Article Num="1">
        <ArticleTitle>第一条</ArticleTitle>
        <Paragraph Num="1">
          <ParagraphNum/>
          <ParagraphSentence>
            <Sentence>旧技術利用法第一条の規定を適用する。</Sentence>
          </ParagraphSentence>
        </Paragraph>
      </Article>
    </MainProvision>
  </LawBody>
</Law>"""


def test_clean_xml_has_no_integrity_issues():
    parsed = parse_law_xml(CLEAN_XML, law_id="506AC0000000001")
    issues = check_law_integrity(parsed)
    assert issues == []


def test_faulty_xml_detects_all_categories(tmp_path: Path):
    xml_file = tmp_path / "faulty.xml"
    xml_file.write_text(FAULTY_XML, encoding="utf-8")

    report = audit_xml_file(xml_file)
    categories = {issue.category for issue in report.issues}

    assert report.laws_checked == 1
    assert "deleted_ref_target" in categories
    assert "missing_ref_target" in categories
    assert "yomikae_target_mismatch" in categories
    assert "unbalanced_brackets" in categories
    assert "duplicate_punctuation" in categories
    assert "malformed_article_ref" in categories
    assert "duplicate_number" in categories


def test_audit_zip_detects_obsolete_law_title(tmp_path: Path):
    zip_path = tmp_path / "audit_corpus.zip"
    csv_text = (
        "法令種別,法令番号,法令名,法令名読み,旧法令名,公布日,改正法令名,改正法令番号,"
        "改正法令公布日,施行日,施行日備考,法令ID,本文URL,未施行\n"
        "法律,平成十四年法律第百五十一号,現行推進法,げんこうすいしんほう,旧技術利用法,"
        "2002-12-13,,,,,2020-01-01,414AC0000000151,"
        "https://laws.e-gov.go.jp/law/414AC0000000151/20200101,\n"
    )
    with zipfile.ZipFile(zip_path, "w") as zf:
        zf.writestr("list.csv", csv_text)
        zf.writestr("414AC0000000151_20200101/414AC0000000151.xml", RENAMED_TARGET_XML)
        zf.writestr("506AC0000000003/506AC0000000003.xml", OBSOLETE_CITER_XML)

    report = audit_zip_file(zip_path)
    categories = {issue.category for issue in report.issues}
    assert "obsolete_law_title" in categories


def test_cli_audit_command_and_json_output(tmp_path: Path, monkeypatch):
    xml_file = tmp_path / "faulty.xml"
    xml_file.write_text(FAULTY_XML, encoding="utf-8")
    json_out = tmp_path / "report.json"

    monkeypatch.setattr(
        sys,
        "argv",
        ["law2md", "audit", str(xml_file), "--json-out", str(json_out)],
    )
    rc = cli_main()
    assert rc == 0
    assert json_out.exists()
    data = json.loads(json_out.read_text(encoding="utf-8"))
    assert data["laws_checked"] == 1
    assert len(data["issues"]) >= 5


def test_no_false_positives_for_yomikae_brackets_tables_and_range_deletions():
    xml = """<?xml version="1.0" encoding="UTF-8"?>
<Law Era="Reiwa" Year="6" Num="50" LawType="Act" Lang="ja">
  <LawNum>令和六年法律第五十号</LawNum>
  <LawBody>
    <LawTitle>正常特殊表現テスト法</LawTitle>
    <MainProvision>
      <Article Num="1">
        <ArticleTitle>第一条</ArticleTitle>
        <Paragraph Num="1">
          <ParagraphNum/>
          <ParagraphSentence>
            <Sentence>取締役（社外取締役を除く。）は、「取締役会」に報告する。</Sentence>
          </ParagraphSentence>
          <TableStruct>
            <Table>
              <TableRow>
                <TableColumn><Sentence>六年以上の項</Sentence></TableColumn>
                <TableColumn><Sentence>十労働日</Sentence></TableColumn>
              </TableRow>
            </Table>
          </TableStruct>
        </Paragraph>
      </Article>
      <Article Num="2">
        <ArticleTitle>第二条</ArticleTitle>
        <Paragraph Num="1">
          <ParagraphNum/>
          <ParagraphSentence><Sentence>削除</Sentence></ParagraphSentence>
        </Paragraph>
      </Article>
      <Article Num="3">
        <ArticleTitle>第三条</ArticleTitle>
        <Paragraph Num="1">
          <ParagraphNum/>
          <ParagraphSentence>
            <Sentence>第一条から第三条までの適用について、第一条第一項中「取締役（」とあるのは「清算人（」と、「「取締役会」とあるのは「「清算人会」と、「十労働日」とあるのは「八労働日」と読み替える。</Sentence>
          </ParagraphSentence>
        </Paragraph>
      </Article>
    </MainProvision>
  </LawBody>
</Law>"""
    parsed = parse_law_xml(xml, law_id="506AC0000000050")
    issues = check_law_integrity(parsed)
    assert issues == []
