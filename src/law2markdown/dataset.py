"""Hugging Face Datasets および GitHub Releases 向け法令データセット生成・配信モジュール."""

from __future__ import annotations

import io
import json
import logging
import os
import re
import tarfile
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

from law2markdown.analyzer.reference import kanji_to_int, normalize_num_parts

try:
    import yaml
except ImportError:  # pragma: no cover
    yaml = None  # type: ignore[assignment]

_YAML_LOADER = getattr(yaml, "CSafeLoader", yaml.SafeLoader) if yaml is not None else None
_UNPARSED = object()
_YAML_RESERVED_LITERALS = frozenset({"null", "~", "true", "false", "yes", "no", "on", "off"})
_YAML_FORBIDDEN_INLINE_CHARS = frozenset("\"'{}[]#:")
_LAW_TYPE_ORDER = ("憲法", "法律", "政令", "勅令", "府省令", "規則", "その他")
_LOC_ARTICLE_RE = re.compile(
    r"第([〇零一二三四五六七八九十百千万\d]+)条((?:の[〇零一二三四五六七八九十百千万\d]+)*)"
)
_ANCHOR_TAG_RE = re.compile(r'<a\s+id="[^"]*"></a>')
_PAREN_RE = re.compile(r"[（）]")
_ERA_YEAR_RE = re.compile(r"^(明治|大正|昭和|平成|令和)(元|[〇零一二三四五六七八九十百\d]+)年")
_ERA_OFFSETS: dict[str, int] = {
    "明治": 1867,
    "大正": 1911,
    "昭和": 1925,
    "平成": 1988,
    "令和": 2018,
}

logger = logging.getLogger(__name__)

# 日本の主要基本法令（Core Laws）の法令IDおよび通称一覧
CORE_LAWS: dict[str, str] = {
    "321CONSTITUTION": "日本国憲法",
    "129AC0000000089": "民法",
    "140AC0000000045": "刑法",
    "132AC0000000048": "商法",
    "417AC0000000086": "会社法",
    "323AC0000000131": "刑事訴訟法",
    "408AC0000000109": "民事訴訟法",
    "322AC0000000049": "労働基準法",
    "405AC0000000088": "行政手続法",
    "415AC0000000057": "個人情報の保護に関する法律",
    "503AC0000000035": "デジタル社会形成基本法",
    "345AC0000000048": "著作権法",
    "334AC0000000121": "特許法",
    "322AC0000000054": "私的独占の禁止及び公正取引の確保に関する件",
}


@dataclass
class LawArticleRecord:
    """Parquet出力用の1条文レコード."""

    law_id: str
    law_num: str
    law_title: str
    article_num: str
    hierarchy_path: str
    title: str
    content: str
    outbound_references: list[str]
    inbound_references: list[str]
    defined_terms: list[str]
    child_anchors_json: str
    external_references: list[str] = None  # type: ignore[assignment]
    yomikae_rules_json: str = "[]"

    def __post_init__(self) -> None:
        if self.external_references is None:
            self.external_references = []


EGOV_BULK_ALL_XML_URL = "https://laws.e-gov.go.jp/bulkdownload?file_section=1&only_xml_flag=true"


def download_all_laws_bulk_zip(output_zip_path: Path) -> Path:
    """e-Gov から全法令の XML 一括 ZIP (all_xml.zip) をダウンロードする."""
    req = urllib.request.Request(
        EGOV_BULK_ALL_XML_URL,
        headers={"User-Agent": "law2markdown-bulk-downloader/0.1.0"},
    )
    logger.info("Downloading all laws bulk zip from e-Gov...")
    output_zip_path.parent.mkdir(parents=True, exist_ok=True)
    with urllib.request.urlopen(req, timeout=300) as res:
        if res.status != 200:
            raise RuntimeError(f"Failed to download bulk zip: HTTP {res.status}")
        with open(output_zip_path, "wb") as f:
            while chunk := res.read(1024 * 1024):
                f.write(chunk)
    return output_zip_path


def download_law_xml(law_id: str, output_path: Path) -> Path:
    """e-Gov 法令APIから法令XMLを取得して保存する."""
    url = f"https://elaws.e-gov.go.jp/api/1/lawdata/{law_id}"
    req = urllib.request.Request(
        url,
        headers={"User-Agent": "law2markdown-dataset-builder/0.1.0"},
    )
    with urllib.request.urlopen(req, timeout=30) as res:
        if res.status != 200:
            raise RuntimeError(f"Failed to download law {law_id}: HTTP {res.status}")
        data = res.read()
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_bytes(data)
    return output_path


