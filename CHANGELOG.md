# CHANGELOG

## [Unreleased]

### Added (追加)
- **高精度参照解析（Phase 1）**: 引用句 `「…」` マスキング、括弧深さ別コンテキスト継承、条・項・号の複合/相対/範囲参照解決、および他法令参照の自法令誤結合防止を実装 (`analyzer/reference.py`)。
- **階層スコープ付き用語定義（Phase 1）**: 編・章・節・款・目・条スコープ別の定義保持・上書き解決に対応 (`analyzer/definition.py`)。
- **2パス全法令横断インデックス & 他法令参照リンク（Phase 2）**: `LawCorpusIndex` / `LawAbbreviationMap`（親法 `法`・施行令 `令` 自動推定含む）を導入し、ZIP 一括変換時に他法令への相対 Markdown リンク、`external_references` Frontmatter / Parquet カラム、`trace_references` 外部参照返却に対応 (`analyzer/corpus_index.py`, `converter.py`, `dataset.py`, `query.py`)。
- **読替え・準用の構造化 & 仮想展開（Phase 3）**: 文中読替えおよび `rowspan` 対応 3 列読替え表を抽出し、`yomikae.json` 出力・`law2md query resolve-yomikae`・MCP ツール `resolve_yomikae` を追加 (`analyzer/yomikae.py`, `mcp_server.py`)。
- **法令原本整合性チェッカー（Phase 4）**: 参照先不在・削除条文参照・読替え字句不一致・番号重複/逆転・括弧不対応・旧題名引用を検出する `analyzer/integrity.py` および `law2md audit` / `--integrity-report` を追加。
- **Web Explorer 他法令参照ナビゲーション**: `ViewerTab` / `GraphTab` で `external_references` チップ表示・他法令ジャンプに対応し、`DESCRIBE laws_articles` による旧 Parquet スキーマ後方互換フォールバックを実装 (`web/src/`)。
- **Web Explorer 表現力拡張（A1–A3 / B4–B6）**: 条文リーダー拡張（アンカーバー、法定用語ハイライト＆ポップオーバー、リンクインターセプト、クイックプレビュー、読替え `yomikae_rules_json` 仮想展開＆行/インライン Diff）、グラフの他法令 1-hop エゴ＆法令間マクロマップ、アナリティクスの法令種別ドーナツ/他法令被参照チャート・SQL 結果ドリルダウン＆チャート切替、および原本監査 `AuditTab`（`laws_integrity.json` 読込・ローカル JSON アップロード対応）を実装 (`web/src/`)。
- **データセットエクスポート拡張**: `laws_articles.parquet` に `yomikae_rules_json` カラム、`laws_summary.json` に `macroGraph` / `lawTypeDistribution` / 外部参照ランキングを追加し、`dataset build` で軽量監査サマリー `laws_integrity.json` を生成（`--skip-audit` でスキップ可能）(`dataset.py`, `cli.py`, `build-dataset.yml`)。
- **Web Explorer 可視化 3 本柱 & 複雑度指標 (`lawComplexity`)**: `ViewerTab` に括弧ネスト深さ色分け・個別折りたたみピル・`ただし書`強調、`GraphTab` に SVG ベースの `階層マップ`（Treemap ヒートマップ＆章ドリルダウン）・`条文ゲノム`（Arc Diagram＆枝番分布）・`法体系フロー`（5 層カスケード）、`AnalyticsTab` に `日本法令 複雑度バブルマップ`（プリセット・軸切替・上位 5 法令ジャンプ・旧データ向け DuckDB 補完集計）を追加し、`laws_summary.json` に最大 300 法令分の `lawComplexity` 指標を出力 (`dataset.py`, `web/src/`)。

### Performance (高速化)
- **全法令規模（10,315 法令 / 487,983 条文）の変換・データセット構築・監査を最適化**: Pass 1 軽量 XML サマリーパーサ (`parse_law_summary_from_xml`)、3 文字接尾辞長バケット化＆Trie 正規表現 (`corpus_index.py`)、構文解析・YAML Frontmatter 高速パーサ＆`os.walk` 走査 (`dataset.py`)、大規模 ZIP 向け POSIX `fork` 並列実行 (`converter.py`, `integrity.py`) により全法令完走を実現。

### Security (セキュリティ)
- `filelock` を `4.2.9` から `4.5.3` へアップデート（`uv audit` 脆弱性 0 件を確認）。

## [0.1.0] - 2026-08-13

### Fixed (修正・不具合対応)
- **ファイル名の OS 禁止文字サニタイズ**: 条文の複数番号指定 XML（`Num="436:448"` や `Num="95_4:95_5"`）から生成されるファイル名に含まれるコロン `:` 等の非互換文字を安全なハイフン `-` に自動変換（Windows や外部ツールでの展開・読み込みエラーを完全に防止）。

### Added (追加)
- ディレクトリ名の極短化・スマート化（原則「法令タイトルのみ」にシンプル化。同一タイトルのバージョン重複時も長いIDではなく `_2`, `_3` のシンプル連番サフィックスを付与して長さを最少化）
- 出力先ディレクトリ直下への**最上位ルート目次 (`output_sample/index.md`) 自動生成機能**（全法令を「法律」「政令」「省令」等の種別ごとに自動グルーピング・未施行タグ表示付きでポータル表示）
- CSV メタデータ自動補完機能 (`20.csv` 等の同封 CSV から `title_kana`, `promulgate_date`, `enforce_date`, `amend_law_title`, `amend_law_num`, `is_unexecuted` を自動抽出・Frontmatter付与)
- e-Gov 法令標準 XML スキーマ v3 準拠 XML の決定論的 Markdown 変換エンジン (`law2markdown`)
- 単一 XML 変換 (`law2md convert`) および ZIP 一括変換 (`law2md convert-zip`) CLI コマンド
- OKF (Open Knowledge Format) v0.1 完全準拠の YAML Frontmatter 修正 (`law_article`, `law_suppl`, `law_appendix`, `law_index`)
- 1条文 1ファイルの可読化出力 (`articles/art_001_第一条.md`)
- 目次 (`index.md`) への条文件名（例: `第一条（目的）`）自動表示機能
- 附則のスマート集約 (`suppl_main.md` / `suppl_amendments.md`)
- 別表の分離維持 (`table_001_別表第一.md`) と様式・付録の集約機能 (`appdx_styles.md`)
- GFM パイプテーブルおよび HTML `<table>` の自動判定レンダリング
- LaTeX (`$ ... $`) 数式自動表記変換
