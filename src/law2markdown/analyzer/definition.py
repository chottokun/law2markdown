"""Legal definition analyzer for extracting statutory term definitions with hierarchy scoping."""

from __future__ import annotations

import re
from dataclasses import dataclass

from law2markdown.analyzer.reference import _collect_article_text
from law2markdown.models import ArticleContent

SCOPE_PRIORITY: dict[str, int] = {
    "law": 0,
    "part": 1,
    "chapter": 2,
    "section": 3,
    "subsection": 4,
    "division": 5,
    "article": 6,
}


@dataclass
class TermDefinition:
    """法定用語の定義情報."""

    term: str
    definition_text: str
    article_id: str = ""
    article_title: str = ""
    scope: str = "本法"
    scope_level: str = "law"
    scope_path: str = ""


def _infer_scope_level(scope_phrase: str) -> tuple[str, str]:
    """Infer scope_level and normalized label from Japanese statutory scope phrase."""
    s = scope_phrase.strip()
    if "この条において" in s or "この項において" in s or "本条において" in s:
        return "article", s or "この条において"
    if "次条において" in s:
        return "article", s
    if "この目において" in s or "本目において" in s:
        return "division", s
    if "この款において" in s or "本款において" in s:
        return "subsection", s
    if "この節において" in s or "本節において" in s:
        return "section", s
    if "この章において" in s or "本章において" in s:
        return "chapter", s
    if "この編において" in s or "本編において" in s:
        return "part", s
    if s in ("", "本法", "以下") or re.search(
        r"この(?:法律|政令|省令|府令|規則|命令|条例)において", s
    ):
        return "law", s or "本法"
    return "law", s


def _resolve_scope_path(
    art: ArticleContent, scope_level: str, scope_phrase: str, next_art: ArticleContent | None
) -> str:
    """Resolve concrete hierarchy scope path for a definition on the given article."""
    if scope_level == "law":
        return ""
    if scope_level == "part":
        return art.part
    if scope_level == "chapter":
        return f"{art.part}/{art.chapter}" if art.part else art.chapter
    if scope_level == "section":
        return "/".join(p for p in (art.part, art.chapter, art.section) if p)
    if scope_level == "subsection":
        return "/".join(p for p in (art.part, art.chapter, art.section, art.subsection) if p)
    if scope_level == "division":
        return "/".join(
            p for p in (art.part, art.chapter, art.section, art.subsection, art.division) if p
        )
    if scope_level == "article":
        if "次条において" in scope_phrase and next_art is not None:
            return next_art.article_id
        return art.article_id
    return ""


def _article_matches_definition_scope(art: ArticleContent, defn: TermDefinition) -> bool:
    """Return True if the definition's scope applies to the given article."""
    level = defn.scope_level
    if level == "law":
        return True
    if not defn.scope_path:
        return True
    if level == "part":
        return art.part == defn.scope_path
    if level == "chapter":
        curr = f"{art.part}/{art.chapter}" if art.part else art.chapter
        return curr == defn.scope_path
    if level == "section":
        curr = "/".join(p for p in (art.part, art.chapter, art.section) if p)
        return curr == defn.scope_path
    if level == "subsection":
        curr = "/".join(p for p in (art.part, art.chapter, art.section, art.subsection) if p)
        return curr == defn.scope_path
    if level == "division":
        curr = "/".join(
            p for p in (art.part, art.chapter, art.section, art.subsection, art.division) if p
        )
        return curr == defn.scope_path
    if level == "article":
        return art.article_id == defn.scope_path
    return False


