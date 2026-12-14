"""Deterministic integrity checker for e-Gov statutory XML sources."""

from __future__ import annotations

import json
import multiprocessing
import os
import re
import zipfile
from concurrent.futures import ProcessPoolExecutor
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any

from law2markdown.analyzer.corpus_index import (
    LawCorpusIndex,
    LawSummary,
    parse_law_summary_from_xml,
)
from law2markdown.analyzer.reference import (
    _collect_article_text,
    build_reference_graph,
    mask_quoted_segments,
    normalize_num_parts,
    parse_num_tuple,
)
from law2markdown.analyzer.yomikae import extract_yomikae_rules
from law2markdown.models import ArticleContent, ItemContent
from law2markdown.parser.csv_parser import parse_law_csv_content
from law2markdown.parser.xml_parser import ParsedLawData, parse_law_xml

_NUM_CHARS = r"[〇零一二三四五六七八九十百千万]+"
_ARTICLE_TITLE_RE = re.compile(rf"^第({_NUM_CHARS})条((?:の{_NUM_CHARS})*)$")
_DUP_PUNCT_RE = re.compile(r"、、|。。|、。|。、")
_MALFORMED_ART_RE = re.compile(
    rf"第{_NUM_CHARS}の{_NUM_CHARS}条|第{_NUM_CHARS}条(?:の{_NUM_CHARS})+条"
)
_HISTORICAL_PREFIX_RE = re.compile(r"(?:改正前の|廃止前の|旧)$")
_OLD_TITLE_BOUNDARY_RE = re.compile(r"[一-龥々ァ-ヶー]")
_OLD_TITLE_VALID_PREFIX = ("及び", "並びに", "又は", "若しくは")


@dataclass
class IntegrityIssue:
    """Single source integrity finding on an e-Gov law XML."""

    category: str
    severity: str  # "warning" | "error"
    law_id: str
    law_title: str
    location: str
    message: str
    evidence: str = ""