def _parse_fm_scalar(v: str) -> Any:
    if v == "[]":
        return []
    if len(v) >= 2 and v[0] == '"' and v[-1] == '"':
        if "\\" not in v and '"' not in v[1:-1]:
            return v[1:-1]
        try:
            return json.loads(v)
        except ValueError:
            return _UNPARSED
    if v == "true":
        return True
    if v == "false":
        return False
    if v.isascii() and v.isdigit():
        return int(v)
    if (
        not v
        or v.lower() in _YAML_RESERVED_LITERALS
        or v[0] in "-?!&*@`|>+."
        or v[0].isdigit()
        or any(c in _YAML_FORBIDDEN_INLINE_CHARS for c in v)
    ):
        return _UNPARSED
    return v


def _fast_parse_frontmatter_yaml(fm_raw: str) -> dict[str, Any] | None:
    """Parse common OKF article frontmatter patterns without invoking full YAML lexer."""
    meta: dict[str, Any] = {}
    lines = fm_raw.splitlines()
    i = 0
    n = len(lines)

    while i < n:
        line = lines[i]
        if not line or line.startswith("#"):
            i += 1
            continue
        if line[0] == " " or ":" not in line:
            return None
        k, rest = line.split(":", 1)
        k = k.strip()
        if not k or k == "---" or k[0] in "\"'-":
            return None
        v = rest.strip()

        if v == "":
            i += 1
            if i < n and lines[i].startswith("  - "):
                items: list[Any] = []
                while i < n and lines[i].startswith("  - "):
                    item_val = lines[i][4:].strip()
                    if len(item_val) >= 2 and item_val[0] == '"' and item_val[-1] == '"':
                        val = _parse_fm_scalar(item_val)
                        if val is _UNPARSED:
                            return None
                        items.append(val)
                        i += 1
                    elif ":" in item_val and not item_val.startswith("'"):
                        sk, sv = item_val.split(":", 1)
                        val = _parse_fm_scalar(sv.strip())
                        if val is _UNPARSED:
                            return None
                        obj: dict[str, Any] = {sk.strip(): val}
                        i += 1
                        while i < n and lines[i].startswith("    "):
                            if lines[i].startswith("      ") or ":" not in lines[i]:
                                return None
                            sk2, sv2 = lines[i].strip().split(":", 1)
                            val2 = _parse_fm_scalar(sv2.strip())
                            if val2 is _UNPARSED:
                                return None
                            obj[sk2.strip()] = val2
                            i += 1
                        items.append(obj)
                    else:
                        val = _parse_fm_scalar(item_val)
                        if val is _UNPARSED:
                            return None
                        items.append(val)
                        i += 1
                if i < n and lines[i].startswith("  "):
                    return None
                meta[k] = items
            elif i < n and lines[i].startswith("  "):
                submap: dict[str, Any] = {}
                while i < n and lines[i].startswith("  ") and not lines[i].startswith("  - "):
                    if lines[i].startswith("   ") or ":" not in lines[i]:
                        return None
                    sk, sv = lines[i].strip().split(":", 1)
                    val = _parse_fm_scalar(sv.strip())
                    if val is _UNPARSED:
                        return None
                    submap[sk.strip()] = val
                    i += 1
                if i < n and lines[i].startswith("  "):
                    return None
                meta[k] = submap
            else:
                meta[k] = None
            continue

        val = _parse_fm_scalar(v)
        if val is _UNPARSED:
            return None
        meta[k] = val
        i += 1

    return meta


def parse_frontmatter(content: str) -> tuple[dict[str, Any], str]:
    """MarkdownからYAML Frontmatterと本文を分離する."""
    fm_raw: str | None = None
    body = content
    if content.startswith("---\n"):
        end_idx = content.find("\n---", 4)
        if end_idx >= 0:
            after_fence = end_idx + 4
            if after_fence == len(content) or content[after_fence] == "\n":
                fm_raw = content[4:end_idx]
                body = content[after_fence:].lstrip("\n")

    if fm_raw is None:
        match = re.match(r"^---\n(.*?)\n---\n*(.*)$", content, re.DOTALL)
        if not match:
            return {}, content
        fm_raw = match.group(1)
        body = match.group(2)

    try:
        meta = _fast_parse_frontmatter_yaml(fm_raw)
        if meta is None:
            if yaml is None or _YAML_LOADER is None:
                raise RuntimeError("PyYAML is not available")
            loaded = yaml.load(fm_raw, Loader=_YAML_LOADER)
            meta = loaded if isinstance(loaded, dict) else {}
        return meta, body
    except Exception:
        # Fallback naive parser
        meta = {}
        for line in fm_raw.splitlines():
            if ":" in line and not line.startswith(" "):
                k, v = line.split(":", 1)
                meta[k.strip()] = v.strip().strip("\"'")
        return meta, body


