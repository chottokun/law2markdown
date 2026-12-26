# LLM-Wiki 変更ログ

## 2026-12-26
* **Update**: データセット事前集計 (`dataset.py`) を拡張し、`laws_summary.json` に主要最大 300 法令分の `lawComplexity`（公布年・枝番数/枝番率・平均本文文字数・最大/平均括弧ネスト深さ・外部参照/被参照数・自法令参照数・定義用語数・読替え件数）を追加。
* **Update**: Web Explorer (`web/src/`) に可視化 3 本柱を実装。`ViewerTab` の括弧ネスト色分け・折りたたみ＆ただし書強調、`GraphTab` の SVG `階層マップ`（Treemap ヒートマップ）/ `条文ゲノム`（Arc Diagram）/ `法体系フロー`（5 層カスケード）、`AnalyticsTab` の `日本法令 複雑度バブルマップ`（DuckDB 補完集計フォールバック付き）を追加（新規 npm 依存なし）。

## 2026-12-14
* **Update**: 参照解析エンジン (`analyzer/reference.py`) を高度化。引用句 `「…」` マスキング、括弧深さ別の文脈継承、条・項・号の複合/相対/範囲参照解決、および他法令参照による自法令誤結合の防止を実装。
* **Update**: 法令用語定義解析 (`analyzer/definition.py`) に編・章・節・款・目・条の階層スコープ管理を導入し、局所定義の正確な上書き・リンク解決に対応。
* **Creation**: 2パス全法令横断インデックス (`analyzer/corpus_index.py`) を新規実装。ZIP 一括変換時に法令番号・法令名・階層略称・親法 (`法`)/施行令 (`令`) を決定論的に解決し、`external_references`（Frontmatter / Parquet / `trace_references`）および他法令への相対 Markdown リンクを生成。
* **Creation**: 読替え・準用構造化エンジン (`analyzer/yomikae.py`) を新規実装。文中読替えおよび `rowspan` 付き 3 列読替え表を抽出し、`yomikae.json` 出力・CLI (`law2md query resolve-yomikae`)・MCP ツール (`resolve_yomikae`) による決定論的な仮想展開を提供。
* **Creation**: 原本整合性監査エンジン (`analyzer/integrity.py`) および CLI (`law2md audit`, `--integrity-report`) を新規実装。参照先不在・削除条文参照・読替え字句不一致・番号重複/逆転・括弧不対応・旧題名引用を検出・JSON 出力。
* **Performance & Security**: `filelock` を `4.5.3` へ更新 (`uv audit` 0 件)。さらに e-Gov 全法令アーカイブ（10,315 XML）ベンチマークに向けて、Pass 1 軽量 XML 抽出 (`parse_law_summary_from_xml`)・3 文字接尾辞インデックス＆Trie 正規表現・ZIP `fork` 並列実行・`dataset.py` Frontmatter 高速パーサ＆`os.walk` 走査を実装。
* **Verification (10,315-Law Full Corpus)**: 全法令 ZIP 変換（`10,315` 法令、`440.35s`）、全リンク検証（`555,338` ファイル / `4,623,726` リンク中リンク切れ `0` 件、`yomikae.json` `3,954` 件 / `272,375` ルール、`definitions.md` `8,368` 件）、Parquet 生成（`487,983` 条文行、`external_references` あり `194,666` 行 / `594,554` エッジ、`183.6 MB`、`209.21s`）、原本整合性監査（`10,315` 法令・`487,983` 条文・`349.46s`、例外 0 件）を完走。
* **Update**: Web Explorer (`web/src/`) にて `external_references` のチップ表示・他法令ジャンプ（`DESCRIBE laws_articles` による旧 Parquet スキーマ自動フォールバック付き）を実装。
* **Update**: データセット出力 (`dataset.py`, `cli.py`, `.github/workflows/build-dataset.yml`) を拡張し、`laws_articles.parquet` へ `yomikae_rules_json` カラム、`laws_summary.json` へ `macroGraph` / `lawTypeDistribution` / 外部参照統計を追加、さらに Web Explorer 向け軽量監査 JSON `laws_integrity.json` の出力と `--skip-audit` オプションを実装。
* **Update**: Web Explorer (`web/src/`) を 6 タブ構成へ拡張（インタラクティブ条文リーダー＆読替え仮想展開 Diff、`GraphTab` の他法令 1-hop エゴ＆法令間マクロマップ、`AnalyticsTab` の種別ドーナツ/外部被参照チャート＆SQL ドリルダウン、新規 `AuditTab`）。
* **Update**: アーキテクチャ文書 (`docs/architecture/pipeline.md`)、インフラ文書 (`docs/infrastructure/cli_and_env.md`)、`README.md`、`CHANGELOG.md` を最新実装に同期。

