"""Reference analyzer for extracting citations, delegations, and building graphs."""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any

from law2markdown.models import AppdxContent, ArticleContent, ItemContent, ReferenceTarget

KANJI_DIGITS: dict[str, int] = {
    "〇": 0,
    "零": 0,
    "一": 1,
    "二": 2,
    "三": 3,
    "四": 4,
    "五": 5,
    "六": 6,
    "七": 7,
    "八": 8,
    "九": 9,
}

KANJI_UNITS: dict[str, int] = {
    "十": 10,
    "百": 100,
    "千": 1000,
    "万": 10000,
}

_NUM_CHARS = r"[〇零一二三四五六七八九十百千万\d]+"
_REL_COUNT_CHARS = r"[二三四五六七八九十]+"

_COMPOUND_REF_RE = re.compile(
    rf"(?=第|前|次|同)"
    rf"(?:第(?P<art_main>{_NUM_CHARS})条(?P<art_sub>(?:の{_NUM_CHARS})*)"
    rf"|(?P<art_rel>前条|次条|同条|前(?P<art_prev_n>{_REL_COUNT_CHARS})条)(?!例))?"
    rf"(?:第(?P<para_num>{_NUM_CHARS})項"
    rf"|(?P<para_rel>前項|次項|同項|前(?P<para_prev_n>{_REL_COUNT_CHARS})項))?"
    rf"(?:第(?P<item_main>{_NUM_CHARS})号(?P<item_sub>(?:の{_NUM_CHARS})*)"
    rf"|(?P<item_rel>前号|次号|同号|前(?P<item_prev_n>{_REL_COUNT_CHARS})号))?"
)

_PAREN_SEGMENT_RE = re.compile(r"（[^（）]*）")
_CONNECTOR_GAP_RE = re.compile(
    r"^(?:、|及び|並びに|又は|若しくは|から|まで|の規定|本文|ただし書|"
    r"前段|後段|柱書き|各号列記以外の部分|各号|\s)*$"
)

_LOCAL_LAW_PREFIX_RE = re.compile(
    r"(?:この法律|この政令|この省令|この府令|この規則|この命令|本法)$"
)
_SKIP_PREFIX_RE = re.compile(
    r"(?:附則|別表(?:第?[〇零一二三四五六七八九十百千万\d]+)?|別記|様式|別紙|"
    r"附録|付録|改正前の|廃止前の|施行前の|旧)$"
)
_SAME_FOREIGN_RE = re.compile(r"(?:同法|同令|同政令|同省令|同府令|同規則|同勅令)$")
_FOREIGN_LAW_NUM_RE = re.compile(
    r"（(?:明治|大正|昭和|平成|令和)(?:[〇零一二三四五六七八九十百千]+|元)年"
    r"[^（）「」、。]{1,40}第[〇零一二三四五六七八九十百千]+号"
    r"(?:。[^（）]{0,40}以下[^（）]{0,30}「[^「」]+」という。?)?）$"
)
_ALIAS_PAREN_TAIL_RE = re.compile(r"（[^（）]{0,40}以下[^（）]{0,30}「[^「」]+」という。?）$")
_BARE_PARENT_LAW_RE = re.compile(r"(?:^|[^一-龥々ァ-ヶー本])(?:法|令)$")
_FOREIGN_LAW_NAME_RE = re.compile(
    r"([一-龥ァ-ヶー]{1,40}(?:法律|政令|省令|府令|勅令|規則|規程|条約|協定|法|令))$"
)
_NON_LAW_NOUNS: frozenset[str] = frozenset(
    {
        "方法",
        "違法",
        "適法",
        "合法",
        "手法",
        "立法",
        "司法",
        "法令",
        "命令",
        "指令",
        "訓令",
        "政令",
        "省令",
        "府令",
        "規則",
        "法律",
    }
)