def collect_article_records(kb_dir: Path) -> list[LawArticleRecord]:
    """生成済ナレッジベースから条文データを収集する."""
    records: list[LawArticleRecord] = []
    yomikae_by_law: dict[Path, dict[str, list[dict[str, Any]]]] = {}

    for dirpath, dirnames, filenames in os.walk(kb_dir):
        dirnames.sort()
        if os.path.basename(dirpath) != "articles":
            continue
        dirnames.clear()
        art_dir = Path(dirpath)
        law_dir = art_dir.parent

        yomikae_map = yomikae_by_law.get(law_dir)
        if yomikae_map is None:
            yomikae_map = {}
            yomikae_file = law_dir / "yomikae.json"
            if yomikae_file.exists():
                try:
                    raw_yom = json.loads(yomikae_file.read_text(encoding="utf-8"))
                    rules_list = (
                        raw_yom.get("rules", [])
                        if isinstance(raw_yom, dict)
                        else (raw_yom if isinstance(raw_yom, list) else [])
                    )
                    for rule in rules_list:
                        if isinstance(rule, dict):
                            src_id = str(rule.get("source_article_id", ""))
                            if src_id:
                                yomikae_map.setdefault(src_id, []).append(rule)
                except Exception:
                    yomikae_map = {}
            yomikae_by_law[law_dir] = yomikae_map

        for fname in sorted(filenames):
            if not fname.endswith(".md") or fname == "index.md":
                continue
            article_file = art_dir / fname
            text = article_file.read_text(encoding="utf-8")
            meta, body = parse_frontmatter(text)

            article_num = str(meta.get("article_num", "")).strip()
            if not article_num:
                continue

            child_anchors = meta.get("child_anchors", [])
            child_anchors_json = (
                json.dumps(child_anchors, ensure_ascii=False) if child_anchors else "[]"
            )
            art_yomikae = yomikae_map.get(article_file.stem, [])
            yomikae_rules_json = (
                json.dumps(art_yomikae, ensure_ascii=False) if art_yomikae else "[]"
            )

            records.append(
                LawArticleRecord(
                    law_id=str(meta.get("law_id", "")),
                    law_num=str(meta.get("law_num", "")),
                    law_title=str(meta.get("title", "")).split(" ")[0],
                    article_num=article_num,
                    hierarchy_path=str(meta.get("hierarchy_path", "")),
                    title=str(meta.get("title", "")),
                    content=body,
                    outbound_references=meta.get("outbound_references", []),
                    inbound_references=meta.get("inbound_references", []),
                    defined_terms=meta.get("defined_terms", []),
                    child_anchors_json=child_anchors_json,
                    external_references=meta.get("external_references", []),
                    yomikae_rules_json=yomikae_rules_json,
                )
            )
    return records


def export_articles_parquet(records: list[LawArticleRecord], output_parquet_path: Path) -> Path:
    """条文レコード群をPyArrowを用いてParquet形式で保存する."""
    try:
        import pyarrow as pa
        import pyarrow.parquet as pq
    except ImportError as e:
        raise ImportError("pyarrow がインストールされていません: uv pip install pyarrow") from e

    data = {
        "law_id": [r.law_id for r in records],
        "law_num": [r.law_num for r in records],
        "law_title": [r.law_title for r in records],
        "article_num": [r.article_num for r in records],
        "hierarchy_path": [r.hierarchy_path for r in records],
        "title": [r.title for r in records],
        "content": [r.content for r in records],
        "outbound_references": [r.outbound_references for r in records],
        "inbound_references": [r.inbound_references for r in records],
        "external_references": [r.external_references for r in records],
        "defined_terms": [r.defined_terms for r in records],
        "child_anchors_json": [r.child_anchors_json for r in records],
        "yomikae_rules_json": [r.yomikae_rules_json for r in records],
    }

    schema = pa.schema(
        [
            ("law_id", pa.string()),
            ("law_num", pa.string()),
            ("law_title", pa.string()),
            ("article_num", pa.string()),
            ("hierarchy_path", pa.string()),
            ("title", pa.string()),
            ("content", pa.string()),
            ("outbound_references", pa.list_(pa.string())),
            ("inbound_references", pa.list_(pa.string())),
            ("external_references", pa.list_(pa.string())),
            ("defined_terms", pa.list_(pa.string())),
            ("child_anchors_json", pa.string()),
            ("yomikae_rules_json", pa.string()),
        ]
    )

    table = pa.Table.from_pydict(data, schema=schema)
    output_parquet_path.parent.mkdir(parents=True, exist_ok=True)
    pq.write_table(table, output_parquet_path, compression="zstd")
    return output_parquet_path