## 2026-11-20
* **Fix**: `build-dataset.yml` の定期実行（schedule）時に `inputs.scope` が空となり `core`（主要14法令）へフォールバックしていた不具合を修正。既定値を `all` に変更。2026-11-15 の定期リリースは 14 法令・5,248 条文に縮退していた。
* **Update**: GitHub Releases 本文にスコープ・法令数・条文数を Parquet から集計して記載するよう変更。

## 2026-11-08
* **Creation**: データセット構築・Hugging Face 公開モジュール (`dataset.py`) および CLI サブコマンド (`law2md dataset build`) の実装。主要基本法令（Core Laws）の自動ダウンロード、Parquetテーブル出力、Markdownアーカイブ生成、Dataset Card (`README.md`) 生成、Hugging Face Datasets への自動アップロードをサポート。
* **Creation**: GitHub Actions 自動化ワークフロー (`.github/workflows/ci.yml`, `.github/workflows/build-dataset.yml`) の導入。PR/Push 時の継続的インテグレーションおよび毎週の日次自動データセット更新・GitHub Releases 添付を実現。
* **Creation**: Model Context Protocol (MCP) stdio JSON-RPC 2.0 サーバー (`mcp_server.py`) の実装。AI エージェント向けに `get_article`, `get_hierarchy`, `trace_references`, `lookup_term` の4ツールを提供。
* **Creation**: エージェント法探索クエリエンジン (`query.py`) および CLI サブコマンド (`law2md query`, `law2md mcp`) の実装。
* **Creation**: 法令用語定義解析エンジン (`analyzer/definition.py`) および用語定義レジストリ (`definitions.md`) 自動生成機能の実装。法定定義規定から専門用語を自動索引化し、使用条文へのリンクおよび Frontmatter `defined_terms` を出力。
* **Creation**: 項・号マルチレベルアンカー (`<a id="...">`) および文字オフセット計算エンジン (`child_anchors`) の実装。条文原本テキストの完全 ASIS（1文字も改変しない）を維持しながら、Parent Document Retrieval 向けのシャープな検索インデックスを実現。
* **Creation**: 相互参照・委任関係解析エンジン (`analyzer/reference.py`) の実装。相対参照（前条・次条）・明示参照（第〇条）・別表・政令委任を決定論的に抽出し、双方向グラフ（`outbound_references` / `inbound_references`）および本文末尾の補足参照リンクセクションを構築。
* **Fix**: XML パース時における階層スコープ制御の厳密化 (`xml_parser.py`)。編・章・節・款・目の階層遷移時に下位階層タイトルがリセットされるよう改善し、完全階層パス（`hierarchy_path`）を Frontmatter に標準出力。
* **Ingest**: Google Drive 上の評価レポート「Evaluating Law2Markdown for RAG」を `docs/raw/evaluating_law2markdown_for_rag.md` に保全・登録。
* **Update**: ドメイン仕様書 (`docs/domain/wiki_markdown_spec.md`)、アーキテクチャ文書 (`docs/architecture/pipeline.md`)、インフラ文書 (`docs/infrastructure/cli_and_env.md`)、および `README.md` を最新仕様に完全同期。

## 2026-08-15
* **Creation**: リンク完全性検証エンジン (`validator.py`) の新規実装。出力された全 Markdown ファイル内の相対リンク（`[...](./...)`）を網羅的に走査し、リンク切れ（404）や存在しないファイル参照を自動検出・検証。
* **Creation**: CLI 変換完了時における「📊 変換・整合性監査レポート」自動出力機能の実装。総ファイル数、法令・条文・附則・別表/様式の内訳、検証リンク数、リンク完全性（PASS/FAIL）を即座にサマリー表示。
* **Fix**: ZIP一括変換時に同名法令（施行日違い等）が存在する場合のディレクトリ重複解決をリファクタリング。事後リネームによる先行出力データの上書き・最上位 `index.md` からのリンク切れ（404）を解消するため、書き込み前に施行日・公布日・法令IDで決定論的ソートを行い、衝突しない出力先ディレクトリ（`_2`, `_3` 等）を事前決定して直接書き出すアーキテクチャへ移行。
* **Update**: ドメイン仕様書 (`docs/domain/wiki_markdown_spec.md`) およびアーキテクチャ文書 (`docs/architecture/pipeline.md`) を最新実装に同期更新。

