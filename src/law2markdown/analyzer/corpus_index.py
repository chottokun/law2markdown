"""Cross-law corpus index and law abbreviation resolver for multi-law conversion."""

from __future__ import annotations

import re
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Any

from law2markdown.analyzer.reference import _collect_article_text
from law2markdown.models import ArticleContent, LawMetadata
from law2markdown.parser.xml_parser import ParsedLawData

_ERA = r"(?:明治|大正|昭和|平成|令和)"
_KNUM = r"[〇零一二三四五六七八九十百千]+"
_LAW_NUM_BODY = rf"{_ERA}(?:{_KNUM}|元)年[^（）「」、。]{{1,40}}第{_KNUM}号"

_CITE_PAREN_RE = re.compile(rf"（({_LAW_NUM_BODY})(?:。以下「([^「」]+)」という。)?）$")
_ABBR_DEF_RE = re.compile(
    r"以下((?:この|本)(?:法律|政令|省令|府令|規則|編|章|節|款|目|条)において|)「([^「」]{1,40})」という"
)
_LAW_NUM_IN_PAREN_RE = re.compile(rf"^({_LAW_NUM_BODY})。?$")
_SAME_FOREIGN_RE = re.compile(r"(?:同法|同令|同政令|同省令|同府令|同規則|同勅令)$")
_LOCAL_LAW_RE = re.compile(r"(?:この法律|この政令|この省令|この府令|この規則|この命令|本法)$")
_SKIP_PREFIX_RE = re.compile(
    r"(?:附則|別表(?:第?[〇零一二三四五六七八九十百千万\d]+)?|別記|様式|別紙|"
    r"附録|付録|改正前の|廃止前の|施行前の|旧)$"
)
_BOUNDARY_CHAR_RE = re.compile(r"[一-龥々ァ-ヶー]")
_VALID_BEFORE_BOUNDARY = ("及び", "並びに", "又は", "若しくは")
_HIRA_OR_PUNCT_RE = re.compile(r"[ぁ-ゖ、。（）「」＿\s]")
_LAW_SUFFIX_RE = re.compile(r"(?:法|法律|令|規則|省令|府令|条約|協定|規程|勅令|政令)$")


def normalize_law_num(law_num: str) -> str:
    """Normalize a Japanese law number by removing whitespace."""
    return re.sub(r"\s+", "", law_num)


def base_law_id(law_id: str) -> str:
    """Extract canonical base law ID without e-Gov enforcement-date suffix."""
    return law_id.split("_")[0].strip() or law_id


@dataclass
class LawSummary:
    """Lightweight structural summary of a single law for cross-law resolution."""

    law_id: str
    law_num: str
    title: str
    old_title: str = ""
    dir_name: str = ""
    law_type: str = ""
    is_unexecuted: bool = False
    article_ids: dict[str, str] = field(default_factory=dict)
    article_titles: dict[str, str] = field(default_factory=dict)
    article_order: list[str] = field(default_factory=list)
    deleted_articles: set[str] = field(default_factory=set)
    paragraph_counts: dict[str, int] = field(default_factory=dict)
    item_nums: dict[tuple[str, int], set[str]] = field(default_factory=dict)


def build_law_summary(
    parsed: ParsedLawData,
    dir_name: str = "",
    old_title: str = "",
) -> LawSummary:
    """Construct a LawSummary from ParsedLawData."""
    meta = parsed.metadata
    article_ids: dict[str, str] = {}
    article_titles: dict[str, str] = {}
    article_order: list[str] = []
    deleted_articles: set[str] = set()
    paragraph_counts: dict[str, int] = {}
    item_nums: dict[tuple[str, int], set[str]] = {}

    for art in parsed.articles:
        if not art.num:
            continue
        article_ids[art.num] = art.article_id
        article_titles[art.article_id] = f"{art.title}{art.caption}" if art.caption else art.title
        article_order.append(art.num)
        if art.is_deleted:
            deleted_articles.add(art.num)
        paragraph_counts[art.num] = len(art.paragraphs)
        for p_idx, para in enumerate(art.paragraphs, start=1):
            nums = {it.num for it in para.items if it.num}
            if nums:
                item_nums[(art.num, p_idx)] = nums

    return LawSummary(
        law_id=meta.law_id,
        law_num=normalize_law_num(meta.law_num_text),
        title=meta.title,
        old_title=old_title,
        dir_name=dir_name,
        law_type=meta.law_type,
        is_unexecuted=meta.is_unexecuted,
        article_ids=article_ids,
        article_titles=article_titles,
        article_order=article_order,
        deleted_articles=deleted_articles,
        paragraph_counts=paragraph_counts,
        item_nums=item_nums,
    )