def _extract_era(law_num: str) -> str:
    for era in ("令和", "平成", "昭和", "大正", "明治"):
        if law_num.startswith(era):
            return era
    return "その他"


def _classify_law_type(law_num: str) -> str:
    if "憲法" in law_num:
        return "憲法"
    if "法律" in law_num:
        return "法律"
    if "政令" in law_num:
        return "政令"
    if "勅令" in law_num:
        return "勅令"
    if any(token in law_num for token in ("府省令", "省令", "府令", "庁令")):
        return "府省令"
    if "規則" in law_num:
        return "規則"
    return "その他"


def _parse_promulgation_year(law_num: str) -> int | None:
    """法令番号から公布年（西暦）を抽出する."""
    match = _ERA_YEAR_RE.match(law_num.strip())
    if not match:
        return None
    offset = _ERA_OFFSETS.get(match.group(1))
    if offset is None:
        return None
    raw_year = match.group(2)
    era_year = 1 if raw_year == "元" else kanji_to_int(raw_year)
    if era_year <= 0:
        return None
    year = offset + era_year
    return year if 1868 <= year <= 2100 else None


def _strip_article_footer(content: str) -> str:
    """本文末尾に付与された参照・定義フッターを除外する."""
    return content.split("\n## ", 1)[0]


def _article_body_char_count(content: str) -> int:
    """HTML アンカーと参照フッターを除いた条文本文の文字数を返す."""
    return len(_ANCHOR_TAG_RE.sub("", _strip_article_footer(content)).strip())


def _max_paren_depth(content: str) -> int:
    """条文本文内の全角括弧（…）の最大ネスト深さを返す."""
    body = _strip_article_footer(content)
    if "（" not in body:
        return 0
    depth = 0
    max_depth = 0
    for ch in _PAREN_RE.findall(body):
        if ch == "（":
            depth += 1
            if depth > max_depth:
                max_depth = depth
        elif depth > 0:
            depth -= 1
    return max_depth


def _count_yomikae_rules(yomikae_rules_json: str) -> int:
    """yomikae_rules_json 文字列に含まれるルール件数を安全に返す."""
    if not yomikae_rules_json or yomikae_rules_json == "[]":
        return 0
    try:
        parsed = json.loads(yomikae_rules_json)
        return len(parsed) if isinstance(parsed, list) else 0
    except Exception:
        return 0