def kanji_to_int(k_str: str) -> int:
    """Convert Japanese kanji numeral string to integer."""
    if not k_str:
        return 0
    if k_str.isdigit():
        return int(k_str)

    # Direct position digits like 二〇一五
    if all(ch in KANJI_DIGITS for ch in k_str):
        val = 0
        for ch in k_str:
            val = val * 10 + KANJI_DIGITS[ch]
        return val

    total = 0
    section_val = 0
    curr_digit = 1
    digit_set = False

    for ch in k_str:
        if ch in KANJI_DIGITS:
            curr_digit = KANJI_DIGITS[ch]
            digit_set = True
        elif ch in KANJI_UNITS:
            unit = KANJI_UNITS[ch]
            if unit == 10000:
                if not digit_set and curr_digit == 1:
                    section_val += 1
                else:
                    section_val += curr_digit
                total += section_val * 10000
                section_val = 0
                curr_digit = 1
                digit_set = False
            else:
                if not digit_set:
                    curr_digit = 1
                section_val += curr_digit * unit
                curr_digit = 0
                digit_set = False
        else:
            continue

    if digit_set:
        section_val += curr_digit
    total += section_val
    return total


def normalize_num_parts(main_str: str, sub_str: str = "") -> str:
    """Normalize kanji/digit main and sub numbers to e-Gov Num format (e.g. '12_2')."""
    parts = [str(kanji_to_int(main_str))]
    if sub_str:
        for sub in re.findall(rf"の({_NUM_CHARS})", sub_str):
            parts.append(str(kanji_to_int(sub)))
    return "_".join(parts)


def parse_num_tuple(num_str: str) -> tuple[int, ...] | None:
    """Parse normalized e-Gov Num string (e.g. '12_2') into integer tuple for ordering."""
    if not num_str or ":" in num_str:
        return None
    try:
        return tuple(int(part) for part in num_str.split("_"))
    except ValueError:
        return None


_DOUBLE_OPEN_YOMIKAE_RE = re.compile(r"「「([^」]+)」とあるのは、?「「([^」]+)」")
_QUOTE_CHAR_RE = re.compile(r"[「」]")
_BRACKET_CHAR_RE = re.compile(r"[（）]")
_TABLE_REF_RE = re.compile(rf"別表第?({_NUM_CHARS})")


def mask_quoted_segments(text: str) -> str:
    """Mask text inside Japanese quotation marks 「...」 while preserving string length.

    Nested quotation marks are handled via a depth counter. Intentional double-opening
    quotes in statutory yomikae clauses (e.g. 「「X」とあるのは「「Y」) are neutralized
    in equal length so subsequent text is not accidentally masked.
    """
    if "「" not in text:
        return text

    normalized = (
        _DOUBLE_OPEN_YOMIKAE_RE.sub(
            lambda m: m.group(0).replace("「「", "「＿"),
            text,
        )
        if "「「" in text
        else text
    )
    out: list[str] = []
    depth = 0
    last_idx = 0
    for m in _QUOTE_CHAR_RE.finditer(normalized):
        idx = m.start()
        if idx > last_idx:
            out.append("＿" * (idx - last_idx) if depth > 0 else normalized[last_idx:idx])
        if m.group(0) == "「":
            depth += 1
            out.append("「" if depth == 1 else "＿")
        else:
            if depth > 0:
                depth -= 1
                out.append("」" if depth == 0 else "＿")
            else:
                out.append("」")
        last_idx = idx + 1
    if last_idx < len(normalized):
        out.append("＿" * (len(normalized) - last_idx) if depth > 0 else normalized[last_idx:])
    return "".join(out)


def _compute_depths_at(text: str, positions: list[int]) -> list[int]:
    """Compute full-width parenthesis depth at strictly increasing target indices."""
    if "（" not in text:
        return [0] * len(positions)
    out: list[int] = []
    depth = 0
    pos_idx = 0
    n_pos = len(positions)
    for m in _BRACKET_CHAR_RE.finditer(text):
        b_pos = m.start()
        while pos_idx < n_pos and positions[pos_idx] < b_pos:
            out.append(depth)
            pos_idx += 1
        if pos_idx >= n_pos:
            break
        if m.group(0) == "（":
            depth += 1
        else:
            depth = max(0, depth - 1)
    while pos_idx < n_pos:
        out.append(depth)
        pos_idx += 1
    return out