## 2026-08-14
* **Update**: OKF (Open Knowledge Format v0.2) 仕様に完全準拠するよう YAML フロントマター生成部（`frontmatter.py`）を改訂。`type`, `title`, `description`, `resource`（公式 e-Gov パーマリンク `https://laws.e-gov.go.jp/document?lawid=...`）, `status`, `generated: {by: "process:law2markdown", at: ...}`, `sources: [{id, resource, title, ...}]`, `tags` を標準出力。過剰な監査・統計フィールドを排除した最適なスキーマを策定。
* **Update**: ドメイン仕様書 `docs/domain/wiki_markdown_spec.md` に OKF v0.2 フロントマター仕様および e-Gov URL 体系を追記。
* **Update**: OKF (Open Knowledge Format v0.2) 運用プロシージャに基づき `docs/` 配下のナレッジベース構造を完全整備。
* **Creation**: 最上位インデックス `docs/README.md` および各カテゴリインデックス（`docs/architecture/README.md`, `docs/domain/README.md`, `docs/infrastructure/README.md`）の作成。
* **Creation**: アーキテクチャ概念文書 `docs/architecture/pipeline.md`（全体パイプライン設計・Mermaid フロー図）の追加。
* **Creation**: インフラ概念文書 `docs/infrastructure/cli_and_env.md`（Python 3.12/uv 実行環境および CLI コマンド仕様）の追加。
* **Update**: ドメイン概念文書（`docs/domain/law_converter.md`, `docs/domain/wiki_markdown_spec.md`）の YAML フロントマターを OKF v0.2 標準（`type`, `status: stable`, `generated: {by, at}`, `sources`）に正規化。
* **Update**: 法令 ZIP 内の CSV ファイル（`1.csv`, `2.csv` 等の連番・複数 CSV）自動探索およびメタデータ統合仕様の検証・ドキュメント（`docs/domain/law_converter.md`）同期完了。

## 2026-08-13
* **Creation**: Wiki用 Markdown 出力詳細仕様書 (`docs/domain/wiki_markdown_spec.md`) の作成・ナレッジベース登録。階層ツリー構造、OKF Frontmatter型規約、禁止文字サニタイズ、ASIS本文ルールを明文化。
* **Update**: 全ドキュメント類（`README.md`, `docs/domain/law_converter.md`, `CHANGELOG.md` 等）の最新仕様への完全同期・更新完了。
* **Update**: ファイル名・パス生成における OS 禁止文字（`:` `\` `*` `?` `"` `<` `>` `|`）のサニタイズ処理を実装。複数条文指定のコロン `:` を安全なハイフン `-` に自動置換（`art_436-448...md`）。不正ファイル数 93 件 → 0 件を達成。
* **Update**: 重複が発生した際のディレクトリ命名を長い法令ID付与から【案1】シンプル連番 (`_2`, `_3` ...) に変更し、フォルダ名の無駄な長大化を完全排除。
* **Update**: ディレクトリ命名ロジックを【案B】タイトル優先にリファクタリング。OKF Frontmatter に `law_id` を保持しているためフォルダ名を `output_sample/じん肺法/` のように極短・スマート化。
* **Creation**: 出力先ディレクトリ直下への最上位ルート目次 (`output_sample/index.md`) 自動生成機能の実装。全収録法令を種別（法律・政令・省令等）にグルーピングし、Webビューワー（SimpleWiki等）でのトップポータル画面を提供。
* **Creation**: CSV メタデータ自動補完機能 (`csv_parser.py`) の実装完了。`20.csv` 等から `title_kana`, `promulgate_date`, `enforce_date`, `amend_law_title`, `amend_law_num`, `is_unexecuted` を抽出して YAML Frontmatter に自動付与。
* **Creation**: e-Gov 法令 XML から OKF 準拠 Markdown 変換エンジン (`law2markdown`) Phase 1 MVP の構築完了。
* **Update**: 法令標準 XML スキーマ v3 への適合（憲法、法律、政令、省令、勅令、規則等の全種別）。
* **Update**: OKF v0.1 YAML Frontmatter 完全準拠 (`law_article`, `law_suppl`, `law_appendix`, `law_index`)。
* **Creation**: 条文件名付き目次 (`index.md`)、附則の2ファイルスマート集約、様式・付録集約機能の実装。