def export_summary_json(records: list[LawArticleRecord], output_json_path: Path) -> Path:
    """Web ビューワーおよびアナリティクス初期表示用の軽量事前集計 JSON を出力する."""
    by_law_id: dict[str, dict[str, Any]] = {}
    total_outbound_edges = 0
    total_external_edges = 0
    total_defined_terms = 0

    for rec in records:
        out_len = len(rec.outbound_references)
        term_len = len(rec.defined_terms)
        total_outbound_edges += out_len
        total_external_edges += len(rec.external_references)
        total_defined_terms += term_len
        is_branch = 1 if "_" in rec.article_num else 0
        char_count = _article_body_char_count(rec.content)
        paren_depth = _max_paren_depth(rec.content)
        yomikae_len = _count_yomikae_rules(rec.yomikae_rules_json)

        entry = by_law_id.get(rec.law_id)
        if entry is None:
            by_law_id[rec.law_id] = {
                "law_id": rec.law_id,
                "law_num": rec.law_num,
                "law_title": rec.law_title,
                "article_count": 1,
                "term_count": term_len,
                "branch_count": is_branch,
                "total_chars": char_count,
                "max_bracket_depth": paren_depth,
                "bracket_depth_sum": paren_depth,
                "internal_edges": out_len,
                "yomikae_count": yomikae_len,
            }
        else:
            entry["article_count"] += 1
            entry["term_count"] += term_len
            entry["branch_count"] += is_branch
            entry["total_chars"] += char_count
            if paren_depth > entry["max_bracket_depth"]:
                entry["max_bracket_depth"] = paren_depth
            entry["bracket_depth_sum"] += paren_depth
            entry["internal_edges"] += out_len
            entry["yomikae_count"] += yomikae_len

    catalog = sorted(
        (
            {
                "law_id": v["law_id"],
                "law_num": v["law_num"],
                "law_title": v["law_title"],
                "article_count": v["article_count"],
            }
            for v in by_law_id.values()
        ),
        key=lambda x: (-x["article_count"], x["law_title"]),
    )

    unique_by_base: dict[str, dict[str, Any]] = {}
    base_key_by_law_id: dict[str, str] = {}
    for v in by_law_id.values():
        base_key = v["law_id"].split("_")[0].strip() or v["law_num"] or v["law_title"]
        base_key_by_law_id[v["law_id"]] = base_key
        existing = unique_by_base.get(base_key)
        if existing is None or v["law_id"] < existing["law_id"]:
            unique_by_base[base_key] = v

    unique_laws = sorted(
        unique_by_base.values(),
        key=lambda x: (-x["article_count"], x["law_title"]),
    )
    primary_by_id: dict[str, dict[str, Any]] = {v["law_id"]: v for v in unique_laws}
    base_key_to_primary: dict[str, str] = {k: v["law_id"] for k, v in unique_by_base.items()}
    law_id_to_primary: dict[str, str] = {
        lid: base_key_to_primary[bkey] for lid, bkey in base_key_by_law_id.items()
    }

    era_order = ["明治", "大正", "昭和", "平成", "令和", "その他"]
    era_counts = {era: 0 for era in era_order}
    type_counts = {t: 0 for t in _LAW_TYPE_ORDER}
    for law in unique_laws:
        era_counts[_extract_era(law["law_num"])] += 1
        type_counts[_classify_law_type(law["law_num"])] += 1

    top_laws_by_articles = [
        {
            "law_id": item["law_id"],
            "law_title": item["law_title"],
            "law_num": item["law_num"],
            "count": item["article_count"],
        }
        for item in unique_laws[:15]
    ]

    top_terms_sorted = sorted(
        (v for v in by_law_id.values() if v["term_count"] > 0),
        key=lambda x: (-x["term_count"], x["law_id"]),
    )
    seen_term_bases: set[str] = set()
    top_laws_by_terms: list[dict[str, Any]] = []
    for item in top_terms_sorted:
        base_key = item["law_id"].split("_")[0].strip() or item["law_title"]
        if base_key in seen_term_bases:
            continue
        seen_term_bases.add(base_key)
        top_laws_by_terms.append(
            {
                "law_id": item["law_id"],
                "law_title": item["law_title"],
                "count": item["term_count"],
            }
        )
        if len(top_laws_by_terms) >= 10:
            break

    # Cross-law macro graph aggregation (per base law primary ID)
    edge_weights: dict[tuple[str, str], int] = {}
    in_weights: dict[str, int] = {}
    out_weights: dict[str, int] = {}
    for rec in records:
        if not rec.external_references:
            continue
        src_primary = law_id_to_primary.get(rec.law_id)
        if not src_primary:
            continue
        for ref in rec.external_references:
            target_raw = ref.split("#", 1)[0].strip()
            if not target_raw:
                continue
            tgt_primary = law_id_to_primary.get(target_raw) or base_key_to_primary.get(
                target_raw.split("_")[0].strip()
            )
            if not tgt_primary or src_primary == tgt_primary:
                continue
            pair = (src_primary, tgt_primary)
            edge_weights[pair] = edge_weights.get(pair, 0) + 1
            in_weights[tgt_primary] = in_weights.get(tgt_primary, 0) + 1
            out_weights[src_primary] = out_weights.get(src_primary, 0) + 1

    top_ext_inbound = [
        {
            "law_id": pid,
            "law_title": primary_by_id[pid]["law_title"],
            "count": cnt,
        }
        for pid, cnt in sorted(in_weights.items(), key=lambda x: (-x[1], x[0]))[:15]
        if cnt > 0
    ]
    top_ext_outbound = [
        {
            "law_id": pid,
            "law_title": primary_by_id[pid]["law_title"],
            "count": cnt,
        }
        for pid, cnt in sorted(out_weights.items(), key=lambda x: (-x[1], x[0]))[:15]
        if cnt > 0
    ]

    selected_ids: list[str] = []
    selected_set: set[str] = set()
    for core_base in CORE_LAWS:
        pid = base_key_to_primary.get(core_base)
        if pid and pid not in selected_set and len(selected_ids) < 200:
            selected_set.add(pid)
            selected_ids.append(pid)

    ranked_by_deg = sorted(
        (pid for pid in primary_by_id if in_weights.get(pid, 0) + out_weights.get(pid, 0) > 0),
        key=lambda pid: (
            -(in_weights.get(pid, 0) + out_weights.get(pid, 0)),
            -primary_by_id[pid]["article_count"],
            pid,
        ),
    )
    for pid in ranked_by_deg:
        if len(selected_ids) >= 200:
            break
        if pid not in selected_set:
            selected_set.add(pid)
            selected_ids.append(pid)

    macro_nodes = [
        {
            "law_id": pid,
            "law_title": primary_by_id[pid]["law_title"],
            "law_num": primary_by_id[pid]["law_num"],
            "law_type": _classify_law_type(primary_by_id[pid]["law_num"]),
            "article_count": primary_by_id[pid]["article_count"],
            "in_weight": in_weights.get(pid, 0),
            "out_weight": out_weights.get(pid, 0),
        }
        for pid in sorted(
            selected_ids,
            key=lambda p: (
                -(in_weights.get(p, 0) + out_weights.get(p, 0)),
                -primary_by_id[p]["article_count"],
                p,
            ),
        )
    ]
    macro_edges = [
        {"source": src, "target": tgt, "weight": weight}
        for (src, tgt), weight in sorted(
            edge_weights.items(),
            key=lambda x: (-x[1], x[0][0], x[0][1]),
        )
        if src in selected_set and tgt in selected_set
    ][:1500]

    complexity_ids: list[str] = []
    complexity_set: set[str] = set()
    max_complexity_laws = 300

    def _add_complexity_id(pid: str | None) -> None:
        if pid and pid in primary_by_id and pid not in complexity_set:
            if len(complexity_ids) < max_complexity_laws:
                complexity_set.add(pid)
                complexity_ids.append(pid)

    for core_base in CORE_LAWS:
        _add_complexity_id(base_key_to_primary.get(core_base))
    for item in unique_laws[:150]:
        _add_complexity_id(item["law_id"])
    for pid in ranked_by_deg:
        if len(complexity_ids) >= max_complexity_laws:
            break
        _add_complexity_id(pid)
    for item in sorted(
        unique_laws,
        key=lambda x: (-x["article_count"], x["law_id"]),
    ):
        if len(complexity_ids) >= max_complexity_laws:
            break
        _add_complexity_id(item["law_id"])

    law_complexity: list[dict[str, Any]] = []
    for pid in sorted(
        complexity_ids,
        key=lambda p: (-primary_by_id[p]["article_count"], p),
    ):
        item = primary_by_id[pid]
        art_cnt = item["article_count"]
        branch_cnt = item["branch_count"]
        law_complexity.append(
            {
                "law_id": pid,
                "law_title": item["law_title"],
                "law_num": item["law_num"],
                "law_type": _classify_law_type(item["law_num"]),
                "year": _parse_promulgation_year(item["law_num"]),
                "article_count": art_cnt,
                "branch_count": branch_cnt,
                "branch_rate": round((branch_cnt / art_cnt) * 100, 1) if art_cnt > 0 else 0.0,
                "avg_chars": round(item["total_chars"] / art_cnt) if art_cnt > 0 else 0,
                "max_bracket_depth": item["max_bracket_depth"],
                "avg_bracket_depth": (
                    round(item["bracket_depth_sum"] / art_cnt, 2) if art_cnt > 0 else 0.0
                ),
                "in_weight": in_weights.get(pid, 0),
                "out_weight": out_weights.get(pid, 0),
                "internal_edges": item["internal_edges"],
                "term_count": item["term_count"],
                "yomikae_count": item["yomikae_count"],
            }
        )

    payload = {
        "catalog": catalog,
        "analytics": {
            "totalArticles": len(records),
            "totalLaws": len(unique_laws),
            "totalLawVersions": len(catalog),
            "totalOutboundEdges": total_outbound_edges,
            "totalExternalEdges": total_external_edges,
            "totalDefinedTerms": total_defined_terms,
            "eraDistribution": [{"era": era, "count": era_counts[era]} for era in era_order],
            "lawTypeDistribution": [
                {"lawType": t, "count": type_counts[t]} for t in _LAW_TYPE_ORDER
            ],
            "topLawsByArticles": top_laws_by_articles,
            "topLawsByTerms": top_laws_by_terms,
            "topLawsByExternalInbound": top_ext_inbound,
            "topLawsByExternalOutbound": top_ext_outbound,
        },
        "macroGraph": {
            "nodes": macro_nodes,
            "edges": macro_edges,
        },
        "lawComplexity": law_complexity,
    }

    output_json_path.parent.mkdir(parents=True, exist_ok=True)
    output_json_path.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
    return output_json_path


