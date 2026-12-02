# Majsoul Agent · 雀魂 AI 学習アシスタント

**雀魂で助言を読み、理由を質問し、一手ごとの選択を理解する。**

雀魂ブラウザ版を直接分析する拡張機能です。ローカルで牌効率や危険の根拠を即座に計算し、4 大ネイティブ API プロトコル・16 種のプリセット対応 LLM で局面を解説したり、ローカル Mortal / Akagi エンジンと LLM 解説を組み合わせたりできます。対局中にワンクリックでモードを切り替え、分からない一手は何度でも質問して後から振り返れます。

> [!IMPORTANT]
> **🎉 v0.19.0 メジャーアップデート公開！** モデル接続・対局中操作・ローカルエンジン管理・アップデート体験を全面強化しました：
> - **4 大ネイティブ LLM プロトコル＋16 種プロバイダプリセット**：OpenAI Chat Completions・OpenAI Responses・Claude Messages・Google Gemini ネイティブ API を統一サポート。思考深度（低/中/高）、タイムアウト、参考価格・倍率、1 日の自動呼び出し予算上限、使用量ダッシュボードを搭載。
> - **フローティングカードでのワンクリックモード切替**：対局画面のまま「LLM」と「ローカルエンジン」を即座に切り替え可能。未設定時は該当タブへ直接案内します。
> - **ローカルモデル 3 ステップ統合管理＆トークン直接接続**：拡張設定画面内から直接 Mortal / Akagi の導入・起動・停止・切替が可能に。別ブラウザやシークレットウィンドウでも使える管理トークン貼り付け接続とポート競合（`#reused=1`）案内を追加し、対応する **Windows x64 実行パッケージ v0.19.0** も同時公開。
> - **SHA-256 検証＆自動ロールバック付きワンクリック更新スクリプト**：拡張パッケージに `update.cmd` / `update.sh` を同梱し、拡張 ID・API Key・履歴を保持したまま安全に上書き更新。独立した「版本与更新」画面と常設リロードボタンも追加しました。

