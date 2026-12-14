"""e-Gov Law XML Parser."""

import re
from dataclasses import dataclass, field

from lxml import etree

from law2markdown.models import (
    AppdxContent,
    ArticleContent,
    ItemContent,
    LawMetadata,
    ParagraphContent,
    SupplProvisionContent,
    TableCell,
    TableContent,
    TableRow,
)
from law2markdown.renderer.formula import render_formula


@dataclass
class ParsedLawData:
    """Parsed law data structure."""

    metadata: LawMetadata
    articles: list[ArticleContent] = field(default_factory=list)
    suppl_provisions: list[SupplProvisionContent] = field(default_factory=list)
    appendices: list[AppdxContent] = field(default_factory=list)


_WS_RE = re.compile(r"[ \t]+")
_XML_PARSER = etree.XMLParser(remove_blank_text=True)

_ITEM_TITLE_TAGS: frozenset[str] = frozenset(
    ["ItemTitle"] + [f"Subitem{i}Title" for i in range(1, 11)]
)
_ITEM_SENTENCE_TAGS: frozenset[str] = frozenset(
    ["ItemSentence"] + [f"Subitem{i}Sentence" for i in range(1, 11)]
)
_SUBITEM_TAGS: frozenset[str] = frozenset(f"Subitem{i}" for i in range(1, 11))


def clean_text_asis(element: etree._Element | None) -> str:
    """Extract text as-is while removing Ruby reading tags (<Rt>)."""
    if element is None:
        return ""
    if len(element) == 0:
        return _WS_RE.sub(" ", element.text).strip() if element.text else ""

    text_buf: list[str] = []

    def _walk(node: etree._Element) -> None:
        tag = node.tag if isinstance(node.tag, str) else ""
        if tag == "Rt":
            return
        if tag == "ArithFormula":
            formula_raw = "".join(node.itertext()).strip()
            text_buf.append(render_formula(formula_raw))
            return
        if tag == "Sup":
            text_buf.append("<sup>" + _extract_inner(node) + "</sup>")
            return
        if tag == "Sub":
            text_buf.append("<sub>" + _extract_inner(node) + "</sub>")
            return

        if node.text:
            text_buf.append(node.text)

        for child in node:
            _walk(child)

        if node.tail:
            text_buf.append(node.tail)

    def _extract_inner(node: etree._Element) -> str:
        res: list[str] = []
        if node.text:
            res.append(node.text)
        for child in node:
            if child.tag != "Rt":
                res.append("".join(child.itertext()))
        return "".join(res)

    _walk(element)
    cleaned = "".join(text_buf)
    return _WS_RE.sub(" ", cleaned).strip()


def parse_table_struct(table_elem: etree._Element) -> TableContent:
    """Parse TableStruct element to TableContent model."""
    title = clean_text_asis(table_elem.find("./TableStructTitle"))
    has_span = False
    rows: list[TableRow] = []

    for tr in table_elem.iter("TableRow"):
        row_cells: list[TableCell] = []
        for td in tr.iter("TableColumn"):
            rspan = int(td.get("rowspan", "1"))
            cspan = int(td.get("colspan", "1"))
            if rspan > 1 or cspan > 1:
                has_span = True
            cell_text = clean_text_asis(td)
            row_cells.append(TableCell(text=cell_text, rowspan=rspan, colspan=cspan))
        if row_cells:
            rows.append(TableRow(cells=row_cells))

    return TableContent(title=title, has_span=has_span, rows=rows)


def parse_item(item_elem: etree._Element) -> ItemContent:
    """Parse Item, Subitem1~Subitem10 elements recursively."""
    title = ""
    sentences: list[str] = []
    tables: list[TableContent] = []
    subitems: list[ItemContent] = []

    for child in item_elem:
        tag = child.tag if isinstance(child.tag, str) else ""
        if not title and tag in _ITEM_TITLE_TAGS:
            title = clean_text_asis(child)
        elif tag in _ITEM_SENTENCE_TAGS:
            for s_node in child:
                if s_node.tag == "Sentence":
                    s_txt = clean_text_asis(s_node)
                    if s_txt:
                        sentences.append(s_txt)
        elif tag == "TableStruct":
            tables.append(parse_table_struct(child))
        elif tag in _SUBITEM_TAGS:
            subitems.append(parse_item(child))

    return ItemContent(
        num=item_elem.get("Num", ""),
        title=title,
        sentences=sentences,
        subitems=subitems,
        tables=tables,
    )


