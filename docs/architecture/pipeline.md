---
type: Architecture Decision
title: 変換パイプライン アーキテクチャ
description: e-Gov 法令 XML および CSV ファイルから OKF 準拠 Markdown 群を生成する決定論的パイプラインの全体設計
status: stable
generated:
  by: agent/antigravity
  at: 2026-12-26T21:15:00+09:00
tags:
  - architecture
  - pipeline
  - converter
sources:
  - id: plan_md
    resource: /plan/plan.md
    title: e-Gov法令XMLのOpen Knowledge Format（OKF）準拠Markdown変換計画
  - id: eval_rag_doc
    resource: /docs/raw/evaluating_law2markdown_for_rag.md
    title: Evaluating Law2Markdown for RAG
---

# 変換パイプライン アーキテクチャ

## 1. 概要

本システムのコアである `law2markdown` は、e-Gov 法令標準 XML スキーマ v3 に準拠した XML ファイル（および付随するメタデータ CSV）を入力とし、決定論的（Deterministic）かつ完全原本維持（ASIS）で OKF 準拠の Markdown ファイル群を出力するパイプラインを提供します。
さらに、Agentic RAG（自律的法探索基盤）に対応するため、完全階層パス・全法令横断インデックスによる相互参照グラフ・階層スコープ付き用語定義レジストリ・文中/表形式の読替え規定（`yomikae.json`）・親子アンカーおよび法令原本整合性監査を決定論的に提供します。

## 2. パイプライン構成

```mermaid
flowchart TD
    A["入力: 法令 XML / ZIP"] --> B["xml_parser: XML 論理構造解析 (Num属性・削除条文判定含む)"]
    CSV["入力: メタデータ CSV (1.csv, 20.csv 等)"] --> C["csv_parser: CSV 自動探索 & マージ"]
    B --> IDX["analyzer.corpus_index: 2パス全法令横断インデックス & 略称マップ"]
    C --> IDX
    IDX --> R["analyzer.reference: 引用句マスク・複合/相対/範囲・他法令参照グラフ構築"]
    B --> DF["analyzer.definition: 階層スコープ付き法令用語定義抽出"]
    IDX --> YM["analyzer.yomikae: 文中・表形式の読替えルール抽出"]
    R --> D["converter: メタデータ統合 & 構造構築"]
    DF --> D
    YM --> D
    D --> E["frontmatter: OKF v0.2 拡張 YAML 生成 (external_references 含む)"]
    D --> F["markdown: 本文(ASIS) / アンカー / 自法令・他法令参照・定義セクション"]
    E --> G["出力: OKF 階層 Markdown ツリー + definitions.md + yomikae.json"]
    F --> G
    G --> V["validator: Markdown リンク完全性検証"]
    IDX --> INT["analyzer.integrity: 原本整合性チェック (law2md audit)"]
    G --> Q["query / mcp: Agentic RAG 探索ツール群 (get_article, get_hierarchy, trace_references, lookup_term, resolve_yomikae)"]
```

## 3. コンポーネント役割

| モジュール | 役割 |
|---|---|
| `law2markdown.parser.xml_parser` | 法令 XML をパースし、条文・項・号（`Num` 属性・削除条文フラグ含む）・表・数式・附則・様式を中間モデル（`ParsedLawData`）に抽出 |
| `law2markdown.parser.csv_parser` | ZIP 内の複数 CSV（連番 CSV 含む）を探索し、公布日・施行日・旧法令名・カナ等のメタデータを抽出 |
| `law2markdown.analyzer.corpus_index` | 2パス ZIP 変換時に全法令の軽量インデックス（`LawCorpusIndex`）および略称スコープ（`LawAbbreviationMap`、親法 `法`/施行令 `令` 自動推定）を構築 |
| `law2markdown.analyzer.reference` | 引用句 `「…」` マスキング、括弧深さ別コンテキスト継承、条・項・号の複合/相対/範囲参照、および他法令参照（`external_references`）を決定論的に解析 |
| `law2markdown.analyzer.definition` | 編・章・節・款・目・条の階層スコープを追跡して専門用語を抽出し、`definitions.md` および条文ごとの有効定義リンクを生成 |
| `law2markdown.analyzer.yomikae` | 文中読替え（`中「A」とあるのは「B」`）および 3 列読替え表（`rowspan` 展開対応）を抽出し、`yomikae.json` 出力および決定論的な仮想展開を提供 |
| `law2markdown.analyzer.integrity` | 原本 XML の参照先不在・削除条文参照・読替え字句不一致・番号重複/逆転・括弧不対応・旧題名引用を検出（`law2md audit`） |
| `law2markdown.renderer.frontmatter` | `hierarchy_path`, `outbound_references`, `inbound_references`, `external_references`, `defined_terms`, `child_anchors` を含む OKF v0.2 YAML を生成 |
| `law2markdown.renderer.markdown` | 本文（ASIS）・行頭アンカー・パイプ表/HTML表・LaTeX数式・自法令/他法令参照・定義セクション・インデックスを生成 |
| `law2markdown.converter` | 全体オーケストレーション、2パス ZIP 変換、出力ディレクトリ命名・衝突回避、`index.md` / `definitions.md` / `yomikae.json` の一括生成 |
| `law2markdown.validator` | 出力ファイル群の相対リンク完全性検証（他法令リンク含むリンク切れ404の自動検出） |
| `law2markdown.query` | エージェント向け探索コア関数（`get_article`, `get_hierarchy`, `trace_references`, `lookup_term`, `resolve_yomikae`）の実装 |
| `law2markdown.mcp_server` | Model Context Protocol (MCP) stdio JSON-RPC サーバー |
| `law2markdown.dataset` | Parquet（`external_references`, `yomikae_rules_json` 含む）・`laws_summary.json`（`macroGraph`, `lawTypeDistribution`, `lawComplexity`, 外部参照統計含む）・軽量監査 `laws_integrity.json`・Markdown アーカイブ生成および HF 公開 |
| `law2markdown.cli` | コマンドラインインターフェース（`law2md convert`, `convert-zip`, `audit`, `query`, `mcp`, `dataset`） |

## 4. 関連概念

* [法令 XML から OKF Markdown への変換仕様](../domain/law_converter.md) - 詳細な変換・マッピング規約
* [Wiki用 Markdown 出力詳細仕様書](../domain/wiki_markdown_spec.md) - 出力ツリー構造・アンカー・Frontmatter規約
* [実行環境と CLI 仕様](../infrastructure/cli_and_env.md) - コマンドライン実行と環境定義