[**v0.19.0 をダウンロード**](https://github.com/oreki-L/majsoul-ai-analysis-and-review-agent/releases/tag/v0.19.0) · [主な新機能](#v0190-メジャーアップデート概要) · [特徴](#majsoul-agent-の特徴) · [使い始める](#使い始める) · [Mortal 初心者ガイド](docs/guides/MORTAL_BEGINNER_GUIDE.md) · [ローカルモデル](#ローカルモデルの使い方) · [よくある質問](#よくある質問) · [ドキュメント](docs/README.md)

[简体中文](README.md) | [English](README.en.md) | **日本語**

| ライトモード | ダークモード |
| --- | --- |
| ![ライトモードの分析カード](docs/images/agent-floating-light-preview.png) | ![ダークモードの分析カード](docs/images/agent-floating-preview.png) |

分析カード右上のボタンでテーマを切り替えられます。画像は人工局面を使ったオフラインデモです。ダークモードの画像には模擬モデル応答を含みます。

## v0.19.0 メジャーアップデート概要

1. **4 大プロトコル統一ルーティング＆16 種プリセット**：OpenAI Chat Completions（`/chat/completions`）・OpenAI Responses（`/responses`）・Claude（`/v1/messages`）・Google Gemini ネイティブに対応。DeepSeek・Qwen・Doubao・Kimi・GLM・SiliconFlow・OpenAI・Gemini・Claude・OpenRouter・Ollama・LM Studio・Magpie・CC Switch などをワンクリック設定できます。
2. **思考深度・タイムアウト・参考価格・日次予算管理**：推論モデルの思考オン／オフと深度（低/中/高）、10〜180 秒のタイムアウト、参考価格の自動入力と倍率、1 日の自動分析予算上限（金額／トークン）を設定可能。使用量ダッシュボードも刷新しました。
3. **対局パネル内モード切替と接続復旧案内**：フローティング分析カードから直接「LLM ↔ ローカルエンジン」を切り替え可能。エンジン切替時は攻守助言を自動連動し、拡張再読み込み時の接続切れも分かりやすく案内します。
4. **ローカルモデル 3 ステップ統合管理＆WebUI 刷新**：初回承認後は拡張設定画面内で直接インストール・起動・停止・切替が可能。管理トークンのページ内貼り付け接続やポート再利用時の詳細ガイドを追加し、ペアとなる **Windows x64 実行パッケージ v0.19.0** を公開しました。
5. **検証付き上書き更新スクリプト＆独立更新画面**：`update.cmd`（Windows）／`update.sh`（macOS・Linux）が SHA-256 を検証して安全に上書き更新し、失敗時は自動ロールバックします。サイドバーから独立した更新ページを開き、常設リロードボタンや折りたたみ式リリースノートを利用できます。

## Majsoul Agent の特徴

- **小さく始め、必要に応じて拡張**：ローカル牌効率は API Key 不要で即利用可能。16 種プリセット×4 プロトコルで LLM を手軽に接続でき、必要になれば解凍・ダブルクリックのローカルエンジン実行パッケージを追加できます。通常利用に Node.js・Python・Rust・プロキシ・証明書は不要です。
- **対局中に即座にモード切替**：ローカル牌効率・純 LLM・ローカルエンジン・エンジン＋LLM 解説を使い分け、対局画面からワンクリックで切り替えられます。
- **エンジンの判断を先に、AI 解説を後に**：検証済み動作を先に表示し、LLM はエンジンの第一候補を改変できません。解説のみの再試行が可能で、追加質問でエンジンを再実行しません。
- **一手ごとに固定局面で連続質問**：分析カード内で何度でも質問でき、対局が進んでも後から出た牌を混ぜずに旧判断へ戻れます。保存済みの議論は再読み込み後も復元できます。
- **根拠を確認できる牌理と検討ツール**：シャンテン数・受け入れ・相手別の現物／スジ／壁をローカル計算し、LLM の読み取り専用ツールと共有。独立した「工具与历史」画面に NAGA 出力・公式 Mortal 検討・履歴整理・任意の記憶学習を集約しています。
- **呼び出しとコストを見える化**：手動・自動を分離し、巡目・間隔・局上限に加え日次コスト／トークン上限も制御可能。エンジン時間と LLM 使用量／推定費用を分離記録・エクスポートできます。
- **クロスブラウザ＆安全な上書き更新＆権限分離**：Chromium 系ブラウザと Firefox 128+ 専用パッケージを提供し、検証付き更新スクリプトを同梱。独立 Collector とチャット連携版は厳密に分離されています。

### 測定結果と範囲

純粋な LLM のリアルタイム分析 **v0.16.18** は現在局面の確認カード、相手別の捨牌比較、出力形式のローカル修復を追加しました。同一牌譜の 51 判断点で実験設定は 51/51 を出力し、独立盲検評価は 41/51（80.39%）でした。限定的なサンプルであり、一般的な実戦成績は示しません。

**プロンプト v20／事実カード v15 は固定 76 件すべてを出力し、盲評と 1 件の独立再評価の結果は 75/76 合格でした。内訳は自動解説 64/64、守備の追加質問 11/12 です。** 確認された重大な誤り 1 件は守備の追加質問で発生し、初回出力は 72/76 でした。

評価の方法・範囲・制限は [v20 実測レポート](docs/TEACHING_FACTS_V20_LIVE_20261124.md) を参照してください。結果は実戦棋力や勝率を示すものではありません。

### 一手について、納得するまで質問する

> 「なぜ九萬を切るのですか？」
>
> 「代わりに二筒を切ると、どの受け入れを失いますか？」
>
> 「上家がリーチしています。ここでの押し引きは？」
>
> 「先ほど安全牌と言ったのは、具体的にどの牌ですか？」

回答には **当時の手牌・公開情報・元の助言・その議論の問答** を使います。**その場で分析 → 判断について質問 → 履歴で振り返る → 議論を続ける**、という学習の流れが中心です。

## ダウンロード

現在のリリース：**v0.19.0（メジャーアップデート）**。初めて使う場合は、チャット連携を含まない標準版 Agent を推奨します。

本版では管理 WebUI 刷新・トークン直接接続対応を含む **Windows x64 ローカルモデル実行パッケージ v0.19.0** も同時公開しています。Firefox 128+ 実機での対局検証、全対局のチャット送信と実際の Feishu グループ連携は未検証です。

| パッケージ | 用途 |
| --- | --- |
| [**標準版 Agent 拡張（Chromium）**](https://github.com/oreki-L/majsoul-ai-analysis-and-review-agent/releases/download/v0.19.0/majsoul-ai-analysis-and-review-agent-0.19.0.zip) | Chrome・Edge・Brave・Vivaldi・Opera・Arc 向けの推奨入口。多プロトコル LLM・ローカルモデル統合管理・モード切替・追加質問・検討ツール・更新スクリプト同梱 |
| [標準版 Agent 拡張（Firefox 128+）](https://github.com/oreki-L/majsoul-ai-analysis-and-review-agent/releases/download/v0.19.0/majsoul-ai-analysis-and-review-agent-firefox-0.19.0.zip) | Firefox 128+ デスクトップ専用ビルド（`background.scripts` と固有 `gecko.id` 同梱） |
| [任意のチャット連携版 Agent（Chromium）](https://github.com/oreki-L/majsoul-ai-analysis-and-review-agent/releases/download/v0.19.0/majsoul-agent-chat-0.19.0.zip) / [Firefox 128+](https://github.com/oreki-L/majsoul-ai-analysis-and-review-agent/releases/download/v0.19.0/majsoul-agent-chat-firefox-0.19.0.zip) | 手動の要約共有と全対局の結果通知に対応する別ビルド。Feishu グループ Bot と署名付き HTTPS Webhook に対応（既定で無効）。[ガイド](docs/guides/CHAT_INTEGRATIONS.md) |
| [**任意のローカルモデル実行パッケージ · Windows x64（v0.19.0）**](https://github.com/oreki-L/majsoul-ai-analysis-and-review-agent/releases/download/v0.19.0/majsoul-model-manager-windows-x64-0.19.0.zip) | 本機で Mortal / Akagi を使う場合に取得。管理用 Node 同梱、新 WebUI・トークン直接接続対応 |
| [独立 Collector（Chromium）](https://github.com/oreki-L/majsoul-ai-analysis-and-review-agent/releases/download/v0.19.0/majsoul-collector-0.19.0.zip) / [Firefox 128+](https://github.com/oreki-L/majsoul-ai-analysis-and-review-agent/releases/download/v0.19.0/majsoul-collector-firefox-0.19.0.zip) | AI 分析や外部更新確認を行わず、収集・表示・エクスポートだけを利用 |
| [ソースパッケージ](https://github.com/oreki-L/majsoul-ai-analysis-and-review-agent/releases/download/v0.19.0/majsoul-ai-analysis-and-review-agent-source-0.19.0.zip) | 開発・ビルド・オフライン検討 |

[全リリースファイルと SHA-256 チェックサム](https://github.com/oreki-L/majsoul-ai-analysis-and-review-agent/releases/tag/v0.19.0)。拡張にはモデルの重みを含みません。同じブラウザプロファイルではいずれか一つだけ有効にしてください。

## 使い始める

Chromium 系ブラウザ（Chrome・Edge・Brave・Vivaldi・Opera・Arc）または Firefox 128+ で [雀魂ブラウザ版](https://game.maj-soul.com/) を開きます。対応先は `game.maj-soul.com` のみ、**拡張 UI は簡体字中国語**です。

### 1. 拡張をインストール

1. **標準版 Agent 拡張**を恒久的なフォルダへ展開し、拡張管理画面（`chrome://extensions` 等）でデベロッパーモードを有効にして `manifest.json` を直接含むフォルダを読み込みます（Firefox 128+ は `*-firefox-*.zip` を `about:debugging#/runtime/this-firefox` から一時読み込み）。
2. 雀魂ページを再読み込みしてから対局に入ります。
3. **安全な上書きアップデート（推奨）**：ブラウザが読み込み中の**元の拡張フォルダ**で `update.cmd`（macOS / Linux は `update.sh`）を実行すると、SHA-256 検証付きで安全に更新・ロールバック保護され、設定画面の「重载扩展」ですぐ反映されます。古い拡張の削除やフォルダ移動は行わないでください。

### 2. API Key なしでローカル分析を試す

1. 牌局获取器で自分の座席と完全収集を確認し、「调用模型」は無効のまま「手牌建议」を有効にします。
2. 「分析当前局面」を押すと、シャンテン数・受け入れ比較・危険の根拠を無料で確認できます。

### 通常利用：AI 分析と追加質問

1. 分析カードの「模型配置」から「模型管理」を開き、「手动连接自备服务」で **服务商** プリセット（16 種、4 プロトコル対応）を選んで API Key とモデル名を入力します。
2. 必要に応じて「高级设置与费用估算」で思考深度・タイムアウト・参考価格・日次予算を設定し、「测试连接」で確認後に「保存设置」を押します。
3. 対局画面で「调用模型」を有効にして「分析当前局面」を押し、そのまま追加質問できます。詳細は [モデル設定](docs/guides/MODEL_CONFIGURATION.md) を参照してください。

### ローカルモデルの使い方

1. 上記 **Windows x64 ローカルモデル実行パッケージ（v0.19.0）** を展開し、`start.cmd` をダブルクリックしてウィンドウを開いたままにします。
2. 拡張設定の「本地麻将模型」で「连接并管理模型」を押して承認すると、**拡張設定画面内で直接**モデルの導入・起動・停止・切替ができます。別ブラウザ等では「直接粘贴终端管理 Token」からターミナル出力のトークンを貼り付けて直接接続できます。
3. LLM 解説を併用する場合は、先に「模型管理」で LLM を保存したうえで「用大模型讲解引擎建议」を有効にします。対局画面ではフローティングカードから LLM／ローカルエンジンを即座に切り替えられます。

| 選べるモデル | 対象範囲と特徴 |
| --- | --- |
| [Yuchen1457/mortal-582500](https://huggingface.co/Yuchen1457/mortal-582500) | **おすすめ入門**、コミュニティ Mortal v4、四人半荘（約 124.7 MiB） |
| [VoidShine/mortal-298k](https://huggingface.co/VoidShine/mortal-298k) | コミュニティ Mortal v4、四人半荘（作者は段位戦非推奨） |
| Akagi v3 Native | 実験的、四人半荘。約 2.64 MB の重みと独立 Rust CPU 環境（Python / PyTorch 不要） |
| Akagi v2 付属の旧・弱 Mortal サンプル | 既存の導入・回帰確認用 |

資産は `%LOCALAPPDATA%\MajsoulAgent\models` に保存され、新版展開後も検証済み資産を再利用できます。[モデル管理](docs/guides/MODEL_MANAGER.md) · [エンジンと LLM 解説](docs/guides/MJAI.md) · [コミュニティ v4](docs/guides/MORTAL_V4.md)

## その他の機能

| 機能 | できること |
| --- | --- |
| 移動・折りたたみ可能な分析カード＆モード切替 | 明暗テーマ・幅切替・LLM／ローカルエンジンの即時切替に対応 |
| 独立「工具与历史」ページ | 履歴再開・テーマ整理・精算記録・NAGA 出力・公式 Mortal 検討を集約 |
| 手牌位置ヒント | 手動調整後、手牌領域に推奨牌と危険ヒントを表示 |
| 使用量ダッシュボード＆予算上限 | エンジン時間と LLM トークン／費用を分離記録、参考価格・日次上限・出力に対応 |
| 任意の記憶学習・NAGA 出力・独立 Collector | 本人の実戦傾向学習（既定無効）、NAGA 変換プレビュー、AI 非搭載の軽量取得器 |

## よくある質問

**導入後に対局データが出ない？** `game.maj-soul.com` で拡張が有効か確認し、導入後にゲームを再読み込みしてください。

**どの LLM API が使えますか？** OpenAI Chat Completions・OpenAI Responses・Claude Messages・Google Gemini ネイティブの 4 プロトコルと 16 種プリセットに対応します。function tools 対応が必要で、「测试连接」で事前確認できます。

**アップデートで設定や履歴は消えますか？** 元の拡張フォルダを削除・移動せず、`update.cmd`／`update.sh`（または手動上書き）後に「重载扩展」を押せばすべて保持されます。

**他サーバーやデスクトップ版は？** Chromium 系と Firefox 128+（専用ビルド）に対応しています。Safari・Steam デスクトップ版・他地域ドメインは未対応です。

## データと現在の対応範囲

局面分析の入力は自分の手牌・公開情報・その時点までの収集済み履歴に限定し、API Key・議論・使用量はローカル保存で中継サーバーやテレメトリーはありません。[データと権限](SECURITY.md)

本拡張は学習支援専用であり、自動打牌は行いません。検証範囲と未検証項目（Hugging Face オンライン完全導入・実ブラウザ全対局・再接続復旧・実戦棋力など）は [検証一覧](VALIDATION.md) を参照してください。

## 開発とドキュメント

```sh
npm ci
npm run check
npm test
npm run build
```

[ドキュメント](docs/README.md) · [機能と実装の確認](docs/development/FEATURE_AUDIT.md) · [アーキテクチャ](ARCHITECTURE.md) · [モジュール分離](docs/development/DECOUPLING.md) · [コントリビューション](CONTRIBUTING.md) · [変更履歴](CHANGELOG.md) · [参考資料](docs/REFERENCES.md)

補足ドキュメントは簡体字中国語です。コードとオリジナル SVG 牌面 37 枚は [MIT ライセンス](LICENSE) です。[第三者告知](THIRD_PARTY_NOTICES.md) · [ライセンス出典](licenses/SOURCES.md)
