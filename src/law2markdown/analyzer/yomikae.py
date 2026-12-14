"""Structured extractor and deterministic applier for statutory yomikae (text replacement) rules."""

from __future__ import annotations

import re
from typing import Any

from law2markdown.analyzer.reference import (
    _extract_unit_references,
    _is_connector_gap,
    extract_unit_references_with_spans,
    mask_quoted_segments,
)
from law2markdown.models import (
    ArticleContent,
    LawMetadata,
    ReferenceTarget,
    TableContent,
    YomikaeRule,
)

_HEADER_CELL_RE = re.compile(r"^(?:読み替える|読み替えられる|読替え|規定|字句|条項|改める)")
_INLINE_PAIR_CONTINUATION_RE = re.compile(r"^\s*(?:と、|、|及び|並びに)\s*")
_TOARUNOWA_RE = re.compile(r"^\s*とあるのは、?\s*")


def _read_balanced_quote(text: str, start: int) -> tuple[str, int] | None:
    """Read a 「...」 span starting at `start`, supporting intentional nested 「 inside yomikae.

    First tries balanced nesting; if an intentional unmatched opening 「 appears inside
    a statutory replacement literal (e.g. 「「取締役会」とあるのは「「清算人会」),
    falls back to the nearest closing 」.
    """
    if start >= len(text) or text[start] != "「":
        return None
    # Special case: double opening 「「 without matching nested close before 」
    if start + 1 < len(text) and text[start + 1] == "「":
        close_idx = text.find("」", start + 2)
        if close_idx > start and (close_idx + 1 >= len(text) or text[close_idx + 1] != "」"):
            return text[start + 1 : close_idx], close_idx + 1

    depth = 0
    for idx in range(start, len(text)):
        ch = text[idx]
        if ch == "「":
            depth += 1
        elif ch == "」":
            depth -= 1
            if depth == 0:
                return text[start + 1 : idx], idx + 1
    return None


def _expand_table_grid(table: TableContent) -> list[list[str]]:
    """Expand rowspan/colspan cells into a normalized 2D list of strings."""
    grid: list[list[str]] = []
    pending: dict[int, tuple[int, str]] = {}

    def _consume_pending(row_vals: list[str], col_idx: int) -> int:
        while col_idx in pending:
            rem, val = pending[col_idx]
            row_vals.append(val)
            if rem <= 1:
                del pending[col_idx]
            else:
                pending[col_idx] = (rem - 1, val)
            col_idx += 1
        return col_idx

    for row in table.rows:
        row_vals: list[str] = []
        col_idx = _consume_pending(row_vals, 0)
        for cell in row.cells:
            col_idx = _consume_pending(row_vals, col_idx)
            cspan = max(1, cell.colspan)
            rspan = max(1, cell.rowspan)
            cell_txt = cell.text.strip()
            for _ in range(cspan):
                row_vals.append(cell_txt)
                if rspan > 1:
                    pending[col_idx] = (rspan - 1, cell_txt)
                col_idx += 1
        _consume_pending(row_vals, col_idx)
        if row_vals:
            grid.append(row_vals)

    return grid


def _select_inline_targets(
    prefix_text: str,
    span_refs: list[tuple[int, int, int, ReferenceTarget]],
) -> list[ReferenceTarget]:
    """Select the trailing chain of top-level (depth 0) connected targets before 「中」."""
    top_refs = [item for item in span_refs if item[2] == 0]
    if not top_refs:
        return [span_refs[-1][3]] if span_refs else []

    masked_prefix = mask_quoted_segments(prefix_text)
    selected_spans: list[tuple[int, int, int, ReferenceTarget]] = [top_refs[-1]]
    idx = len(top_refs) - 2
    while idx >= 0:
        prev_start, prev_end, _, _ = top_refs[idx]
        curr_start = selected_spans[0][0]
        if prev_start == curr_start:
            # Same token produced multiple targets (e.g. range expansion)
            selected_spans.insert(0, top_refs[idx])
            idx -= 1
            continue
        gap = masked_prefix[prev_end:curr_start]
        if _is_connector_gap(gap):
            selected_spans.insert(0, top_refs[idx])
            idx -= 1
        else:
            break

    # Deduplicate by (law_id, article_num, paragraph_num) preserving order
    out: list[ReferenceTarget] = []
    seen: set[tuple[str, str, int | None]] = set()
    for _, _, _, ref in selected_spans:
        key = (ref.law_id, ref.article_num, ref.paragraph_num)
        if key not in seen:
            seen.add(key)
            out.append(ref)
    return out


