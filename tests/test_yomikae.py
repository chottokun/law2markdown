"""Tests for yomikae (statutory text replacement) extraction, application, CLI, and MCP."""

import json
import zipfile
from pathlib import Path

from law2markdown.analyzer.yomikae import apply_yomikae, extract_yomikae_rules
from law2markdown.converter import convert_law_xml_content, convert_law_zip_file
from law2markdown.mcp_server import handle_mcp_request
from law2markdown.parser.xml_parser import parse_law_xml
from law2markdown.query import resolve_yomikae

INLINE_AND_TABLE_YOMIKAE_XML = """<?xml version="1.0" encoding="UTF-8"?>
<Law Era="Reiwa" Year="6" Num="1" LawType="Act" Lang="ja">
  <LawNum>令和六年法律第一号</LawNum>
  <LawBody>
    <LawTitle>読替えテスト法</LawTitle>
    <MainProvision>
      <Article Num="1">
        <ArticleCaption>（基本申請）</ArticleCaption>
        <ArticleTitle>第一条</ArticleTitle>
        <Paragraph Num="1">
          <ParagraphNum/>
          <ParagraphSentence>
            <Sentence>事業者は、主務大臣に申請書を提出し、その許可を受けなければならない。</Sentence>
          </ParagraphSentence>
        </Paragraph>
        <Paragraph Num="2">
          <ParagraphNum>２</ParagraphNum>
          <ParagraphSentence>
            <Sentence>主務大臣は、前項の申請が基準に適合するときは、許可をするものとする。</Sentence>
          </ParagraphSentence>
        </Paragraph>
      </Article>
      <Article Num="2">
        <ArticleCaption>（文中読替え準用）</ArticleCaption>
        <ArticleTitle>第二条</ArticleTitle>
        <Paragraph Num="1">
          <ParagraphNum/>
          <ParagraphSentence>
            <Sentence>第一条第一項の規定は、特定事業者について準用する。この場合において、同項中「事業者」とあるのは「特定事業者」と、「主務大臣」とあるのは「都道府県知事」と読み替えるものとする。</Sentence>
          </ParagraphSentence>
        </Paragraph>
      </Article>
      <Article Num="3">
        <ArticleCaption>（表形式読替え準用）</ArticleCaption>
        <ArticleTitle>第三条</ArticleTitle>
        <Paragraph Num="1">
          <ParagraphNum/>
          <ParagraphSentence>
            <Sentence>第一条の規定は、認定団体について準用する。この場合において、次の表の上欄に掲げる同条の規定中同表の中欄に掲げる字句は、それぞれ同表の下欄に掲げる字句に読み替えるものとする。</Sentence>
          </ParagraphSentence>
          <TableStruct>
            <Table>
              <TableRow>
                <TableColumn><Sentence>読み替える規定</Sentence></TableColumn>
                <TableColumn><Sentence>読み替えられる字句</Sentence></TableColumn>
                <TableColumn><Sentence>読み替える字句</Sentence></TableColumn>
              </TableRow>
              <TableRow>
                <TableColumn rowspan="2"><Sentence>第一条第一項</Sentence></TableColumn>
                <TableColumn><Sentence>事業者</Sentence></TableColumn>
                <TableColumn><Sentence>認定団体</Sentence></TableColumn>
              </TableRow>
              <TableRow>
                <TableColumn><Sentence>許可</Sentence></TableColumn>
                <TableColumn><Sentence>承認</Sentence></TableColumn>
              </TableRow>
              <TableRow>
                <TableColumn><Sentence>第一条第二項</Sentence></TableColumn>
                <TableColumn><Sentence>許可</Sentence></TableColumn>
                <TableColumn><Sentence>承認</Sentence></TableColumn>
              </TableRow>
            </Table>
          </TableStruct>
        </Paragraph>
      </Article>
    </MainProvision>
  </LawBody>
</Law>"""