@dataclass
class IntegrityReport:
    """Aggregated integrity audit report across one or more laws."""

    laws_checked: int = 0
    articles_checked: int = 0
    issues: list[IntegrityIssue] = field(default_factory=list)

    def counts_by_category(self) -> dict[str, int]:
        """Return issue counts grouped by category."""
        counts: dict[str, int] = {}
        for issue in self.issues:
            counts[issue.category] = counts.get(issue.category, 0) + 1
        return dict(sorted(counts.items()))

    def to_dict(self) -> dict[str, Any]:
        """Serialize report into a JSON-compatible dictionary."""
        return {
            "laws_checked": self.laws_checked,
            "articles_checked": self.articles_checked,
            "total_issues": len(self.issues),
            "counts_by_category": self.counts_by_category(),
            "issues": [asdict(i) for i in self.issues],
        }

    def write_json(self, output_path: str | Path) -> Path:
        """Write report as UTF-8 JSON to output_path."""
        target = Path(output_path)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(
            json.dumps(self.to_dict(), ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )
        return target


_YOMIKAE_DOUBLE_QUOTE_RE = re.compile(r"「「([^」]+)」とあるのは、?「「([^」]+)」")


def _collect_table_texts(tables: list[Any]) -> list[str]:
    """Flatten all cell texts from TableContent objects."""
    parts: list[str] = []
    for tbl in tables:
        if tbl.title:
            parts.append(tbl.title)
        for row in tbl.rows:
            for cell in row.cells:
                if cell.text:
                    parts.append(cell.text)
    return parts


def _article_target_text(art: ArticleContent, paragraph_num: int | None) -> str:
    """Return text of the specified article or paragraph (including tables) for yomikae checks."""
    if paragraph_num is None:
        parts = [art.caption or "", _collect_article_text(art)]
        for para in art.paragraphs:
            parts.extend(_collect_table_texts(para.tables))
            for it in para.items:
                parts.extend(_collect_table_texts(it.tables))
        return "".join(parts)
    if 1 <= paragraph_num <= len(art.paragraphs):
        para = art.paragraphs[paragraph_num - 1]
        parts = list(para.sentences)
        parts.extend(_collect_table_texts(para.tables))

        def _collect_items(items: list[ItemContent]) -> None:
            for it in items:
                parts.extend(it.sentences)
                parts.extend(_collect_table_texts(it.tables))
                if it.subitems:
                    _collect_items(it.subitems)

        _collect_items(para.items)
        return "".join(parts)
    return ""


def _check_brackets(text: str) -> str | None:
    """Check balanced full-width parentheses (outside quotes) and Japanese quotation marks."""
    # 1. Check 「」 balance after normalizing yomikae double-open fragments
    normalized_quotes = _YOMIKAE_DOUBLE_QUOTE_RE.sub(r"「\1」とあるのは「\2」", text)
    q_depth = 0
    for ch in normalized_quotes:
        if ch == "「":
            q_depth += 1
        elif ch == "」":
            q_depth -= 1
            if q_depth < 0:
                return "「」 の閉じ括弧が過多"
    if q_depth != 0:
        return f"「」 の開閉が不一致（未閉じ {q_depth}）"

    # 2. Check （） balance outside quoted replacement literals (e.g. 「取締役（」 is valid)
    masked = mask_quoted_segments(normalized_quotes)
    p_depth = 0
    for ch in masked:
        if ch == "（":
            p_depth += 1
        elif ch == "）":
            p_depth -= 1
            if p_depth < 0:
                return "（） の閉じ括弧が過多"
    if p_depth != 0:
        return f"（） の開閉が不一致（未閉じ {p_depth}）"

    return None


def _check_numbering(parsed: ParsedLawData) -> list[IntegrityIssue]:
    """Check article, paragraph, and item numbering duplicates, ordering, and title consistency."""
    issues: list[IntegrityIssue] = []
    meta = parsed.metadata
    seen_art_nums: set[str] = set()
    prev_art_tuple: tuple[int, ...] | None = None

    for art in parsed.articles:
        if art.num and ":" not in art.num:
            if art.num in seen_art_nums:
                issues.append(
                    IntegrityIssue(
                        category="duplicate_number",
                        severity="error",
                        law_id=meta.law_id,
                        law_title=meta.title,
                        location=art.title or art.article_id,
                        message=f"条番号 Num='{art.num}' が重複しています。",
                        evidence=art.title,
                    )
                )
            seen_art_nums.add(art.num)

            curr_tuple = parse_num_tuple(art.num)
            if (
                prev_art_tuple is not None
                and curr_tuple is not None
                and curr_tuple <= prev_art_tuple
            ):
                issues.append(
                    IntegrityIssue(
                        category="numbering_order",
                        severity="warning",
                        law_id=meta.law_id,
                        law_title=meta.title,
                        location=art.title or art.article_id,
                        message=(
                            f"条番号の順序が前後しています（{prev_art_tuple} -> {curr_tuple}）。"
                        ),
                        evidence=art.num,
                    )
                )
            if curr_tuple is not None:
                prev_art_tuple = curr_tuple

            m_title = _ARTICLE_TITLE_RE.match(art.title.strip())
            if m_title:
                expected_num = normalize_num_parts(m_title.group(1), m_title.group(2))
                if expected_num != art.num:
                    issues.append(
                        IntegrityIssue(
                            category="num_title_mismatch",
                            severity="warning",
                            law_id=meta.law_id,
                            law_title=meta.title,
                            location=art.title or art.article_id,
                            message=(
                                f"Article@Num='{art.num}' と条見出し '{art.title}' が一致しません。"
                            ),
                            evidence=f"expected={expected_num}",
                        )
                    )

        for p_idx, para in enumerate(art.paragraphs, start=1):
            if para.xml_num and para.xml_num.isdigit() and int(para.xml_num) != p_idx:
                issues.append(
                    IntegrityIssue(
                        category="numbering_order",
                        severity="warning",
                        law_id=meta.law_id,
                        law_title=meta.title,
                        location=f"{art.title} 第{p_idx}項",
                        message=(
                            f"Paragraph@Num='{para.xml_num}' が出現順 ({p_idx}) と一致しません。"
                        ),
                        evidence=para.xml_num,
                    )
                )
            seen_items: set[str] = set()
            for item in para.items:
                if item.num and ":" not in item.num:
                    if item.num in seen_items:
                        issues.append(
                            IntegrityIssue(
                                category="duplicate_number",
                                severity="error",
                                law_id=meta.law_id,
                                law_title=meta.title,
                                location=f"{art.title} 第{p_idx}項",
                                message=f"号番号 Item@Num='{item.num}' が重複しています。",
                                evidence=item.title or item.num,
                            )
                        )
                    seen_items.add(item.num)

    return issues


def _check_text_syntax(
    parsed: ParsedLawData,
    corpus_index: LawCorpusIndex | None = None,
) -> list[IntegrityIssue]:
    """Check unbalanced brackets, duplicate punctuation, malformed refs, and obsolete titles."""
    issues: list[IntegrityIssue] = []
    meta = parsed.metadata

    def _inspect_unit(location: str, text: str) -> None:
        if not text:
            return
        bracket_err = _check_brackets(text)
        if bracket_err:
            issues.append(
                IntegrityIssue(
                    category="unbalanced_brackets",
                    severity="warning",
                    law_id=meta.law_id,
                    law_title=meta.title,
                    location=location,
                    message=bracket_err,
                    evidence=text[:120],
                )
            )
        masked = mask_quoted_segments(text)
        m_punct = _DUP_PUNCT_RE.search(masked)
        if m_punct:
            issues.append(
                IntegrityIssue(
                    category="duplicate_punctuation",
                    severity="warning",
                    law_id=meta.law_id,
                    law_title=meta.title,
                    location=location,
                    message=f"句読点の重複 '{m_punct.group(0)}' が検出されました。",
                    evidence=text[max(0, m_punct.start() - 10) : m_punct.end() + 10],
                )
            )
        m_mal = _MALFORMED_ART_RE.search(masked)
        if m_mal:
            issues.append(
                IntegrityIssue(
                    category="malformed_article_ref",
                    severity="error",
                    law_id=meta.law_id,
                    law_title=meta.title,
                    location=location,
                    message=f"条番号の表記誤り候補 '{m_mal.group(0)}' が検出されました。",
                    evidence=m_mal.group(0),
                )
            )
        old_title_re = corpus_index.old_title_regex() if corpus_index is not None else None
        if old_title_re is not None and corpus_index is not None:
            seen_old_titles: set[str] = set()
            for m in old_title_re.finditer(masked):
                old_title = m.group(0)
                if not old_title or old_title == meta.title or old_title in seen_old_titles:
                    continue
                if m.start() > 0:
                    prev_ch = masked[m.start() - 1]
                    if _OLD_TITLE_BOUNDARY_RE.match(prev_ch) and not masked[: m.start()].endswith(
                        _OLD_TITLE_VALID_PREFIX
                    ):
                        continue
                before = masked[: m.start()]
                if _HISTORICAL_PREFIX_RE.search(before):
                    continue
                seen_old_titles.add(old_title)
                summaries = corpus_index.by_old_title.get(old_title, [])
                current_titles = ", ".join(sorted({s.title for s in summaries if s.title}))
                issues.append(
                    IntegrityIssue(
                        category="obsolete_law_title",
                        severity="warning",
                        law_id=meta.law_id,
                        law_title=meta.title,
                        location=location,
                        message=(
                            f"旧法令名 '{old_title}' が引用されています"
                            f"（現行名: {current_titles}）。"
                        ),
                        evidence=old_title,
                    )
                )

    for art in parsed.articles:
        for p_idx, para in enumerate(art.paragraphs, start=1):
            p_loc = f"{art.title} 第{p_idx}項"
            _inspect_unit(p_loc, " ".join(para.sentences))

            def _walk_items(items: list[ItemContent], base_loc: str) -> None:
                for i_idx, item in enumerate(items, start=1):
                    i_loc = f"{base_loc} 第{item.num or i_idx}号"
                    _inspect_unit(i_loc, " ".join(item.sentences))
                    if item.subitems:
                        _walk_items(item.subitems, i_loc)

            _walk_items(para.items, p_loc)

    return issues


def check_law_integrity(
    parsed: ParsedLawData,
    corpus_index: LawCorpusIndex | None = None,
) -> list[IntegrityIssue]:
    """Run all deterministic integrity checks on a single ParsedLawData."""
    meta = parsed.metadata
    articles = parsed.articles
    art_by_num = {a.num: a for a in articles if a.num}

    # Ensure structured references and yomikae rules are populated
    build_reference_graph(
        articles,
        parsed.appendices,
        corpus_index=corpus_index,
        law_meta=meta,
    )
    extract_yomikae_rules(articles, law_meta=meta, corpus_index=corpus_index)

    issues: list[IntegrityIssue] = []

    # 1. Reference target existence & deleted article check
    for art in articles:
        loc = art.title or art.article_id
        for ref in art.structured_references:
            if ref.ref_kind == "table":
                continue
            if not ref.law_id:
                target_art = art_by_num.get(ref.article_num)
                if target_art is None:
                    issues.append(
                        IntegrityIssue(
                            category="missing_ref_target",
                            severity="error",
                            law_id=meta.law_id,
                            law_title=meta.title,
                            location=loc,
                            message=(
                                f"参照先条文 '{ref.raw_text}' (Num={ref.article_num}) "
                                "が存在しません。"
                            ),
                            evidence=ref.raw_text,
                        )
                    )
                    continue
                if target_art.is_deleted:
                    if ref.ref_kind != "range":
                        issues.append(
                            IntegrityIssue(
                                category="deleted_ref_target",
                                severity="warning",
                                law_id=meta.law_id,
                                law_title=meta.title,
                                location=loc,
                                message=f"削除済み条文 '{target_art.title}' を参照しています。",
                                evidence=ref.raw_text,
                            )
                        )
                    continue
                if ref.paragraph_num is not None and (
                    ref.paragraph_num < 1 or ref.paragraph_num > len(target_art.paragraphs)
                ):
                    issues.append(
                        IntegrityIssue(
                            category="missing_ref_target",
                            severity="error",
                            law_id=meta.law_id,
                            law_title=meta.title,
                            location=loc,
                            message=(
                                f"参照先 '{ref.raw_text}' の第{ref.paragraph_num}項が存在しません"
                                f"（総項数: {len(target_art.paragraphs)}）。"
                            ),
                            evidence=ref.raw_text,
                        )
                    )
            elif corpus_index is not None:
                target_law = corpus_index.resolve_by_id(ref.law_id)
                if target_law is None or not ref.article_num:
                    continue
                if ref.article_num not in target_law.article_ids:
                    issues.append(
                        IntegrityIssue(
                            category="missing_ref_target",
                            severity="error",
                            law_id=meta.law_id,
                            law_title=meta.title,
                            location=loc,
                            message=(
                                f"他法令 '{target_law.title}' の参照先 '{ref.raw_text}' "
                                f"(Num={ref.article_num}) が存在しません。"
                            ),
                            evidence=ref.raw_text,
                        )
                    )
                elif ref.article_num in target_law.deleted_articles:
                    issues.append(
                        IntegrityIssue(
                            category="deleted_ref_target",
                            severity="warning",
                            law_id=meta.law_id,
                            law_title=meta.title,
                            location=loc,
                            message=(
                                f"他法令 '{target_law.title}' の削除済み条文 "
                                f"'{ref.raw_text}' を参照しています。"
                            ),
                            evidence=ref.raw_text,
                        )
                    )
                elif ref.paragraph_num is not None:
                    p_cnt = target_law.paragraph_counts.get(ref.article_num, 0)
                    if ref.paragraph_num < 1 or ref.paragraph_num > p_cnt:
                        issues.append(
                            IntegrityIssue(
                                category="missing_ref_target",
                                severity="error",
                                law_id=meta.law_id,
                                law_title=meta.title,
                                location=loc,
                                message=(
                                    f"他法令 '{target_law.title}' の '{ref.raw_text}' "
                                    f"第{ref.paragraph_num}項が存在しません（総項数: {p_cnt}）。"
                                ),
                                evidence=ref.raw_text,
                            )
                        )

    # 2. Yomikae target text existence check (intra-law)
    for art in articles:
        loc = art.title or art.article_id
        for rule in art.yomikae_rules:
            if rule.target_law_id:
                continue
            target_art = art_by_num.get(rule.target_article_num)
            if target_art is None:
                continue
            target_text = _article_target_text(target_art, rule.target_paragraph)
            if target_text and rule.before_text not in target_text:
                p_lbl = f"第{rule.target_paragraph}項" if rule.target_paragraph else ""
                issues.append(
                    IntegrityIssue(
                        category="yomikae_target_mismatch",
                        severity="warning",
                        law_id=meta.law_id,
                        law_title=meta.title,
                        location=loc,
                        message=(
                            f"読替え対象字句「{rule.before_text}」が "
                            f"{target_art.title}{p_lbl} に見つかりません。"
                        ),
                        evidence=rule.before_text,
                    )
                )

    # 3. Numbering and text syntax checks
    issues.extend(_check_numbering(parsed))
    issues.extend(_check_text_syntax(parsed, corpus_index=corpus_index))

    return issues


def audit_xml_file(xml_path: str | Path) -> IntegrityReport:
    """Run integrity audit on a single e-Gov XML file."""
    path = Path(xml_path)
    xml_content = path.read_text(encoding="utf-8")
    parsed = parse_law_xml(xml_content, law_id=path.stem)
    issues = check_law_integrity(parsed)
    return IntegrityReport(
        laws_checked=1,
        articles_checked=len(parsed.articles),
        issues=issues,
    )


_AUDIT_ZIP_PATH: str = ""
_AUDIT_CORPUS_INDEX: LawCorpusIndex | None = None
_AUDIT_CSV_MAP: dict[str, dict[str, Any]] = {}
_AUDIT_WORKER_ZF: zipfile.ZipFile | None = None


def _audit_get_zf() -> zipfile.ZipFile:
    global _AUDIT_WORKER_ZF
    if _AUDIT_WORKER_ZF is None:
        _AUDIT_WORKER_ZF = zipfile.ZipFile(_AUDIT_ZIP_PATH, "r")
    return _AUDIT_WORKER_ZF


def _audit_pass1_worker(task: tuple[str, str]) -> LawSummary:
    name, law_id = task
    zf = _audit_get_zf()
    xml_content = zf.read(name).decode("utf-8", errors="replace")
    extra_meta = _AUDIT_CSV_MAP.get(law_id, {})
    is_unexec = (
        bool(extra_meta["is_unexecuted"]) if extra_meta.get("is_unexecuted") is not None else None
    )
    return parse_law_summary_from_xml(
        xml_content,
        law_id=law_id,
        old_title=str(extra_meta.get("old_title", "")),
        is_unexecuted=is_unexec,
    )


def _audit_pass2_worker(task: tuple[str, str]) -> tuple[int, list[IntegrityIssue]]:
    name, law_id = task
    zf = _audit_get_zf()
    xml_content = zf.read(name).decode("utf-8", errors="replace")
    parsed = parse_law_xml(xml_content, law_id=law_id)
    extra_meta = _AUDIT_CSV_MAP.get(law_id, {})
    if extra_meta.get("is_unexecuted") is not None:
        parsed.metadata.is_unexecuted = bool(extra_meta["is_unexecuted"])
    issues = check_law_integrity(parsed, corpus_index=_AUDIT_CORPUS_INDEX)
    return len(parsed.articles), issues


def audit_zip_file(zip_path: str | Path) -> IntegrityReport:
    """Run 2-pass cross-law integrity audit on an e-Gov ZIP archive."""
    global _AUDIT_ZIP_PATH, _AUDIT_CORPUS_INDEX, _AUDIT_CSV_MAP, _AUDIT_WORKER_ZF

    zpath = Path(zip_path)
    csv_map: dict[str, dict[str, Any]] = {}
    corpus_index = LawCorpusIndex()
    xml_entries: list[tuple[str, str]] = []

    with zipfile.ZipFile(zpath, "r") as zf:
        for name in zf.namelist():
            if name.endswith(".csv"):
                try:
                    csv_text = zf.read(name).decode("utf-8-sig", errors="replace")
                    csv_map.update(parse_law_csv_content(csv_text))
                except Exception:
                    pass
            elif name.endswith(".xml"):
                path_obj = Path(name)
                law_id = path_obj.parent.name or path_obj.stem
                xml_entries.append((name, law_id))

        cpu_count = os.cpu_count() or 1
        use_parallel = len(xml_entries) >= 100 and os.name == "posix" and cpu_count > 1

        if not use_parallel:
            for name, law_id in xml_entries:
                xml_content = zf.read(name).decode("utf-8", errors="replace")
                extra_meta = csv_map.get(law_id, {})
                is_unexec = (
                    bool(extra_meta["is_unexecuted"])
                    if extra_meta.get("is_unexecuted") is not None
                    else None
                )
                summary = parse_law_summary_from_xml(
                    xml_content,
                    law_id=law_id,
                    old_title=str(extra_meta.get("old_title", "")),
                    is_unexecuted=is_unexec,
                )
                corpus_index.register(summary)

            report = IntegrityReport()
            for name, law_id in xml_entries:
                xml_content = zf.read(name).decode("utf-8", errors="replace")
                parsed = parse_law_xml(xml_content, law_id=law_id)
                extra_meta = csv_map.get(law_id, {})
                if extra_meta.get("is_unexecuted") is not None:
                    parsed.metadata.is_unexecuted = bool(extra_meta["is_unexecuted"])
                report.laws_checked += 1
                report.articles_checked += len(parsed.articles)
                report.issues.extend(check_law_integrity(parsed, corpus_index=corpus_index))
            return report

    # Main ZipFile is closed before forking worker processes.
    max_workers = min(cpu_count, 4)
    mp_ctx = multiprocessing.get_context("fork")
    report = IntegrityReport()
    _AUDIT_ZIP_PATH = str(zpath)
    _AUDIT_CSV_MAP = csv_map
    _AUDIT_CORPUS_INDEX = None
    _AUDIT_WORKER_ZF = None
    try:
        with ProcessPoolExecutor(max_workers=max_workers, mp_context=mp_ctx) as executor:
            for summary in executor.map(_audit_pass1_worker, xml_entries, chunksize=50):
                corpus_index.register(summary)

        # Warm cached obsolete-title regex and suffix tuples in parent before fork.
        corpus_index.warm_caches()
        _AUDIT_CORPUS_INDEX = corpus_index

        with ProcessPoolExecutor(max_workers=max_workers, mp_context=mp_ctx) as executor:
            for art_count, issues in executor.map(_audit_pass2_worker, xml_entries, chunksize=25):
                report.laws_checked += 1
                report.articles_checked += art_count
                report.issues.extend(issues)
    finally:
        _AUDIT_ZIP_PATH = ""
        _AUDIT_CSV_MAP = {}
        _AUDIT_CORPUS_INDEX = None
        _AUDIT_WORKER_ZF = None

    return report