class LawCorpusIndex:
    """In-memory cross-law index supporting deterministic lookup by ID, number, or title."""

    def __init__(self) -> None:
        self.by_id: dict[str, LawSummary] = {}
        self.by_num: dict[str, list[LawSummary]] = {}
        self.by_title: dict[str, list[LawSummary]] = {}
        self.by_old_title: dict[str, list[LawSummary]] = {}
        self._max_title_len: int = 0
        self._max_old_title_len: int = 0
        self._title_suffixes2: set[str] = set()
        self._old_title_suffixes2: set[str] = set()

    def register(self, summary: LawSummary) -> None:
        """Register a LawSummary into the corpus index.

        When multiple versions of the same law_id exist (e.g. executed vs unexecuted),
        executed versions take priority for primary lookup.
        """
        existing = self.by_id.get(summary.law_id)
        if existing is None or (existing.is_unexecuted and not summary.is_unexecuted):
            self.by_id[summary.law_id] = summary

        if summary.law_num:
            bucket = self.by_num.setdefault(summary.law_num, [])
            if not any(s.law_id == summary.law_id for s in bucket):
                bucket.append(summary)

        if summary.title:
            bucket = self.by_title.setdefault(summary.title, [])
            if not any(s.law_id == summary.law_id for s in bucket):
                bucket.append(summary)
            if len(summary.title) > self._max_title_len:
                self._max_title_len = len(summary.title)
            if len(summary.title) >= 2:
                self._title_suffixes2.add(summary.title[-2:])

        if summary.old_title:
            bucket = self.by_old_title.setdefault(summary.old_title, [])
            if not any(s.law_id == summary.law_id for s in bucket):
                bucket.append(summary)
            if len(summary.old_title) > self._max_old_title_len:
                self._max_old_title_len = len(summary.old_title)
            if len(summary.old_title) >= 2:
                self._old_title_suffixes2.add(summary.old_title[-2:])

    def _pick_unique(self, candidates: list[LawSummary] | None) -> LawSummary | None:
        if not candidates:
            return None
        if len(candidates) == 1:
            return self.by_id.get(candidates[0].law_id, candidates[0])

        by_base: dict[str, list[LawSummary]] = {}
        for c in candidates:
            by_base.setdefault(base_law_id(c.law_id), []).append(c)

        if len(by_base) == 1:
            for c in candidates:
                if not c.is_unexecuted:
                    return self.by_id.get(c.law_id, c)
            return self.by_id.get(candidates[0].law_id, candidates[0])

        non_empty_bases = [[c for c in cs if not c.is_unexecuted] for cs in by_base.values()]
        non_empty_bases = [cs for cs in non_empty_bases if cs]
        if len(non_empty_bases) == 1:
            return self.by_id.get(non_empty_bases[0][0].law_id, non_empty_bases[0][0])
        return None

    def resolve_by_id(self, law_id: str) -> LawSummary | None:
        """Look up a law by its canonical law_id."""
        return self.by_id.get(law_id)

    def resolve_by_law_num(self, law_num: str) -> LawSummary | None:
        """Look up a unique law by its normalized law number."""
        return self._pick_unique(self.by_num.get(normalize_law_num(law_num)))

    def resolve_by_title(self, title: str) -> LawSummary | None:
        """Look up a unique law by its exact title."""
        return self._pick_unique(self.by_title.get(title))

    def resolve_by_title_suffix(self, text: str) -> tuple[str, LawSummary] | None:
        """Find the longest registered law title matching the suffix of text."""
        if len(text) < 2 or self._max_title_len == 0 or text[-2:] not in self._title_suffixes2:
            return None
        max_len = min(len(text), self._max_title_len)
        for length in range(max_len, 1, -1):
            candidate = text[-length:]
            summary = self.resolve_by_title(candidate)
            if summary is None:
                continue
            if length < len(text):
                prev_ch = text[-length - 1]
                if _BOUNDARY_CHAR_RE.match(prev_ch) and not text[:-length].endswith(
                    _VALID_BEFORE_BOUNDARY
                ):
                    continue
            return candidate, summary
        return None

    def resolve_by_old_title_suffix(self, text: str) -> tuple[str, LawSummary] | None:
        """Find the longest registered obsolete law title matching the suffix of text."""
        if (
            len(text) < 2
            or self._max_old_title_len == 0
            or text[-2:] not in self._old_title_suffixes2
        ):
            return None
        max_len = min(len(text), self._max_old_title_len)
        for length in range(max_len, 1, -1):
            candidate = text[-length:]
            summary = self._pick_unique(self.by_old_title.get(candidate))
            if summary is None:
                continue
            if length < len(text):
                prev_ch = text[-length - 1]
                if _BOUNDARY_CHAR_RE.match(prev_ch) and not text[:-length].endswith(
                    _VALID_BEFORE_BOUNDARY
                ):
                    continue
            return candidate, summary
        return None

    def resolve_parent_law(self, title: str) -> LawSummary | None:
        """Infer the parent act for an enforcement order/rule (施行令/施行規則/施行細則)."""
        for suffix in ("施行令", "施行規則", "施行細則"):
            if title.endswith(suffix):
                base_title = title[: -len(suffix)]
                found = self.resolve_by_title(base_title)
                if found is not None:
                    return found
        return None

    def resolve_cabinet_order(self, title: str) -> LawSummary | None:
        """Infer the cabinet enforcement order (施行令) for an enforcement rule (施行規則)."""
        for suffix in ("施行規則", "施行細則"):
            if title.endswith(suffix):
                order_title = title[: -len(suffix)] + "施行令"
                found = self.resolve_by_title(order_title)
                if found is not None:
                    return found
        return None