PARENT_FOR_YOMIKAE_XML = """<?xml version="1.0" encoding="UTF-8"?>
<Law Era="Reiwa" Year="6" Num="10" LawType="Act" Lang="ja">
  <LawNum>令和六年法律第十号</LawNum>
  <LawBody>
    <LawTitle>親テスト法</LawTitle>
    <MainProvision>
      <Article Num="5">
        <ArticleCaption>（届出）</ArticleCaption>
        <ArticleTitle>第五条</ArticleTitle>
        <Paragraph Num="1">
          <ParagraphNum/>
          <ParagraphSentence>
            <Sentence>申請者は、経済産業大臣に届け出なければならない。</Sentence>
          </ParagraphSentence>
        </Paragraph>
      </Article>
    </MainProvision>
  </LawBody>
</Law>"""

ORDER_FOR_YOMIKAE_XML = """<?xml version="1.0" encoding="UTF-8"?>
<Law Era="Reiwa" Year="6" Num="20" LawType="CabinetOrder" Lang="ja">
  <LawNum>令和六年政令第二十号</LawNum>
  <LawBody>
    <LawTitle>親テスト法施行令</LawTitle>
    <MainProvision>
      <Article Num="1">
        <ArticleCaption>（読替え）</ArticleCaption>
        <ArticleTitle>第一条</ArticleTitle>
        <Paragraph Num="1">
          <ParagraphNum/>
          <ParagraphSentence>
            <Sentence>法第五条中「経済産業大臣」とあるのは「都道府県知事」と読み替える。</Sentence>
          </ParagraphSentence>
        </Paragraph>
      </Article>
    </MainProvision>
  </LawBody>
</Law>"""


def test_extract_inline_and_table_yomikae():
    parsed = parse_law_xml(INLINE_AND_TABLE_YOMIKAE_XML, law_id="506AC0000000001")
    rules = extract_yomikae_rules(parsed.articles, law_meta=parsed.metadata)

    inline_rules = [r for r in rules if r.kind == "inline"]
    table_rules = [r for r in rules if r.kind == "table"]

    assert len(inline_rules) == 2
    assert {
        (r.target_article_num, r.target_paragraph, r.before_text, r.after_text)
        for r in inline_rules
    } == {
        ("1", 1, "事業者", "特定事業者"),
        ("1", 1, "主務大臣", "都道府県知事"),
    }

    assert len(table_rules) == 3
    assert {
        (r.target_article_num, r.target_paragraph, r.before_text, r.after_text) for r in table_rules
    } == {
        ("1", 1, "事業者", "認定団体"),
        ("1", 1, "許可", "承認"),
        ("1", 2, "許可", "承認"),
    }

    # Verify deterministic apply_yomikae
    orig = parsed.articles[0].paragraphs[0].sentences[0]
    applied = apply_yomikae(orig, inline_rules)
    assert "特定事業者は、都道府県知事に申請書を提出し" in applied["transformed_text"]
    assert len(applied["applied_rules"]) == 2
    assert applied["unmatched_rules"] == []


def test_yomikae_json_query_and_mcp(tmp_path: Path):
    convert_law_xml_content(INLINE_AND_TABLE_YOMIKAE_XML, str(tmp_path), law_id="506AC0000000001")

    yomikae_json = tmp_path / "読替えテスト法" / "yomikae.json"
    assert yomikae_json.exists()

    # Query inline yomikae on art 2
    res2 = resolve_yomikae(tmp_path, "読替えテスト法", "2")
    assert res2["found"] is True
    assert len(res2["resolutions"]) == 1
    assert (
        "特定事業者は、都道府県知事に申請書を提出し" in res2["resolutions"][0]["transformed_text"]
    )

    # Query table yomikae on art 3 (2 distinct targets: art1 p1 and art1 p2)
    res3 = resolve_yomikae(tmp_path, "読替えテスト法", "3")
    assert res3["found"] is True
    assert len(res3["resolutions"]) == 2
    transformed_all = "\n".join(r["transformed_text"] for r in res3["resolutions"])
    assert "認定団体" in transformed_all
    assert "承認" in transformed_all

    # MCP tools/list & tools/call
    list_res = json.loads(
        handle_mcp_request(
            json.dumps({"jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": {}}),
            kb_dir=str(tmp_path),
        )
    )
    tool_names = [t["name"] for t in list_res["result"]["tools"]]
    assert "resolve_yomikae" in tool_names

    call_res = json.loads(
        handle_mcp_request(
            json.dumps(
                {
                    "jsonrpc": "2.0",
                    "id": 2,
                    "method": "tools/call",
                    "params": {
                        "name": "resolve_yomikae",
                        "arguments": {"law": "読替えテスト法", "article_num": "2"},
                    },
                }
            ),
            kb_dir=str(tmp_path),
        )
    )
    payload = json.loads(call_res["result"]["content"][0]["text"])
    assert payload["found"] is True
    assert "特定事業者" in payload["resolutions"][0]["transformed_text"]


