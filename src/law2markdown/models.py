"""Data models for law2markdown."""

from dataclasses import dataclass, field


@dataclass
class LawMetadata:
    """法令メタデータ."""

    era: str = ""
    year: int = 0
    num: int = 0
    law_type: str = ""
    law_num_text: str = ""
    title: str = ""
    title_kana: str = ""
    abbrev: str = ""
    law_id: str = ""
    promulgate_date: str = ""  # 公布日
    enforce_date: str = ""  # 施行日
    amend_law_title: str = ""  # 改正法令名
    amend_law_num: str = ""  # 改正法令番号
    is_unexecuted: bool = False  # 未施行フラグ


@dataclass
class TableCell:
    """表セル."""

    text: str
    rowspan: int = 1
    colspan: int = 1


@dataclass
class TableRow:
    """表行."""

    cells: list[TableCell] = field(default_factory=list)


@dataclass
class TableContent:
    """表構造."""

    title: str = ""
    has_span: bool = False
    rows: list[TableRow] = field(default_factory=list)


@dataclass
class ItemContent:
    """号コンテンツ（再帰構造）."""

    num: str = ""
    title: str = ""
    sentences: list[str] = field(default_factory=list)
    subitems: list["ItemContent"] = field(default_factory=list)
    tables: list[TableContent] = field(default_factory=list)


@dataclass
class ParagraphContent:
    """項コンテンツ."""

    num: str = ""
    xml_num: str = ""
    sentences: list[str] = field(default_factory=list)
    items: list[ItemContent] = field(default_factory=list)
    tables: list[TableContent] = field(default_factory=list)


@dataclass
class ChildAnchor:
    """項・号の行頭アンカーおよび文字オフセット情報."""

    id: str
    level: str  # "paragraph" | "item" | "subitem"
    label: str
    start_offset: int = 0
    end_offset: int = 0


@dataclass
class ReferenceTarget:
    """構造化された参照先情報."""

    law_id: str = ""
    article_id: str = ""
    article_num: str = ""
    paragraph_num: int | None = None
    item_num: str = ""
    anchor_id: str = ""
    ref_kind: str = "article"  # "article" | "relative" | "range" | "table" | "external"
    raw_text: str = ""


@dataclass
class YomikaeRule:
    """読替え規定の構造化ルール."""

    source_article_id: str
    source_paragraph: int | None
    target_law_id: str
    target_article_num: str
    target_paragraph: int | None
    before_text: str
    after_text: str
    kind: str = "inline"  # "inline" | "table"


@dataclass
class ArticleContent:
    """条文コンテンツ."""

    article_id: str = ""
    num: str = ""
    title: str = ""
    caption: str = ""
    paragraphs: list[ParagraphContent] = field(default_factory=list)
    part: str = ""
    chapter: str = ""
    section: str = ""
    subsection: str = ""
    division: str = ""
    hierarchy_path: str = ""
    is_deleted: bool = False
    outbound_references: list[str] = field(default_factory=list)
    inbound_references: list[str] = field(default_factory=list)
    external_references: list[str] = field(default_factory=list)
    structured_references: list[ReferenceTarget] = field(default_factory=list)
    yomikae_rules: list[YomikaeRule] = field(default_factory=list)
    defined_terms: list[str] = field(default_factory=list)
    referenced_terms: list[str] = field(default_factory=list)
    child_anchors: list[ChildAnchor] = field(default_factory=list)


@dataclass
class SupplProvisionContent:
    """附則コンテンツ."""

    suppl_id: str = ""
    label: str = ""
    amend_law_num: str = ""
    articles: list[ArticleContent] = field(default_factory=list)
    paragraphs: list[ParagraphContent] = field(default_factory=list)


@dataclass
class AppdxContent:
    """別表・別記様式コンテンツ."""

    appdx_id: str = ""
    appdx_type: str = ""  # "table", "style", "fig", "note", "format"
    title: str = ""
    body: str = ""