def _article_group_key(art: ArticleContent) -> str:
    """Return the narrowest non-article hierarchy key for grouping chapter/section scopes."""
    return "/".join(
        p for p in (art.part, art.chapter, art.section, art.subsection, art.division) if p
    )


class LawAbbreviationMap:
    """Scoped mapping from statutory law abbreviations (e.g. '法', '基準法') to law_id."""

    def __init__(
        self,
        meta: LawMetadata,
        articles: list[ArticleContent],
        corpus_index: LawCorpusIndex,
    ) -> None:
        self.global_map: dict[str, str] = {}
        self.group_map: dict[str, dict[str, str]] = {}
        self.article_map: dict[str, dict[str, str]] = {}
        curr_base_id = base_law_id(meta.law_id)

        for art in articles:
            text = _collect_article_text(art)
            grp_key = _article_group_key(art)
            for m in _ABBR_DEF_RE.finditer(text):
                scope_phrase = m.group(1)
                abbr = m.group(2).strip()
                if not abbr:
                    continue
                target_id = self._resolve_abbr_target(text, m.start(), corpus_index)
                if not target_id or base_law_id(target_id) == curr_base_id:
                    continue
                if not _LAW_SUFFIX_RE.search(abbr) and target_id not in corpus_index.by_id:
                    continue

                if "この条において" in scope_phrase or "本条において" in scope_phrase:
                    self.article_map.setdefault(art.article_id, {})[abbr] = target_id
                elif re.search(r"この(?:編|章|節|款|目)において", scope_phrase):
                    self.group_map.setdefault(grp_key, {})[abbr] = target_id
                else:
                    self.global_map.setdefault(abbr, target_id)

        # Implicit parent law ('法') and cabinet order ('令') for enforcement orders/rules
        if "法" not in self.global_map:
            parent = corpus_index.resolve_parent_law(meta.title)
            if parent is not None and base_law_id(parent.law_id) != curr_base_id:
                self.global_map["法"] = parent.law_id
        if "令" not in self.global_map:
            order = corpus_index.resolve_cabinet_order(meta.title)
            if order is not None and base_law_id(order.law_id) != curr_base_id:
                self.global_map["令"] = order.law_id

    @staticmethod
    def _resolve_abbr_target(
        text: str,
        match_start: int,
        corpus_index: LawCorpusIndex,
    ) -> str | None:
        open_pos = text.rfind("（", 0, match_start)
        if open_pos < 0:
            return None
        inner = text[open_pos + 1 : match_start].strip()
        m_num = _LAW_NUM_IN_PAREN_RE.match(inner)
        if m_num:
            found = corpus_index.resolve_by_law_num(m_num.group(1))
            return found.law_id if found else None
        if inner in ("", "。"):
            before = text[:open_pos]
            res = corpus_index.resolve_by_title_suffix(before)
            if res is not None:
                return res[1].law_id
        return None

    def for_article(self, art: ArticleContent) -> dict[str, str]:
        """Return effective abbreviation -> law_id mapping for the given article."""
        merged = dict(self.global_map)
        grp_key = _article_group_key(art)
        if grp_key and grp_key in self.group_map:
            merged.update(self.group_map[grp_key])
        if art.article_id in self.article_map:
            merged.update(self.article_map[art.article_id])
        return merged