def parse_paragraph(para_elem: etree._Element) -> ParagraphContent:
    """Parse Paragraph element."""
    p_num = ""
    sentences: list[str] = []
    items: list[ItemContent] = []
    tables: list[TableContent] = []

    for child in para_elem:
        tag = child.tag if isinstance(child.tag, str) else ""
        if tag == "ParagraphNum":
            p_num = clean_text_asis(child)
        elif tag == "ParagraphSentence":
            for s_node in child:
                if s_node.tag == "Sentence":
                    s_txt = clean_text_asis(s_node)
                    if s_txt:
                        sentences.append(s_txt)
        elif tag == "Item":
            items.append(parse_item(child))
        elif tag == "TableStruct":
            tables.append(parse_table_struct(child))

    return ParagraphContent(
        num=p_num,
        xml_num=para_elem.get("Num", ""),
        sentences=sentences,
        items=items,
        tables=tables,
    )


def _is_deleted_article(paragraphs: list[ParagraphContent]) -> bool:
    """Return True if the article body consists solely of a deletion marker."""
    if not paragraphs:
        return False
    if len(paragraphs) != 1:
        return False
    p = paragraphs[0]
    if p.items or p.tables:
        return False
    joined = "".join(p.sentences).strip()
    return joined in ("削除", "削除。")


def generate_appdx_id(appdx_type: str, num_str: str, title: str) -> str:
    """Generate human-readable appendix ID (e.g. table_001_別表第一)."""
    clean_title = re.sub(r"[^\w]", "", title)
    if len(clean_title) > 20:
        clean_title = clean_title[:20] + "…"

    prefix = appdx_type.lower()
    clean_num = re.sub(r'[:\\/*?"<>|]', "-", num_str)
    if clean_num.isdigit():
        num_formatted = f"{int(clean_num):03d}"
    else:
        num_formatted = clean_num or "001"
    if len(num_formatted) > 20:
        num_formatted = num_formatted[:20]

    if clean_title:
        return f"{prefix}_{num_formatted}_{clean_title}"
    return f"{prefix}_{num_formatted}"


def generate_article_id(num: str, art_title: str = "") -> str:
    """Generate human-readable article ID (e.g. art_001_第一条, art_2_2_第二条の二)."""
    num_clean = re.sub(r'[:\\/*?"<>|]', "-", num)
    if num_clean.isdigit():
        num_clean = f"{int(num_clean):03d}"
    elif len(num_clean) > 20:
        num_clean = num_clean[:20]

    art_title_clean = re.sub(r"[^\w]", "", art_title)

    if not art_title_clean:
        return f"art_{num_clean}" if num_clean else "art_unknown"

    if len(art_title_clean) > 20:
        art_title_clean = art_title_clean[:20] + "…"

    if num_clean:
        return f"art_{num_clean}_{art_title_clean}"
    return f"art_{art_title_clean}"


def parse_article(
    art_elem: etree._Element,
    law_title: str = "",
    part: str = "",
    chapter: str = "",
    section: str = "",
    subsection: str = "",
    division: str = "",
) -> ArticleContent:
    """Parse Article element."""
    num_str = art_elem.get("Num", "")
    art_title = clean_text_asis(art_elem.find("./ArticleTitle"))
    art_caption = clean_text_asis(art_elem.find("./ArticleCaption"))
    art_id = generate_article_id(num_str, art_title)

    paragraphs = [parse_paragraph(p) for p in art_elem.findall("./Paragraph")]
    is_deleted = _is_deleted_article(paragraphs)

    # Build hierarchy_path
    path_nodes: list[str] = []
    if law_title:
        path_nodes.append(law_title)
    for p in (part, chapter, section, subsection, division):
        if p:
            path_nodes.append(p)
    art_label = f"{art_title}{art_caption}" if art_caption else art_title
    if art_label:
        path_nodes.append(art_label)
    hierarchy_path = " > ".join(path_nodes)

    return ArticleContent(
        article_id=art_id,
        num=num_str,
        title=art_title,
        caption=art_caption,
        paragraphs=paragraphs,
        part=part,
        chapter=chapter,
        section=section,
        subsection=subsection,
        division=division,
        hierarchy_path=hierarchy_path,
        is_deleted=is_deleted,
    )