def _compute_bracket_depths(text: str) -> list[int]:
    """Compute nesting depth of full-width parentheses （...） at each character index."""
    depths: list[int] = []
    depth = 0
    for ch in text:
        if ch == "（":
            depth += 1
            depths.append(depth)
        elif ch == "）":
            depths.append(depth)
            depth = max(0, depth - 1)
        else:
            depths.append(depth)
    return depths


def _is_connector_gap(gap: str) -> bool:
    """Return True if the text between two references contains only connectors/parentheticals."""
    cleaned = gap
    prev = None
    while prev != cleaned:
        prev = cleaned
        cleaned = _PAREN_SEGMENT_RE.sub("", cleaned)
    return bool(_CONNECTOR_GAP_RE.match(cleaned))


def _classify_prefix(prefix: str) -> tuple[str, str]:
    """Classify the prefix immediately preceding a reference token.

    Returns:
        Tuple of (kind, matched_label) where kind is one of:
        'local', 'skip', 'same_foreign', 'foreign', or 'none'.
    """
    stripped = prefix.rstrip()
    if not stripped:
        return "none", ""

    if _LOCAL_LAW_PREFIX_RE.search(stripped):
        return "local", ""

    if _SKIP_PREFIX_RE.search(stripped):
        return "skip", ""

    if _SAME_FOREIGN_RE.search(stripped):
        return "same_foreign", stripped[-2:]

    if _FOREIGN_LAW_NUM_RE.search(stripped):
        return "foreign", ""

    if _ALIAS_PAREN_TAIL_RE.search(stripped):
        before_alias = _ALIAS_PAREN_TAIL_RE.sub("", stripped).rstrip()
        m_alias_name = _FOREIGN_LAW_NAME_RE.search(before_alias)
        if m_alias_name:
            cand = m_alias_name.group(1)
            if cand not in _NON_LAW_NOUNS and not cand.endswith(
                ("方法", "違法", "適法", "合法", "手法", "立法", "司法", "法令", "命令", "指令")
            ):
                return "foreign", cand

    m_name = _FOREIGN_LAW_NAME_RE.search(stripped)
    if m_name:
        cand = m_name.group(1)
        if cand not in _NON_LAW_NOUNS and not cand.endswith(
            ("方法", "違法", "適法", "合法", "手法", "立法", "司法", "法令", "命令", "指令")
        ):
            return "foreign", cand

    if _BARE_PARENT_LAW_RE.search(stripped):
        return "foreign", stripped[-1]

    return "none", ""


def extract_references_from_text(text: str) -> dict[str, list[str]]:
    """Extract citations, relative references, and delegations from text."""
    masked = mask_quoted_segments(text)
    results: dict[str, list[str]] = {
        "articles": [],
        "relative": [],
        "delegations": [],
        "tables": [],
    }

    # Relative references
    rel_patterns = [
        "前条",
        "次条",
        "前二条",
        "同条",
        "前項",
        "次項",
        "同項",
        "前号",
        "次号",
        "同号",
    ]
    for rel in rel_patterns:
        if rel in masked:
            results["relative"].append(rel)

    # Article citations (e.g. 第十二条, 第12条, 第一条の二)
    art_matches = re.findall(
        rf"第({_NUM_CHARS})条((?:の{_NUM_CHARS})*)",
        masked,
    )
    for main_num, sub_part in art_matches:
        raw_match = f"第{main_num}条{sub_part}"
        results["articles"].append(raw_match)

    # Delegation patterns (e.g. 政令で定める, 厚生労働省令で定める)
    del_matches = re.findall(
        r"([^\s、。]{0,10}(?:政令|府省令|省令|規則|告示|府令|令)で定め(?:る|た|ている))",
        masked,
    )
    results["delegations"].extend(del_matches)

    # Appendix tables (e.g. 別表第一, 別表第1)
    tbl_matches = re.findall(rf"別表第?({_NUM_CHARS})", masked)
    for m in tbl_matches:
        results["tables"].append(f"別表第{m}")

    return results