def export_integrity_summary_json(
    report: Any,
    output_json_path: Path,
    max_issues_per_category: int = 200,
) -> Path:
    """Web Explorer 向けの軽量な原本整合性監査サマリー JSON を出力する."""
    by_law: dict[str, dict[str, Any]] = {}
    cat_kept: dict[str, int] = {}
    compact_issues: list[dict[str, Any]] = []

    for iss in getattr(report, "issues", []):
        law_entry = by_law.get(iss.law_id)
        if law_entry is None:
            law_entry = {
                "law_id": iss.law_id,
                "law_title": iss.law_title,
                "total": 0,
                "by_category": {},
            }
            by_law[iss.law_id] = law_entry
        law_entry["total"] += 1
        by_cat = law_entry["by_category"]
        by_cat[iss.category] = by_cat.get(iss.category, 0) + 1

        if cat_kept.get(iss.category, 0) < max_issues_per_category:
            cat_kept[iss.category] = cat_kept.get(iss.category, 0) + 1
            loc = getattr(iss, "location", "") or ""
            m_art = _LOC_ARTICLE_RE.search(loc)
            article_num = normalize_num_parts(m_art.group(1), m_art.group(2)) if m_art else ""
            compact_issues.append(
                {
                    "category": iss.category,
                    "severity": iss.severity,
                    "law_id": iss.law_id,
                    "law_title": iss.law_title,
                    "location": loc,
                    "article_num": article_num,
                    "message": iss.message,
                    "evidence": getattr(iss, "evidence", "") or "",
                }
            )

    top_laws = sorted(by_law.values(), key=lambda x: (-x["total"], x["law_id"]))[:50]
    counts_by_category = (
        report.counts_by_category() if hasattr(report, "counts_by_category") else {}
    )
    payload = {
        "generated_at": datetime.now(UTC).isoformat(),
        "laws_checked": int(getattr(report, "laws_checked", 0)),
        "articles_checked": int(getattr(report, "articles_checked", 0)),
        "total_issues": len(getattr(report, "issues", [])),
        "counts_by_category": counts_by_category,
        "top_laws": top_laws,
        "issues": compact_issues,
    }

    output_json_path.parent.mkdir(parents=True, exist_ok=True)
    output_json_path.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
    return output_json_path


