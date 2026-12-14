"""Main converter orchestrator for law2markdown."""

import datetime
import multiprocessing
import os
import re
import zipfile
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path
from typing import Any

from law2markdown.analyzer.definition import build_definition_registry
from law2markdown.analyzer.reference import build_reference_graph
from law2markdown.models import AppdxContent, LawMetadata
from law2markdown.parser.csv_parser import parse_law_csv_content
from law2markdown.parser.xml_parser import parse_law_xml
from law2markdown.renderer.frontmatter import (
    render_appdx_frontmatter,
    render_article_frontmatter,
    render_definitions_frontmatter,
    render_index_frontmatter,
    render_root_index_frontmatter,
    render_sub_index_frontmatter,
    render_suppl_frontmatter,
)
from law2markdown.renderer.markdown import (
    render_appdx_styles_markdown,
    render_appendix_index_markdown,
    render_article_markdown,
    render_articles_index_markdown,
    render_definitions_markdown,
    render_index_markdown,
    render_root_index_markdown,
    render_suppl_amendments_markdown,
    render_suppl_index_markdown,
    render_suppl_markdown,
)

_CONV_ZIP_PATH: str = ""
_CONV_OUTPUT_DIR: str = ""
_CONV_CORPUS_INDEX: Any | None = None
_CONV_CSV_MAP: dict[str, dict[str, Any]] = {}
_CONV_WORKER_ZF: zipfile.ZipFile | None = None


def _conv_get_zf() -> zipfile.ZipFile:
    global _CONV_WORKER_ZF
    if _CONV_WORKER_ZF is None:
        _CONV_WORKER_ZF = zipfile.ZipFile(_CONV_ZIP_PATH, "r")
    return _CONV_WORKER_ZF


def _conv_pass1_worker(task: tuple[str, str]) -> Any:
    from law2markdown.analyzer.corpus_index import parse_law_summary_from_xml

    name, law_id = task
    zf = _conv_get_zf()
    xml_content = zf.read(name).decode("utf-8", errors="replace")
    extra_meta = _CONV_CSV_MAP.get(law_id, {})
    is_unexec = (
        bool(extra_meta["is_unexecuted"]) if extra_meta.get("is_unexecuted") is not None else None
    )
    return parse_law_summary_from_xml(
        xml_content,
        law_id=law_id,
        old_title=str(extra_meta.get("old_title", "")),
        is_unexecuted=is_unexec,
    )


def _conv_pass2_worker(
    task: tuple[str, str, str],
) -> tuple[Path, str, str, str, bool, Any]:
    name, law_id, target_dir_name = task
    zf = _conv_get_zf()
    xml_content = zf.read(name).decode("utf-8", errors="replace")
    extra_meta = _CONV_CSV_MAP.get(law_id, {})
    out_path, parsed_meta = convert_law_xml_content_with_meta(
        xml_content,
        _CONV_OUTPUT_DIR,
        law_id=law_id,
        target_dir_name=target_dir_name,
        extra_metadata=extra_meta,
        corpus_index=_CONV_CORPUS_INDEX,
    )
    return (
        out_path,
        parsed_meta.law_type,
        parsed_meta.title,
        parsed_meta.law_num_text,
        parsed_meta.is_unexecuted,
        extra_meta.get("law_type"),
    )