def parse_law_xml(xml_content: str, law_id: str = "") -> ParsedLawData:
    """Parse e-Gov Law XML content to ParsedLawData."""
    root = etree.fromstring(xml_content.encode("utf-8"), parser=_XML_PARSER)
    if root.tag != "Law":
        inner_law = root.find(".//Law")
        if inner_law is not None:
            root = inner_law

    law_num_elem = root.find(".//LawNum")
    law_title_elem = root.find(".//LawTitle")

    metadata = LawMetadata(
        era=root.get("Era", ""),
        year=int(root.get("Year", "0")),
        num=int(root.get("Num", "0")),
        law_type=root.get("LawType", ""),
        law_num_text=clean_text_asis(law_num_elem),
        title=clean_text_asis(law_title_elem),
        title_kana=law_title_elem.get("Kana", "") if law_title_elem is not None else "",
        abbrev=law_title_elem.get("Abbrev", "") if law_title_elem is not None else "",
        law_id=law_id,
    )

    # 2. MainProvision Articles
    articles: list[ArticleContent] = []
    main_provision = root.find(".//MainProvision")

    if main_provision is not None:

        def _traverse(
            elem: etree._Element,
            part: str = "",
            chapter: str = "",
            section: str = "",
            subsection: str = "",
            division: str = "",
        ):
            tag = elem.tag if isinstance(elem.tag, str) else ""

            if tag == "Article":
                articles.append(
                    parse_article(
                        elem,
                        law_title=metadata.title,
                        part=part,
                        chapter=chapter,
                        section=section,
                        subsection=subsection,
                        division=division,
                    )
                )
                return

            # If element is a structural container, update scope and reset lower levels
            if tag == "Part":
                part_title = clean_text_asis(elem.find("./PartTitle"))
                for child in elem:
                    if child.tag != "PartTitle":
                        _traverse(
                            child,
                            part=part_title or part,
                            chapter="",
                            section="",
                            subsection="",
                            division="",
                        )
                return
            elif tag == "Chapter":
                chapter_title = clean_text_asis(elem.find("./ChapterTitle"))
                for child in elem:
                    if child.tag != "ChapterTitle":
                        _traverse(
                            child,
                            part=part,
                            chapter=chapter_title or chapter,
                            section="",
                            subsection="",
                            division="",
                        )
                return
            elif tag == "Section":
                section_title = clean_text_asis(elem.find("./SectionTitle"))
                for child in elem:
                    if child.tag != "SectionTitle":
                        _traverse(
                            child,
                            part=part,
                            chapter=chapter,
                            section=section_title or section,
                            subsection="",
                            division="",
                        )
                return
            elif tag == "Subsection":
                sub_title = clean_text_asis(elem.find("./SubsectionTitle"))
                for child in elem:
                    if child.tag != "SubsectionTitle":
                        _traverse(
                            child,
                            part=part,
                            chapter=chapter,
                            section=section,
                            subsection=sub_title or subsection,
                            division="",
                        )
                return
            elif tag == "Division":
                div_title = clean_text_asis(elem.find("./DivisionTitle"))
                for child in elem:
                    if child.tag != "DivisionTitle":
                        _traverse(
                            child,
                            part=part,
                            chapter=chapter,
                            section=section,
                            subsection=subsection,
                            division=div_title or division,
                        )
                return

            # Generic container (MainProvision, etc.)
            for child in elem:
                _traverse(
                    child,
                    part=part,
                    chapter=chapter,
                    section=section,
                    subsection=subsection,
                    division=division,
                )

        _traverse(main_provision)

    # 3. SupplProvisions
    suppl_provisions: list[SupplProvisionContent] = []
    for idx, suppl_elem in enumerate(root.findall(".//SupplProvision")):
        label = clean_text_asis(suppl_elem.find("./SupplProvisionLabel"))
        amend_num = suppl_elem.get("AmendLawNum", "")
        suppl_id = "suppl_main" if idx == 0 and not amend_num else f"suppl_{idx:03d}"

        s_articles = [parse_article(a) for a in suppl_elem.findall(".//Article")]
        s_paragraphs = [parse_paragraph(p) for p in suppl_elem.findall("./Paragraph")]

        suppl_provisions.append(
            SupplProvisionContent(
                suppl_id=suppl_id,
                label=label or "附　則",
                amend_law_num=amend_num,
                articles=s_articles,
                paragraphs=s_paragraphs,
            )
        )

    # 4. Appendices (AppdxTable, AppdxStyle, etc.)
    appendices: list[AppdxContent] = []
    appdx_tags = [
        ("AppdxTable", "table", "./AppdxTableTitle"),
        ("AppdxStyle", "style", "./AppdxStyleTitle"),
        ("AppdxFig", "fig", "./AppdxFigTitle"),
        ("AppdxNote", "note", "./AppdxNoteTitle"),
        ("AppdxFormat", "format", "./AppdxFormatTitle"),
    ]

    for tag, appdx_type, title_xpath in appdx_tags:
        for idx, elem in enumerate(root.findall(f".//{tag}")):
            raw_title = clean_text_asis(elem.find(title_xpath))
            num_str = elem.get("Num") or str(idx + 1)
            appdx_id = generate_appdx_id(appdx_type, num_str, raw_title)
            body_text = clean_text_asis(elem)
            appendices.append(
                AppdxContent(
                    appdx_id=appdx_id,
                    appdx_type=appdx_type,
                    title=raw_title or appdx_id,
                    body=body_text,
                )
            )

    return ParsedLawData(
        metadata=metadata,
        articles=articles,
        suppl_provisions=suppl_provisions,
        appendices=appendices,
    )