def _collect_article_text(art: ArticleContent) -> str:
    """Collect all sentences from an article's paragraphs and items."""
    parts: list[str] = []

    def _walk_item(item: ItemContent) -> None:
        parts.extend(item.sentences)
        for sub in item.subitems:
            _walk_item(sub)

    for p in art.paragraphs:
        parts.extend(p.sentences)
        for item in p.items:
            _walk_item(item)

    return " ".join(parts)


@dataclass
class _ResolvedSlot:
    """Tracks the most recently resolved reference at a given parenthesis depth."""

    end: int
    is_foreign: bool = False
    law_id: str = ""
    article_num: str = ""
    article_id: str = ""
    paragraph_num: int | None = None
    item_num: str = ""


def _resolve_item_anchor(
    target_art: ArticleContent | None,
    para_num: int | None,
    item_num: str,
) -> str:
    """Build anchor_id compatible with render_article_markdown (e.g. 'p2' or 'p2-i1')."""
    if para_num is None:
        return ""
    if not item_num:
        return f"p{para_num}"
    if target_art and 1 <= para_num <= len(target_art.paragraphs):
        para = target_art.paragraphs[para_num - 1]
        for idx, it in enumerate(para.items, start=1):
            if it.num == item_num:
                return f"p{para_num}-i{idx}"
            if it.title and str(kanji_to_int(it.title)) == item_num:
                return f"p{para_num}-i{idx}"
    if item_num.isdigit():
        return f"p{para_num}-i{item_num}"
    return f"p{para_num}"