def convert_law_xml_content_with_meta(
    xml_content: str,
    output_dir: str,
    law_id: str = "",
    target_dir_name: str = "",
    extra_metadata: dict[str, Any] | None = None,
    corpus_index: Any | None = None,
) -> tuple[Path, LawMetadata]:
    """Convert XML content and return Path and LawMetadata."""
    parsed = parse_law_xml(xml_content, law_id=law_id)
    meta = parsed.metadata

    if extra_metadata:
        if not meta.title_kana and extra_metadata.get("title_kana"):
            meta.title_kana = extra_metadata["title_kana"]
        if extra_metadata.get("promulgate_date"):
            meta.promulgate_date = extra_metadata["promulgate_date"]
        if extra_metadata.get("enforce_date"):
            meta.enforce_date = extra_metadata["enforce_date"]
        if extra_metadata.get("amend_law_title"):
            meta.amend_law_title = extra_metadata["amend_law_title"]
        if extra_metadata.get("amend_law_num"):
            meta.amend_law_num = extra_metadata["amend_law_num"]
        if extra_metadata.get("is_unexecuted") is not None:
            meta.is_unexecuted = extra_metadata["is_unexecuted"]

    target_law_id = law_id or meta.law_id or "unknown_law"
    meta.law_id = target_law_id

    # Determine directory name
    if target_dir_name:
        dir_name = target_dir_name
    else:
        # Human readable dir name: Clean law title (Plan B)
        clean_law_title = re.sub(r"[^\w]", "", meta.title)
        if len(clean_law_title) > 20:
            clean_law_title = clean_law_title[:20] + "…"
        dir_name = clean_law_title or target_law_id

    # Defensive guard: ensure dir_name does not exceed 200 bytes
    dir_name_bytes = dir_name.encode("utf-8")
    if len(dir_name_bytes) > 200:
        dir_name = dir_name_bytes[:190].decode("utf-8", errors="ignore") + "…"

    base_path = Path(output_dir) / dir_name
    articles_path = base_path / "articles"
    suppl_path = base_path / "suppl"
    appendix_path = base_path / "appendix"

    articles_path.mkdir(parents=True, exist_ok=True)

    iso_timestamp = datetime.datetime.now(datetime.UTC).isoformat()

    # Build reference graph and definition registry
    build_reference_graph(
        parsed.articles,
        parsed.appendices,
        corpus_index=corpus_index,
        law_meta=meta,
    )
    definitions = build_definition_registry(parsed.articles)
    articles_map = {a.article_id: a for a in parsed.articles}
    appendices_map = {app.appdx_id: app for app in parsed.appendices}

    # 1. Export Articles
    for art in parsed.articles:
        art_file = articles_path / f"{art.article_id}.md"
        body = render_article_markdown(
            meta,
            art,
            articles_map=articles_map,
            appendices_map=appendices_map,
            definitions=definitions,
            corpus_index=corpus_index,
        )
        fm = render_article_frontmatter(meta, art, timestamp=iso_timestamp)
        art_file.write_text(f"{fm}\n\n{body}\n", encoding="utf-8")

    # Export articles/index.md
    if parsed.articles:
        art_index_file = articles_path / "index.md"
        art_index_fm = render_sub_index_frontmatter(meta, "articles", timestamp=iso_timestamp)
        art_index_body = render_articles_index_markdown(meta, parsed.articles)
        art_index_file.write_text(f"{art_index_fm}\n\n{art_index_body}\n", encoding="utf-8")

    # 2. Export SupplProvisions (Aggregated into max 2 files: main & amendments)
    has_suppl_main = False
    has_suppl_amendments = False

    if parsed.suppl_provisions:
        suppl_path.mkdir(parents=True, exist_ok=True)
        main_suppl = None
        amendment_suppls = []

        for suppl in parsed.suppl_provisions:
            if not suppl.amend_law_num and main_suppl is None:
                main_suppl = suppl
            else:
                amendment_suppls.append(suppl)

        if main_suppl is not None:
            has_suppl_main = True
            s_file = suppl_path / "suppl_main.md"
            fm = render_suppl_frontmatter(meta, "main", timestamp=iso_timestamp)
            body = render_suppl_markdown(meta, main_suppl)
            s_file.write_text(f"{fm}\n\n{body}\n", encoding="utf-8")

        if amendment_suppls:
            has_suppl_amendments = True
            s_file = suppl_path / "suppl_amendments.md"
            fm = render_suppl_frontmatter(meta, "amendments", timestamp=iso_timestamp)
            body = render_suppl_amendments_markdown(meta, amendment_suppls)
            s_file.write_text(f"{fm}\n\n{body}\n", encoding="utf-8")

        # Export suppl/index.md
        s_index_file = suppl_path / "index.md"
        s_index_fm = render_sub_index_frontmatter(meta, "suppl", timestamp=iso_timestamp)
        s_index_body = render_suppl_index_markdown(
            meta, has_main=has_suppl_main, has_amendments=has_suppl_amendments
        )
        s_index_file.write_text(f"{s_index_fm}\n\n{s_index_body}\n", encoding="utf-8")

    # 3. Export Appendices
    # Tables remain independent 1-file, Styles/Figs/etc. are aggregated into appdx_styles.md
    table_appendices: list[AppdxContent] = []
    style_appendices: list[AppdxContent] = []

    for app in parsed.appendices:
        if app.appdx_type == "table":
            table_appendices.append(app)
        else:
            style_appendices.append(app)

    if table_appendices:
        appendix_path.mkdir(parents=True, exist_ok=True)
        for app in table_appendices:
            app_file = appendix_path / f"{app.appdx_id}.md"
            fm = render_appdx_frontmatter(meta, app.title, app.appdx_type, timestamp=iso_timestamp)
            app_file.write_text(f"{fm}\n\n# {app.title}\n\n{app.body}\n", encoding="utf-8")

    has_style_appendices = False
    if style_appendices:
        appendix_path.mkdir(parents=True, exist_ok=True)
        has_style_appendices = True
        app_file = appendix_path / "appdx_styles.md"
        fm = render_appdx_frontmatter(
            meta, "様式・その他付録一覧", "style", timestamp=iso_timestamp
        )
        body = render_appdx_styles_markdown(meta, style_appendices)
        app_file.write_text(f"{fm}\n\n{body}\n", encoding="utf-8")

    # Export appendix/index.md
    if table_appendices or has_style_appendices:
        app_index_file = appendix_path / "index.md"
        app_index_fm = render_sub_index_frontmatter(meta, "appendix", timestamp=iso_timestamp)
        app_index_body = render_appendix_index_markdown(
            meta,
            table_appendices=table_appendices,
            has_style_appendices=has_style_appendices,
        )
        app_index_file.write_text(f"{app_index_fm}\n\n{app_index_body}\n", encoding="utf-8")

    # 4. Export definitions.md (if any defined terms found)
    has_definitions = bool(definitions)
    if has_definitions:
        def_file = base_path / "definitions.md"
        def_fm = render_definitions_frontmatter(meta, timestamp=iso_timestamp)
        def_body = render_definitions_markdown(meta, definitions)
        def_file.write_text(f"{def_fm}\n\n{def_body}\n", encoding="utf-8")

    # 4b. Export yomikae.json (if any yomikae rules found)
    import json
    from dataclasses import asdict

    from law2markdown.analyzer.yomikae import extract_yomikae_rules

    yomikae_rules = extract_yomikae_rules(
        parsed.articles,
        law_meta=meta,
        corpus_index=corpus_index,
    )
    if yomikae_rules:
        yomikae_file = base_path / "yomikae.json"
        yomikae_payload = {
            "law_id": meta.law_id,
            "law_title": meta.title,
            "rules": [asdict(r) for r in yomikae_rules],
        }
        yomikae_file.write_text(
            json.dumps(yomikae_payload, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )

    # 5. Export index.md
    index_file = base_path / "index.md"
    index_fm = render_index_frontmatter(meta, timestamp=iso_timestamp)
    index_body = render_index_markdown(
        meta=meta,
        articles=parsed.articles,
        has_suppl_main=has_suppl_main,
        has_suppl_amendments=has_suppl_amendments,
        table_appendices=table_appendices,
        has_style_appendices=has_style_appendices,
        has_definitions=has_definitions,
    )
    index_file.write_text(f"{index_fm}\n\n{index_body}\n", encoding="utf-8")

    return base_path, meta


def convert_law_xml_content(
    xml_content: str,
    output_dir: str,
    law_id: str = "",
    target_dir_name: str = "",
    extra_metadata: dict[str, Any] | None = None,
) -> Path:
    """Convert XML string content to human-readable Markdown bundle."""
    path, _ = convert_law_xml_content_with_meta(
        xml_content,
        output_dir,
        law_id=law_id,
        target_dir_name=target_dir_name,
        extra_metadata=extra_metadata,
    )
    return path


def convert_law_xml_file(
    xml_path: str,
    output_dir: str,
    law_id: str = "",
    integrity_report_path: str | Path | None = None,
) -> Path:
    """Convert a single XML file."""
    path = Path(xml_path)
    content = path.read_text(encoding="utf-8")

    target_law_id = law_id
    if not target_law_id:
        target_law_id = path.stem

    out_path = convert_law_xml_content(content, output_dir, law_id=target_law_id)
    if integrity_report_path is not None:
        from law2markdown.analyzer.integrity import audit_xml_file

        audit_xml_file(path).write_json(integrity_report_path)
    return out_path


def convert_law_zip_file(
    zip_path: str,
    output_dir: str,
    integrity_report_path: str | Path | None = None,
) -> list[Path]:
    """Convert all XML files inside a ZIP archive with CSV metadata enrichment."""
    zpath = Path(zip_path)
    output_paths: list[Path] = []
    csv_map: dict[str, dict[str, Any]] = {}
    processed_laws: list[dict[str, Any]] = []

    with zipfile.ZipFile(zpath, "r") as zf:
        # 1. First pass: read CSV metadata if available
        for name in zf.namelist():
            if name.endswith(".csv"):
                try:
                    csv_bytes = zf.read(name)
                    csv_text = csv_bytes.decode("utf-8-sig", errors="replace")
                    csv_map.update(parse_law_csv_content(csv_text))
                except Exception:
                    pass

        # 2. Second pass: discover XML entries and build lightweight LawSummary
        from law2markdown.analyzer.corpus_index import (
            LawCorpusIndex,
            LawSummary,
            parse_law_summary_from_xml,
        )

        raw_xml_entries: list[tuple[str, str]] = []
        for name in zf.namelist():
            if name.endswith(".xml"):
                path_obj = Path(name)
                law_id = path_obj.parent.name or path_obj.stem
                raw_xml_entries.append((name, law_id))

        cpu_count = os.cpu_count() or 1
        use_parallel = len(raw_xml_entries) >= 100 and os.name == "posix" and cpu_count > 1

        summaries: list[LawSummary] = []
        if use_parallel:
            # Close parent ZipFile before fork so workers open independent FDs cleanly.
            zf.close()
            max_workers = min(cpu_count, 4)
            mp_ctx = multiprocessing.get_context("fork")
            global _CONV_ZIP_PATH, _CONV_OUTPUT_DIR, _CONV_CORPUS_INDEX
            global _CONV_CSV_MAP, _CONV_WORKER_ZF
            _CONV_ZIP_PATH = str(zip_path)
            _CONV_OUTPUT_DIR = output_dir
            _CONV_CORPUS_INDEX = None
            _CONV_CSV_MAP = csv_map
            _CONV_WORKER_ZF = None
            try:
                with ProcessPoolExecutor(max_workers=max_workers, mp_context=mp_ctx) as executor:
                    summaries = list(
                        executor.map(_conv_pass1_worker, raw_xml_entries, chunksize=50)
                    )
            except Exception:
                _CONV_ZIP_PATH = ""
                _CONV_OUTPUT_DIR = ""
                _CONV_CORPUS_INDEX = None
                _CONV_CSV_MAP = {}
                _CONV_WORKER_ZF = None
                raise
        else:
            for name, law_id in raw_xml_entries:
                xml_bytes = zf.read(name)
                xml_content = xml_bytes.decode("utf-8", errors="replace")
                extra_meta = csv_map.get(law_id, {})
                is_unexec = (
                    bool(extra_meta["is_unexecuted"])
                    if extra_meta.get("is_unexecuted") is not None
                    else None
                )
                summaries.append(
                    parse_law_summary_from_xml(
                        xml_content,
                        law_id=law_id,
                        old_title=str(extra_meta.get("old_title", "")),
                        is_unexecuted=is_unexec,
                    )
                )

        xml_entries: list[dict[str, Any]] = []
        for (name, law_id), summary in zip(raw_xml_entries, summaries, strict=True):
            extra_meta = csv_map.get(law_id, {})
            clean_title = re.sub(r"[^\w]", "", summary.title)
            if len(clean_title) > 20:
                clean_title = clean_title[:20] + "…"
            base_dir_name = clean_title or law_id or "unknown_law"

            enforce_date = str(extra_meta.get("enforce_date") or "")
            promulgate_date = str(extra_meta.get("promulgate_date") or "")

            xml_entries.append(
                {
                    "name": name,
                    "law_id": law_id,
                    "summary": summary,
                    "extra_meta": extra_meta,
                    "base_dir_name": base_dir_name,
                    "enforce_date": enforce_date,
                    "promulgate_date": promulgate_date,
                    "is_unexecuted": bool(extra_meta.get("is_unexecuted", False)),
                }
            )

        # 3. Deterministic sorting & LawCorpusIndex population
        grouped_by_dir: dict[str, list[dict[str, Any]]] = {}
        for entry in xml_entries:
            grouped_by_dir.setdefault(entry["base_dir_name"], []).append(entry)

        corpus_index = LawCorpusIndex()
        for base_name, entries in grouped_by_dir.items():
            # Sort entries deterministically: executed before unexecuted,
            # older enforce_date first, then law_id
            entries.sort(
                key=lambda e: (
                    e["is_unexecuted"],
                    e["enforce_date"],
                    e["promulgate_date"],
                    e["law_id"],
                )
            )
            for idx, entry in enumerate(entries):
                if idx == 0:
                    entry["target_dir_name"] = base_name
                else:
                    entry["target_dir_name"] = f"{base_name}_{idx + 1}"
                entry["summary"].dir_name = entry["target_dir_name"]
                corpus_index.register(entry["summary"])

        # 4. Third pass: stream XML again and perform conversion with corpus_index
        law_type_map = {
            "Act": "法律",
            "CabinetOrder": "政令",
            "ImperialOrder": "勅令",
            "MinisterialOrdinance": "府省令",
            "Rule": "規則",
            "Constitution": "憲法",
        }

        if use_parallel:
            corpus_index.warm_caches()
            tasks = [
                (entry["name"], entry["law_id"], entry["target_dir_name"]) for entry in xml_entries
            ]
            _CONV_CORPUS_INDEX = corpus_index
            try:
                with ProcessPoolExecutor(
                    max_workers=min(cpu_count, 4), mp_context=mp_ctx
                ) as executor:
                    for (
                        out_path,
                        law_type,
                        title,
                        law_num_text,
                        is_unexec_res,
                        extra_law_type,
                    ) in executor.map(_conv_pass2_worker, tasks, chunksize=25):
                        output_paths.append(out_path)
                        law_type_name = extra_law_type or law_type_map.get(law_type, "その他")
                        processed_laws.append(
                            {
                                "dir_name": out_path.name,
                                "title": title,
                                "law_num": law_num_text,
                                "law_type_name": law_type_name,
                                "is_unexecuted": is_unexec_res,
                            }
                        )
            finally:
                _CONV_ZIP_PATH = ""
                _CONV_OUTPUT_DIR = ""
                _CONV_CORPUS_INDEX = None
                _CONV_CSV_MAP = {}
                _CONV_WORKER_ZF = None
        else:
            for entry in xml_entries:
                xml_content = zf.read(entry["name"]).decode("utf-8", errors="replace")
                out_path, parsed_meta = convert_law_xml_content_with_meta(
                    xml_content,
                    output_dir,
                    law_id=entry["law_id"],
                    target_dir_name=entry["target_dir_name"],
                    extra_metadata=entry["extra_meta"],
                    corpus_index=corpus_index,
                )
                output_paths.append(out_path)

                law_type_name = entry["extra_meta"].get("law_type") or law_type_map.get(
                    parsed_meta.law_type, "その他"
                )
                processed_laws.append(
                    {
                        "dir_name": out_path.name,
                        "title": parsed_meta.title,
                        "law_num": parsed_meta.law_num_text,
                        "law_type_name": law_type_name,
                        "is_unexecuted": parsed_meta.is_unexecuted,
                    }
                )

    # 5. Export Root index.md
    if processed_laws:
        root_index_path = Path(output_dir) / "index.md"
        iso_timestamp = datetime.datetime.now(datetime.UTC).isoformat()
        r_fm = render_root_index_frontmatter(timestamp=iso_timestamp)
        r_body = render_root_index_markdown(processed_laws)
        root_index_path.write_text(f"{r_fm}\n\n{r_body}\n", encoding="utf-8")

    if integrity_report_path is not None:
        from law2markdown.analyzer.integrity import audit_zip_file

        audit_zip_file(zpath).write_json(integrity_report_path)

    return output_paths