def test_cross_law_yomikae_via_zip(tmp_path: Path):
    zip_path = tmp_path / "cross_yomikae.zip"
    out_dir = tmp_path / "kb"
    with zipfile.ZipFile(zip_path, "w") as zf:
        zf.writestr("506AC0000000010/506AC0000000010.xml", PARENT_FOR_YOMIKAE_XML)
        zf.writestr("506CO0000000020/506CO0000000020.xml", ORDER_FOR_YOMIKAE_XML)

    convert_law_zip_file(str(zip_path), str(out_dir))

    res = resolve_yomikae(out_dir, "親テスト法施行令", "1")
    assert res["found"] is True
    assert len(res["resolutions"]) == 1
    assert "都道府県知事に届け出なければならない" in res["resolutions"][0]["transformed_text"]


def test_parallel_targets_and_parenthetical_exclusion_in_yomikae():
    xml = """<?xml version="1.0" encoding="UTF-8"?>
<Law Era="Reiwa" Year="6" Num="30" LawType="Act" Lang="ja">
  <LawNum>令和六年法律第三十号</LawNum>
  <LawBody>
    <LawTitle>並列読替えテスト法</LawTitle>
    <MainProvision>
      <Article Num="1">
        <ArticleTitle>第一条</ArticleTitle>
        <Paragraph Num="1">
          <ParagraphNum/>
          <ParagraphSentence><Sentence>第一項の当事者。</Sentence></ParagraphSentence>
        </Paragraph>
        <Paragraph Num="2">
          <ParagraphNum>２</ParagraphNum>
          <ParagraphSentence><Sentence>第二項の当事者。</Sentence></ParagraphSentence>
        </Paragraph>
        <Paragraph Num="3">
          <ParagraphNum>３</ParagraphNum>
          <ParagraphSentence><Sentence>第三項の当事者。</Sentence></ParagraphSentence>
        </Paragraph>
      </Article>
      <Article Num="2">
        <ArticleTitle>第二条</ArticleTitle>
        <Paragraph Num="1">
          <ParagraphNum/>
          <ParagraphSentence><Sentence>第一項の労働時間。</Sentence></ParagraphSentence>
        </Paragraph>
        <Paragraph Num="2">
          <ParagraphNum>２</ParagraphNum>
          <ParagraphSentence><Sentence>前項を読み替える。</Sentence></ParagraphSentence>
        </Paragraph>
        <Paragraph Num="3">
          <ParagraphNum>３</ParagraphNum>
          <ParagraphSentence>
            <Sentence>前条第一項及び第三項の規定を準用する。この場合において、同条第一項及び第三項中「当事者」とあるのは「参加人」と読み替える。また、第一項の規定の適用については、同項各号列記以外の部分（前項の規定により読み替えて適用する場合を含む。）中「労働時間」とあるのは「所定時間」とする。</Sentence>
          </ParagraphSentence>
        </Paragraph>
      </Article>
    </MainProvision>
  </LawBody>
</Law>"""
    parsed = parse_law_xml(xml, law_id="506AC0000000030")
    rules = extract_yomikae_rules(parsed.articles, law_meta=parsed.metadata)
    got = {(r.target_article_num, r.target_paragraph, r.before_text, r.after_text) for r in rules}
    assert ("1", 1, "当事者", "参加人") in got
    assert ("1", 3, "当事者", "参加人") in got
    # Parenthetical 前項 must NOT override top-level 同項 (art2 P1)
    assert ("2", 1, "労働時間", "所定時間") in got
    assert ("2", 2, "労働時間", "所定時間") not in got