def _extract_inline_rules_from_text(
    text: str,
    articles: list[ArticleContent],
    art_by_num: dict[str, ArticleContent],
    art_idx: int,
    para_idx: int | None,
    external_resolver: Any | None = None,
) -> list[YomikaeRule]:
    """Extract inline 「A」とあるのは「B」 yomikae rules from a paragraph/item sentence."""
    if "とあるのは" not in text:
        return []

    source_art = articles[art_idx]
    all_span_refs = extract_unit_references_with_spans(
        text,
        articles,
        art_by_num,
        art_idx=art_idx,
        para_idx=para_idx,
        item_idx=None,
        external_resolver=external_resolver,
    )
    rules: list[YomikaeRule] = []
    pos = 0
    length = len(text)

    while pos < length:
        mid_idx = text.find("中「", pos)
        if mid_idx < 0:
            break

        # Verify first 「before」とあるのは「after」 pair starting at mid_idx + 1
        before_res = _read_balanced_quote(text, mid_idx + 1)
        if before_res is None:
            pos = mid_idx + 1
            continue
        before_text, after_before_pos = before_res
        m_mid = _TOARUNOWA_RE.match(text[after_before_pos:])
        if m_mid is None:
            pos = mid_idx + 1
            continue
        after_start = after_before_pos + m_mid.end()
        after_res = _read_balanced_quote(text, after_start)
        if after_res is None:
            pos = mid_idx + 1
            continue
        after_text, scan_pos = after_res

        pairs: list[tuple[str, str]] = [(before_text, after_text)]

        # Collect chained pairs: と、「C」とあるのは「D」
        while scan_pos < length:
            m_cont = _INLINE_PAIR_CONTINUATION_RE.match(text[scan_pos:])
            if m_cont is None:
                break
            next_q = scan_pos + m_cont.end()
            b2 = _read_balanced_quote(text, next_q)
            if b2 is None:
                break
            b2_text, after_b2 = b2
            m_mid2 = _TOARUNOWA_RE.match(text[after_b2:])
            if m_mid2 is None:
                break
            a2 = _read_balanced_quote(text, after_b2 + m_mid2.end())
            if a2 is None:
                break
            a2_text, scan_pos = a2
            pairs.append((b2_text, a2_text))

        # Resolve top-level target provision(s) from text immediately preceding 「中」
        prefix_text = text[:mid_idx]
        span_refs = [s for s in all_span_refs if s[1] <= mid_idx]
        targets = _select_inline_targets(prefix_text, span_refs)
        for target in targets:
            for b_txt, a_txt in pairs:
                if b_txt:
                    rules.append(
                        YomikaeRule(
                            source_article_id=source_art.article_id,
                            source_paragraph=para_idx,
                            target_law_id=target.law_id,
                            target_article_num=target.article_num,
                            target_paragraph=target.paragraph_num,
                            before_text=b_txt,
                            after_text=a_txt,
                            kind="inline",
                        )
                    )

        pos = scan_pos

    return rules


def _extract_table_rules(
    para_text: str,
    tables: list[TableContent],
    articles: list[ArticleContent],
    art_by_num: dict[str, ArticleContent],
    art_idx: int,
    para_idx: int | None,
    external_resolver: Any | None = None,
) -> list[YomikaeRule]:
    """Extract 3-column table-form yomikae rules (provision | before | after)."""
    if not tables:
        return []
    if "読み替" not in para_text and "読替" not in para_text:
        return []

    source_art = articles[art_idx]
    # Infer default context (e.g. target law or article) from paragraph lead text
    lead_refs: list[ReferenceTarget] = _extract_unit_references(
        para_text,
        articles,
        art_by_num,
        art_idx=art_idx,
        para_idx=para_idx,
        item_idx=None,
        external_resolver=external_resolver,
    )
    default_law_id = lead_refs[-1].law_id if lead_refs else ""
    default_art_num = lead_refs[-1].article_num if lead_refs else ""

    rules: list[YomikaeRule] = []
    for tbl in tables:
        grid = _expand_table_grid(tbl)
        for row_idx, cols in enumerate(grid):
            if len(cols) < 3:
                continue
            prov_cell, before_cell, after_cell = cols[0], cols[1], cols[2]
            if row_idx == 0 and (
                _HEADER_CELL_RE.search(prov_cell) or _HEADER_CELL_RE.search(before_cell)
            ):
                continue
            if not before_cell:
                continue

            # Resolve target provision(s) in left column
            cell_refs = _extract_unit_references(
                prov_cell,
                articles,
                art_by_num,
                art_idx=art_idx,
                para_idx=para_idx,
                item_idx=None,
                external_resolver=external_resolver,
            )
            if not cell_refs:
                if default_art_num:
                    rules.append(
                        YomikaeRule(
                            source_article_id=source_art.article_id,
                            source_paragraph=para_idx,
                            target_law_id=default_law_id,
                            target_article_num=default_art_num,
                            target_paragraph=None,
                            before_text=before_cell,
                            after_text=after_cell,
                            kind="table",
                        )
                    )
                continue

            for ref in cell_refs:
                t_law_id = ref.law_id or default_law_id
                t_art_num = ref.article_num or default_art_num
                if not t_art_num:
                    continue
                rules.append(
                    YomikaeRule(
                        source_article_id=source_art.article_id,
                        source_paragraph=para_idx,
                        target_law_id=t_law_id,
                        target_article_num=t_art_num,
                        target_paragraph=ref.paragraph_num,
                        before_text=before_cell,
                        after_text=after_cell,
                        kind="table",
                    )
                )

    return rules