def make_external_resolver(
    current_law_id: str,
    corpus_index: LawCorpusIndex,
    abbr_map: dict[str, str],
) -> Callable[[str, Any], tuple[str, str]]:
    """Create a prefix resolver callback compatible with reference._extract_unit_references."""
    curr_base_id = base_law_id(current_law_id)

    def _resolve(prefix: str, last_any: Any) -> tuple[str, str]:
        stripped = prefix.rstrip()
        if not stripped:
            return "none", ""

        if _LOCAL_LAW_RE.search(stripped):
            return "local", ""

        if _SKIP_PREFIX_RE.search(stripped):
            return "skip", ""

        # 1. Explicit law number citation in parentheses (e.g. （昭和二十二年法律第四十九号...）)
        m_cite = _CITE_PAREN_RE.search(stripped)
        if m_cite:
            found = corpus_index.resolve_by_law_num(m_cite.group(1))
            if found is not None:
                if base_law_id(found.law_id) == curr_base_id:
                    return "local", ""
                return "external", found.law_id
            return "external", ""

        # 2. Relative law reference (同法 / 同令 etc.)
        if _SAME_FOREIGN_RE.search(stripped):
            if last_any is not None and getattr(last_any, "is_foreign", False):
                return "external", getattr(last_any, "law_id", "")
            return "external", ""

        # 3. Longest match across scoped abbreviations and registered law titles
        best_len = 0
        best_law_id = ""

        for abbr, lid in abbr_map.items():
            if stripped.endswith(abbr):
                before = stripped[: -len(abbr)]
                if len(abbr) <= 2 and before and not _HIRA_OR_PUNCT_RE.match(before[-1]):
                    continue
                if len(abbr) > best_len:
                    best_len = len(abbr)
                    best_law_id = lid

        title_hit = corpus_index.resolve_by_title_suffix(stripped)
        if title_hit is not None:
            matched_title, summary = title_hit
            if len(matched_title) > best_len:
                best_len = len(matched_title)
                best_law_id = summary.law_id

        if best_law_id:
            if base_law_id(best_law_id) == curr_base_id:
                return "local", ""
            return "external", best_law_id

        return "none", ""

    return _resolve