def create_markdown_tar_zst(source_dir: Path, output_archive_path: Path) -> Path:
    """Markdownナレッジベースをtarアーカイブとして保存する."""
    output_archive_path.parent.mkdir(parents=True, exist_ok=True)
    # zstandardが利用可能ならzstd圧縮、なければgzip fallback
    try:
        import zstandard as zstd

        cctx = zstd.ZstdCompressor(level=10)
        tar_buf = io.BytesIO()
        with tarfile.open(fileobj=tar_buf, mode="w") as tar:
            for item in sorted(source_dir.glob("**/*")):
                if item.is_file():
                    arcname = item.relative_to(source_dir)
                    tar.add(item, arcname=str(arcname))
        compressed = cctx.compress(tar_buf.getvalue())
        output_archive_path.write_bytes(compressed)
    except ImportError:
        # zstandard未導入時は標準ライブラリの.tar.gzで作成
        gz_path = output_archive_path.with_suffix(".gz")
        with tarfile.open(gz_path, "w:gz") as tar:
            for item in sorted(source_dir.glob("**/*")):
                if item.is_file():
                    arcname = item.relative_to(source_dir)
                    tar.add(item, arcname=str(arcname))
        return gz_path
    return output_archive_path


def generate_dataset_card(law_count: int, article_count: int) -> str:
    """Hugging Face用のREADME.md (Dataset Card)を生成する."""
    return f"""---
license: pddl
language:
- ja
tags:
- legal
- law
- rag
- agentic-rag
- open-knowledge-format
- japan
size_categories:
- 10K<n<100K
---

# 日本法令 Markdown データセット (Japan Laws Markdown Dataset)

本データセットは、日本の現行法令（e-Gov 法令データ）を
条文単位の Markdown 形式および Parquet 形式に変換したものです。

変換ツール: [chottokun/law2markdown](https://github.com/chottokun/law2markdown)

## 関連リンク
- **GitHub リポジトリ**: [chottokun/law2markdown](https://github.com/chottokun/law2markdown)
- **GitHub Releases 一括配布**: [Releases](https://github.com/chottokun/law2markdown/releases)
- **データ提供元**: e-Gov法令検索 (デジタル庁)

## 仕様
1. **条文テキスト原本保持（ASIS）**: 条文本文の要約や改変を行わず、原文テキストを維持。
2. **包含階層パス**: 編・章・節・款・目の階層関係を記録。
3. **相互参照関係**: 条文間の引用・参照（outbound）および被参照（inbound）を索引化。
4. **構文アンカーとオフセット**: 項および号のアンカー（`<a id="...">`）と文字オフセットを記録。
5. **用語定義レジストリ**: 法令内の定義規定から専門用語と定義条文を抽出。

## データセット内容
- **収録法令数**: {law_count} 件
- **総条文レコード数**: {article_count} 条
- **更新頻度**: 毎週日曜日 GitHub Actions による自動差分更新

## スキーマ構造 (Parquet)
| カラム名 | 型 | 説明 |
| :--- | :--- | :--- |
| `law_id` | string | e-Gov 法令ID (例: `129AC0000000089`) |
| `law_num` | string | 法令番号 (例: `明治二十九年法律第八十九号`) |
| `law_title` | string | 法令名 (例: `民法`) |
| `article_num` | string | 条番号 (例: `1`) |
| `hierarchy_path` | string | 包含階層パス (例: `民法 > 第一編　総則 > 第一条`) |
| `title` | string | 条文タイトル |
| `content` | string | 条文 Markdown 本文 (アンカー `<a id="...">` 埋込) |
| `outbound_references` | list[string] | 当該条文が参照している他条文リスト |
| `inbound_references` | list[string] | 当該条文を参照している他条文リスト |
| `external_references` | list[string] | 当該条文が参照している他法令・条文リスト |
| `defined_terms` | list[string] | 当該条文で定義された法定用語リスト |
| `child_anchors_json` | string | 項・号の文字オフセット (start_offset, end_offset) |
| `yomikae_rules_json` | string | 当該条文で規定された読替え・準用ルール JSON |

## 使い方 (How to Use)

### 1. Python `datasets` ライブラリでロード
```python
from datasets import load_dataset

dataset = load_dataset("Chottokun/japan-laws-md", split="train")
print(dataset[0]["title"])
print(dataset[0]["content"])
```

### 2. ローカルナレッジベースとして利用
リポジトリ内の `laws-markdown.tar.zst`（または `.tar.gz`）を展開することで、
条文単位のMarkdownWikiとして即座にローカルRAGやObsidian等に投入できます。

```bash
tar -xf laws-markdown.tar.zst -C ./legal_kb
```

## ライセンス
日本の法令本文は著作権法第13条により著作権の目的となりません（パブリックドメイン / PDDL）。
"""