def extract_unit_references_with_spans(
    text: str,
    articles: list[ArticleContent],
    art_by_num: dict[str, ArticleContent],
    art_idx: int,
    para_idx: int | None,
    item_idx: int | None,
    external_resolver: Any | None = None,
) -> list[tuple[int, int, int, ReferenceTarget]]:
    """Extract and resolve references with (start, end, bracket_depth, ReferenceTarget)."""
    if not text or (
        "第" not in text and "前" not in text and "次" not in text and "同" not in text
    ):
        return []

    masked = mask_quoted_segments(text)
    matches = [m for m in _COMPOUND_REF_RE.finditer(masked) if m.start() != m.end()]
    if not matches:
        return []

    match_depths = _compute_depths_at(masked, [m.start() for m in matches])
    curr_art = articles[art_idx]
    results: list[tuple[int, int, int, ReferenceTarget]] = []

    last_by_depth: dict[int, _ResolvedSlot] = {}
    last_art_by_depth: dict[int, _ResolvedSlot] = {}
    last_para_by_depth: dict[int, _ResolvedSlot] = {}
    last_item_by_depth: dict[int, _ResolvedSlot] = {}
    last_any: _ResolvedSlot | None = None
    last_art_any: _ResolvedSlot | None = None
    last_para_any: _ResolvedSlot | None = None
    last_item_any: _ResolvedSlot | None = None
    last_foreign_any: _ResolvedSlot | None = None

    for m, dep in zip(matches, match_depths, strict=True):
        # Ignore matches immediately followed by 様式/書式
        tail_preview = masked[m.end() : m.end() + 2]
        if tail_preview in ("様式", "書式"):
            continue

        start_pos = m.start()
        for store in (last_by_depth, last_art_by_depth, last_para_by_depth, last_item_by_depth):
            for k in [k for k in store if k > dep]:
                del store[k]

        gd = m.groupdict()
        art_main = gd.get("art_main")
        art_sub = gd.get("art_sub") or ""
        art_rel = gd.get("art_rel")
        art_prev_n = gd.get("art_prev_n")
        para_str = gd.get("para_num")
        para_rel = gd.get("para_rel")
        para_prev_n = gd.get("para_prev_n")
        item_main = gd.get("item_main")
        item_sub = gd.get("item_sub") or ""
        item_rel = gd.get("item_rel")
        item_prev_n = gd.get("item_prev_n")

        prefix = masked[max(0, start_pos - 240) : start_pos]
        prefix_kind = "none"
        resolved_ext_law_id = ""
        if external_resolver is not None:
            ext_kind, ext_law_id = external_resolver(prefix, last_foreign_any or last_any)
            if ext_kind == "local":
                prefix_kind = "local"
            elif ext_kind == "skip":
                prefix_kind = "skip"
            elif ext_kind == "external":
                prefix_kind = "foreign"
                resolved_ext_law_id = ext_law_id
        if prefix_kind == "none":
            prefix_kind, _ = _classify_prefix(prefix)

        if prefix_kind == "skip":
            continue

        prev_same_depth = last_by_depth.get(dep)
        is_connected = False
        is_range_from_prev = False
        gap_from_prev = ""
        if prev_same_depth is not None:
            gap_from_prev = masked[prev_same_depth.end : start_pos]
            is_connected = _is_connector_gap(gap_from_prev)
            if is_connected and "から" in gap_from_prev and masked[m.end() : m.end() + 2] == "まで":
                is_range_from_prev = True

        # Current-article relative paragraph/item markers (前項/次項/前〇項) always anchor
        # to the current article unless an explicit article prefix was given.
        is_local_rel_para = bool(
            not art_main and not art_rel and (para_rel in ("前項", "次項") or para_prev_n)
        )
        is_local_rel_item = bool(
            not art_main
            and not art_rel
            and not para_str
            and not para_rel
            and (item_rel in ("前号", "次号") or item_prev_n)
        )

        # Determine if this token targets a foreign law
        is_foreign = False
        target_law_id = ""
        if prefix_kind in ("foreign", "same_foreign"):
            is_foreign = True
            target_law_id = resolved_ext_law_id
            if prefix_kind == "same_foreign" and not target_law_id and last_foreign_any is not None:
                target_law_id = last_foreign_any.law_id
        elif prefix_kind == "none" and not is_local_rel_para and not is_local_rel_item:
            if is_connected and prev_same_depth is not None and prev_same_depth.is_foreign:
                is_foreign = True
                target_law_id = prev_same_depth.law_id

        # Resolve target article(s)
        target_art_nums: list[str] = []
        inherited_slot: _ResolvedSlot | None = None
        ref_kind = "article"

        if art_main:
            target_art_nums = [normalize_num_parts(art_main, art_sub)]
        elif art_rel:
            ref_kind = "relative"
            if art_rel == "前条":
                if not is_foreign and art_idx > 0:
                    target_art_nums = [articles[art_idx - 1].num]
            elif art_rel == "次条":
                if not is_foreign and art_idx + 1 < len(articles):
                    target_art_nums = [articles[art_idx + 1].num]
            elif art_rel == "同条":
                src = last_art_by_depth.get(dep) or last_art_any
                if src and src.article_num:
                    target_art_nums = [src.article_num]
                    is_foreign = src.is_foreign
                    target_law_id = src.law_id
            elif art_prev_n and not is_foreign:
                count = kanji_to_int(art_prev_n)
                for offset in range(1, count + 1):
                    if art_idx - offset >= 0:
                        target_art_nums.append(articles[art_idx - offset].num)
        elif is_local_rel_para or is_local_rel_item:
            target_art_nums = [curr_art.num]
            is_foreign = False
            target_law_id = ""
        elif para_rel == "同項":
            src = last_para_by_depth.get(dep) or last_para_any
            if src and src.article_num:
                inherited_slot = src
                target_art_nums = [src.article_num]
                is_foreign = src.is_foreign
                target_law_id = src.law_id
            else:
                target_art_nums = [curr_art.num]
        elif item_rel == "同号" and not para_str and not para_rel:
            src = last_item_by_depth.get(dep) or last_item_any
            if src and src.article_num:
                inherited_slot = src
                target_art_nums = [src.article_num]
                is_foreign = src.is_foreign
                target_law_id = src.law_id
            else:
                target_art_nums = [curr_art.num]
        else:
            # No article specified; inherit from connected context or enclosing bracket
            if is_connected and prev_same_depth is not None and prev_same_depth.article_num:
                inherited_slot = prev_same_depth
            elif dep > 0 and (dep - 1) in last_by_depth:
                outer = last_by_depth[dep - 1]
                outer_gap = masked[outer.end : start_pos]
                if outer_gap in ("（", "各号（", "本文（", "ただし書（"):
                    inherited_slot = outer

            if inherited_slot is not None and inherited_slot.article_num:
                target_art_nums = [inherited_slot.article_num]
                is_foreign = inherited_slot.is_foreign
                target_law_id = inherited_slot.law_id
            elif not is_foreign:
                target_art_nums = [curr_art.num]

        # Resolve target paragraph(s)
        target_para_nums: list[int | None] = [None]
        if para_str:
            target_para_nums = [kanji_to_int(para_str)]
        elif para_rel:
            ref_kind = "relative"
            if para_rel == "前項":
                if para_idx is not None and para_idx > 1:
                    target_para_nums = [para_idx - 1]
            elif para_rel == "次項":
                if para_idx is not None and para_idx < len(curr_art.paragraphs):
                    target_para_nums = [para_idx + 1]
            elif para_rel == "同項":
                src = last_para_by_depth.get(dep) or last_para_any
                if src and src.paragraph_num is not None:
                    target_para_nums = [src.paragraph_num]
            elif para_prev_n and para_idx is not None:
                count = kanji_to_int(para_prev_n)
                target_para_nums = [para_idx - o for o in range(1, count + 1) if para_idx - o >= 1]
        elif (item_main or item_rel) and not art_main and not art_rel:
            # Only fill current paragraph index when targeting the current article itself
            if inherited_slot is not None and (
                inherited_slot.is_foreign or inherited_slot.article_num != curr_art.num
            ):
                target_para_nums = [inherited_slot.paragraph_num]
            elif is_connected and prev_same_depth and prev_same_depth.paragraph_num is not None:
                target_para_nums = [prev_same_depth.paragraph_num]
            elif not is_foreign and target_art_nums == [curr_art.num] and para_idx is not None:
                target_para_nums = [para_idx]

        # Resolve target item(s)
        target_item_nums: list[str] = [""]
        if item_main:
            target_item_nums = [normalize_num_parts(item_main, item_sub)]
        elif item_rel:
            ref_kind = "relative"
            if item_rel == "前号":
                if item_idx is not None and item_idx > 1:
                    target_item_nums = [str(item_idx - 1)]
            elif item_rel == "次号":
                if (
                    para_idx is not None
                    and item_idx is not None
                    and 1 <= para_idx <= len(curr_art.paragraphs)
                    and item_idx < len(curr_art.paragraphs[para_idx - 1].items)
                ):
                    target_item_nums = [str(item_idx + 1)]
            elif item_rel == "同号":
                src = last_item_by_depth.get(dep) or last_item_any
                if src and src.item_num:
                    target_item_nums = [src.item_num]
            elif item_prev_n and item_idx is not None:
                count = kanji_to_int(item_prev_n)
                target_item_nums = [
                    str(item_idx - o) for o in range(1, count + 1) if item_idx - o >= 1
                ]

        # Expand article or paragraph ranges (e.g. 第三条から第五条まで / 第一項から第三項まで)
        if is_range_from_prev and prev_same_depth is not None and not is_foreign:
            if art_main and prev_same_depth.article_num and len(target_art_nums) == 1:
                start_t = parse_num_tuple(prev_same_depth.article_num)
                end_t = parse_num_tuple(target_art_nums[0])
                if start_t and end_t and start_t <= end_t:
                    expanded_arts: list[str] = []
                    for a in articles:
                        at = parse_num_tuple(a.num)
                        if at and start_t <= at <= end_t:
                            expanded_arts.append(a.num)
                    if expanded_arts:
                        target_art_nums = expanded_arts
                        ref_kind = "range"
            elif (
                not art_main
                and para_str
                and prev_same_depth.paragraph_num is not None
                and len(target_para_nums) == 1
                and target_para_nums[0] is not None
                and prev_same_depth.paragraph_num <= target_para_nums[0]
            ):
                target_para_nums = list(
                    range(prev_same_depth.paragraph_num, target_para_nums[0] + 1)
                )
                ref_kind = "range"

        raw_token = text[m.start() : m.end()]
        primary_art_num = target_art_nums[-1] if target_art_nums else ""
        primary_para_num = target_para_nums[-1] if target_para_nums else None
        primary_item_num = target_item_nums[-1] if target_item_nums else ""
        primary_art_id = ""

        if is_foreign:
            if target_law_id:
                for a_num in target_art_nums or [""]:
                    for p_num in target_para_nums:
                        for i_num in target_item_nums:
                            results.append(
                                (
                                    m.start(),
                                    m.end(),
                                    dep,
                                    ReferenceTarget(
                                        law_id=target_law_id,
                                        article_id="",
                                        article_num=a_num,
                                        paragraph_num=p_num,
                                        item_num=i_num,
                                        anchor_id=f"p{p_num}" if p_num is not None else "",
                                        ref_kind="external",
                                        raw_text=raw_token,
                                    ),
                                )
                            )
        else:
            for a_num in target_art_nums:
                target_art = art_by_num.get(a_num)
                t_art_id = target_art.article_id if target_art else ""
                if a_num == primary_art_num:
                    primary_art_id = t_art_id
                for p_num in target_para_nums:
                    for i_num in target_item_nums:
                        anchor = _resolve_item_anchor(target_art, p_num, i_num)
                        results.append(
                            (
                                m.start(),
                                m.end(),
                                dep,
                                ReferenceTarget(
                                    law_id="",
                                    article_id=t_art_id,
                                    article_num=a_num,
                                    paragraph_num=p_num,
                                    item_num=i_num,
                                    anchor_id=anchor,
                                    ref_kind=ref_kind,
                                    raw_text=raw_token,
                                ),
                            )
                        )

        slot = _ResolvedSlot(
            end=m.end(),
            is_foreign=is_foreign,
            law_id=target_law_id,
            article_num=primary_art_num,
            article_id=primary_art_id,
            paragraph_num=primary_para_num,
            item_num=primary_item_num,
        )
        last_by_depth[dep] = slot
        last_any = slot
        if is_foreign and target_law_id:
            last_foreign_any = slot
        if art_main or art_rel:
            last_art_by_depth[dep] = slot
            last_art_any = slot
        if primary_para_num is not None:
            last_para_by_depth[dep] = slot
            last_para_any = slot
        if primary_item_num:
            last_item_by_depth[dep] = slot
            last_item_any = slot

    return results