def _has_yomikae_marker(text: str) -> bool:
    return "とあるのは" in text or "読み替" in text or "読替" in text


def _item_has_yomikae_marker(item: Any) -> bool:
    for s in item.sentences:
        if _has_yomikae_marker(s):
            return True
    for tbl in item.tables:
        if _has_yomikae_marker(tbl.title):
            return True
        for row in tbl.rows:
            for cell in row.cells:
                if _has_yomikae_marker(cell.text):
                    return True
    return any(_item_has_yomikae_marker(sub) for sub in item.subitems)


def _articles_have_yomikae_marker(articles: list[ArticleContent]) -> bool:
    for art in articles:
        for para in art.paragraphs:
            for s in para.sentences:
                if _has_yomikae_marker(s):
                    return True
            for tbl in para.tables:
                if _has_yomikae_marker(tbl.title):
                    return True
                for row in tbl.rows:
                    for cell in row.cells:
                        if _has_yomikae_marker(cell.text):
                            return True
            for item in para.items:
                if _item_has_yomikae_marker(item):
                    return True
    return False


def extract_yomikae_rules(
    articles: list[ArticleContent],
    law_meta: LawMetadata | None = None,
    corpus_index: Any | None = None,
) -> list[YomikaeRule]:
    """Extract all inline and table-form yomikae rules across articles."""
    if not _articles_have_yomikae_marker(articles):
        return []

    art_by_num: dict[str, ArticleContent] = {a.num: a for a in articles if a.num}

    abbr_map_obj: Any | None = None
    if corpus_index is not None and law_meta is not None:
        from law2markdown.analyzer.corpus_index import LawAbbreviationMap

        abbr_map_obj = LawAbbreviationMap(law_meta, articles, corpus_index)

    all_rules: list[YomikaeRule] = []
    for art_idx, art in enumerate(articles):
        art_resolver = None
        if corpus_index is not None and law_meta is not None:
            from law2markdown.analyzer.corpus_index import make_external_resolver

            per_art_abbr = abbr_map_obj.for_article(art) if abbr_map_obj is not None else {}
            art_resolver = make_external_resolver(law_meta.law_id, corpus_index, per_art_abbr)

        art_rules: list[YomikaeRule] = []
        for p_idx, para in enumerate(art.paragraphs, start=1):
            p_text = " ".join(para.sentences)
            if p_text:
                art_rules.extend(
                    _extract_inline_rules_from_text(
                        p_text,
                        articles,
                        art_by_num,
                        art_idx=art_idx,
                        para_idx=p_idx,
                        external_resolver=art_resolver,
                    )
                )
            if para.tables:
                art_rules.extend(
                    _extract_table_rules(
                        p_text,
                        para.tables,
                        articles,
                        art_by_num,
                        art_idx=art_idx,
                        para_idx=p_idx,
                        external_resolver=art_resolver,
                    )
                )
            for item in para.items:
                i_text = " ".join(item.sentences)
                if i_text:
                    art_rules.extend(
                        _extract_inline_rules_from_text(
                            i_text,
                            articles,
                            art_by_num,
                            art_idx=art_idx,
                            para_idx=p_idx,
                            external_resolver=art_resolver,
                        )
                    )
                if item.tables:
                    art_rules.extend(
                        _extract_table_rules(
                            i_text or p_text,
                            item.tables,
                            articles,
                            art_by_num,
                            art_idx=art_idx,
                            para_idx=p_idx,
                            external_resolver=art_resolver,
                        )
                    )

        art.yomikae_rules = art_rules
        all_rules.extend(art_rules)

    return all_rules


def apply_yomikae(text: str, rules: list[YomikaeRule]) -> dict[str, Any]:
    """Deterministically apply a sequence of yomikae rules to target text."""
    transformed = text
    applied: list[dict[str, Any]] = []
    unmatched: list[dict[str, Any]] = []

    for rule in rules:
        count = transformed.count(rule.before_text)
        entry = {
            "before": rule.before_text,
            "after": rule.after_text,
            "kind": rule.kind,
            "occurrences": count,
        }
        if count > 0:
            transformed = transformed.replace(rule.before_text, rule.after_text)
            applied.append(entry)
        else:
            unmatched.append(entry)

    return {
        "original_text": text,
        "transformed_text": transformed,
        "applied_rules": applied,
        "unmatched_rules": unmatched,
    }