def upload_to_huggingface(
    repo_id: str,
    token: str,
    files: dict[str, Path],
    dataset_card_content: str,
) -> None:
    """Hugging Face Hub API (REST) を用いてデータセットファイルをアップロードする."""
    # 1. リポジトリの存在確認 / 作成
    create_req = urllib.request.Request("https://huggingface.co/api/repos/create", method="POST")
    create_req.add_header("Authorization", f"Bearer {token}")
    create_req.add_header("Content-Type", "application/json")
    repo_name = repo_id.split("/")[-1]
    body = json.dumps({"name": repo_name, "type": "dataset", "private": False}).encode()
    try:
        with urllib.request.urlopen(create_req, data=body, timeout=15) as res:
            logger.info("Created dataset repo: %s", res.status)
    except urllib.error.HTTPError as e:
        if e.code == 409:
            logger.info("Dataset repo %s already exists.", repo_id)
        else:
            raise RuntimeError(f"Failed to create repo {repo_id}: {e.code} {e.reason}") from e

    # 2. huggingface_hub があれば利用、なければ REST / upload
    try:
        from huggingface_hub import HfApi

        api = HfApi(token=token)
        for path_in_repo, local_path in files.items():
            logger.info("Uploading %s to %s...", local_path, path_in_repo)
            api.upload_file(
                path_or_fileobj=str(local_path),
                path_in_repo=path_in_repo,
                repo_id=repo_id,
                repo_type="dataset",
            )
        # README.md
        api.upload_file(
            path_or_fileobj=dataset_card_content.encode("utf-8"),
            path_in_repo="README.md",
            repo_id=repo_id,
            repo_type="dataset",
        )
    except Exception as e:
        logger.error("huggingface_hub upload failed: %s", e)
        raise