def _extract_unit_references(
    text: str,
    articles: list[ArticleContent],
    art_by_num: dict[str, ArticleContent],
    art_idx: int,
    para_idx: int | None,
    item_idx: int | None,
    external_resolver: Any | None = None,
) -> list[ReferenceTarget]:
    """Extract and resolve structured references within a single paragraph or item unit."""
    return [
        ref
        for _, _, _, ref in extract_unit_references_with_spans(
            text,
            articles,
            art_by_num,
            art_idx=art_idx,
            para_idx=para_idx,
            item_idx=item_idx,
            external_resolver=external_resolver,
        )
    ]


def build_reference_graph(
    articles: list[ArticleContent],
    appendices: list[AppdxContent] | None = None,
    external_resolver: Any | None = None,
    corpus_index: Any | None = None,
    law_meta: Any | None = None,
) -> None:
    """Analyze citations in articles and populate outbound, inbound, and external references."""
    art_by_num: dict[str, ArticleContent] = {}
    table_by_title: dict[str, AppdxContent] = {}

    for art in articles:
        if art.num:
            art_by_num[art.num] = art

    if appendices:
        for app in appendices:
            if app.appdx_type == "table":
                table_by_title[app.title] = app

    abbr_map_obj: Any | None = None
    if corpus_index is not None and law_meta is not None and external_resolver is None:
        from law2markdown.analyzer.corpus_index import LawAbbreviationMap, make_external_resolver

        abbr_map_obj = LawAbbreviationMap(law_meta, articles, corpus_index)

    for art_idx, art in enumerate(articles):
        out_refs: set[str] = set()
        ext_refs: set[str] = set()
        structured: list[ReferenceTarget] = []

        art_resolver = external_resolver
        if art_resolver is None and corpus_index is not None and law_meta is not None:
            from law2markdown.analyzer.corpus_index import make_external_resolver

            per_art_abbr = abbr_map_obj.for_article(art) if abbr_map_obj is not None else {}
            art_resolver = make_external_resolver(law_meta.law_id, corpus_index, per_art_abbr)

        # Walk paragraphs and items with position context for relative refs (前項 / 前号)
        for p_idx, para in enumerate(art.paragraphs, start=1):
            p_text = " ".join(para.sentences)
            if p_text:
                structured.extend(
                    _extract_unit_references(
                        p_text,
                        articles,
                        art_by_num,
                        art_idx=art_idx,
                        para_idx=p_idx,
                        item_idx=None,
                        external_resolver=art_resolver,
                    )
                )

            def _walk_items(
                items: list[ItemContent],
                p_num_cur: int,
                cur_art_idx: int,
                acc: list[ReferenceTarget],
                resolver_fn: Any,
            ) -> None:
                for i_idx, item in enumerate(items, start=1):
                    i_text = " ".join(item.sentences)
                    if i_text:
                        acc.extend(
                            _extract_unit_references(
                                i_text,
                                articles,
                                art_by_num,
                                art_idx=cur_art_idx,
                                para_idx=p_num_cur,
                                item_idx=i_idx,
                                external_resolver=resolver_fn,
                            )
                        )
                    if item.subitems:
                        _walk_items(item.subitems, p_num_cur, cur_art_idx, acc, resolver_fn)

            _walk_items(para.items, p_idx, art_idx, structured, art_resolver)

        # Populate outbound_references and external_references
        for ref in structured:
            if not ref.law_id:
                if ref.article_id and ref.article_id != art.article_id:
                    out_refs.add(ref.article_id)
            else:
                if corpus_index is not None:
                    target_law = corpus_index.resolve_by_id(ref.law_id)
                    if target_law is not None:
                        target_art_id = (
                            target_law.article_ids.get(ref.article_num, "")
                            if ref.article_num
                            else ""
                        )
                        ref.article_id = target_art_id
                        if target_art_id:
                            ext_refs.add(f"{ref.law_id}#{target_art_id}")
                        else:
                            ext_refs.add(ref.law_id)
                else:
                    ext_refs.add(ref.law_id)

        # Resolve table citations only when tables exist and 別表 appears
        if table_by_title:
            full_text = _collect_article_text(art)
            if "別表" in full_text:
                for m_tbl in _TABLE_REF_RE.findall(mask_quoted_segments(full_text)):
                    tbl = f"別表第{m_tbl}"
                    for t_title, t_app in table_by_title.items():
                        if tbl in t_title or t_title in tbl:
                            out_refs.add(t_app.appdx_id)
                            structured.append(
                                ReferenceTarget(
                                    law_id="",
                                    article_id=t_app.appdx_id,
                                    ref_kind="table",
                                    raw_text=tbl,
                                )
                            )

        art.structured_references = structured
        art.outbound_references = sorted(out_refs)
        art.external_references = sorted(ext_refs)

    # Build inbound references (reverse index)
    inbound_map: dict[str, set[str]] = {a.article_id: set() for a in articles}
    for art in articles:
        for out_id in art.outbound_references:
            if out_id in inbound_map:
                inbound_map[out_id].add(art.article_id)

    for art in articles:
        art.inbound_references = sorted(inbound_map.get(art.article_id, set()))