def extract_definitions_from_text(text: str) -> list[TermDefinition]:
    """Extract statutory term definitions from text using legal drafting patterns."""
    definitions: list[TermDefinition] = []

    # Pattern 1: 「用語」とは、...をいう。
    if "とは、" in text:
        pattern_explicit = re.compile(
            r"「([^「」]{1,50})」とは、([^。]{2,500}をいう(?:ものとする)?)"
        )
        for m in pattern_explicit.finditer(text):
            term = m.group(1).strip()
            defn = m.group(2).strip() + "。"

            # Inspect preceding sentence fragment for explicit scope clause
            sentence_start = max(text.rfind("。", 0, m.start()), text.rfind("\n", 0, m.start())) + 1
            prefix_in_sentence = text[sentence_start : m.start()]
            scope_match = re.search(
                r"((?:この|本)(?:法律|政令|省令|府令|規則|命令|編|章|節|款|目|条|項)において)",
                prefix_in_sentence,
            )
            scope_phrase = scope_match.group(1) if scope_match else "本法"
            scope_level, scope_label = _infer_scope_level(scope_phrase)

            definitions.append(
                TermDefinition(
                    term=term,
                    definition_text=defn,
                    scope=scope_label,
                    scope_level=scope_level,
                )
            )

    # Pattern 2: （以下「用語」という。） / （この章において〜） / （この条において〜）
    if "という" in text:
        pattern_alias = re.compile(
            r"（([^\s（）]*?(?:以下|(?:この|本)(?:法律|政令|省令|府令|規則|編|章|節|款|目|条|項)において|次条において))"
            r"「([^「」]{1,50})」という。[）\)]"
        )
        for m in pattern_alias.finditer(text):
            scope_str = m.group(1).strip() or "以下"
            term = m.group(2).strip()
            scope_level, scope_label = _infer_scope_level(scope_str)
            definitions.append(
                TermDefinition(
                    term=term,
                    definition_text=f"{scope_label}「{term}」と略称または限定定義。",
                    scope=scope_label,
                    scope_level=scope_level,
                )
            )

    return definitions


def resolve_effective_definitions(
    art: ArticleContent,
    registry: list[TermDefinition],
) -> dict[str, TermDefinition]:
    """Resolve effective definitions for a specific article (narrower scope overrides broader)."""
    effective: dict[str, TermDefinition] = {}
    for defn in registry:
        if not _article_matches_definition_scope(art, defn):
            continue
        existing = effective.get(defn.term)
        if existing is None or SCOPE_PRIORITY.get(defn.scope_level, 0) >= SCOPE_PRIORITY.get(
            existing.scope_level, 0
        ):
            effective[defn.term] = defn
    return effective


def build_definition_registry(articles: list[ArticleContent]) -> list[TermDefinition]:
    """Build registry of defined terms across all articles with hierarchy scoping."""
    registry: list[TermDefinition] = []
    seen_keys: set[tuple[str, str, str]] = set()

    # 1. Extract definitions from all articles with resolved hierarchy scopes
    for idx, art in enumerate(articles):
        next_art = articles[idx + 1] if idx + 1 < len(articles) else None
        text = _collect_article_text(art)
        extracted = extract_definitions_from_text(text)
        art_defined: list[str] = []

        for d in extracted:
            d.article_id = art.article_id
            d.article_title = art.title
            d.scope_path = _resolve_scope_path(art, d.scope_level, d.scope, next_art)
            # Fall back to law scope if requested hierarchy level is absent on this article
            if d.scope_level != "law" and not d.scope_path:
                d.scope_level = "law"

            key = (d.term, d.scope_level, d.scope_path)
            if key not in seen_keys:
                seen_keys.add(key)
                registry.append(d)
            if d.term not in art_defined:
                art_defined.append(d.term)

        art.defined_terms = sorted(art_defined)

    # 2. Detect usages in articles using only definitions whose scope covers each article
    for art in articles:
        text = _collect_article_text(art)
        effective_defs = resolve_effective_definitions(art, registry)
        ref_terms: set[str] = set()

        for term, d in effective_defs.items():
            # Skip terms defined in this same article
            if d.article_id == art.article_id:
                continue
            if len(term) >= 2 and term in text:
                ref_terms.add(term)

        art.referenced_terms = sorted(ref_terms)

    return registry
