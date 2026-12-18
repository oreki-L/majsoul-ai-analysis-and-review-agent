# Majsoul Agent · 雀魂 AI 学習アシスタント

**雀魂で助言を読み、理由を質問し、一手ごとの選択を理解する。**

雀魂ブラウザ版を直接分析する拡張機能です。ローカルで牌効率や危険の根拠を即座に計算し、4 大ネイティブ API プロトコル・16 種のプリセット対応 LLM で局面を解説したり、ローカル Mortal / Akagi エンジンと LLM 解説を組み合わせたりできます。対局中にワンクリックでモードを切り替え、分からない一手は何度でも質問して後から振り返れます。

> [!IMPORTANT]
> **🚀 v1.0.0 メジャーリリース公開！** 四麻＋三麻ローカルエンジン陣容・フローティング分析カード全面刷新・リアルタイム残高＆5次元使用量ダッシュボードを搭載：
> - **🔥 雀魂対応 Mortal-S42 ONNX（PyTorch 不要）＋三麻ローカルエンジン初対応**：既定おすすめ **Mortal-S42 ONNX**（41.6 MiB、ONNX Runtime で PyTorch 不要）に加え、**Akagi v3 Native 三麻版**（2.1 MiB・Python 不要・北抜き対応）と **Hakugin V8 三麻牌譜検討専用**（Replay-Only）を新搭載。**Windows x64 実行パッケージ v1.0.0** も同時公開。
> - **✨ フローティング分析カードの全面進化**：FluffyStuff 調の鮮明な新 SVG 牌 37 種、「自動・LLM・ローカルモデル」3 独立スイッチ（自動分析既定オン・間隔無制限・純ローカルエンジン制限免除）、**同列の代替打牌＆クリック理由表示**、自由リサイズ＆ウィンドウ連動、牌局内履歴インライン化を実現。
> - **📊 使用量／残高リング＆半荘／東風戦ごとの 5 次元使用量グラフ**：パネルの使用量リングにカーソルを合わせると日次予算進捗と残高を確認でき、「分析设置」内のカードから日次予算・残高アラートを即編集可能。設定画面に「整場（東風戦／南風戦）」集計を追加。
> - **⚡ ストレスフリーなローカル接続＆未保存ガード**：起動 7 秒待機＋インライン再試行、ローカルモデル設定の不要な保存ボタン非表示＆解説スイッチ自動保存、LLM 設定の離脱確認ガードを追加。

[**v1.0.0 をダウンロード**](https://github.com/oreki-L/majsoul-ai-analysis-and-review-agent/releases/tag/v1.0.0) · [主な新機能](#v100-メジャーアップデート概要) · [特徴](#majsoul-agent-の特徴) · [使い始める](#使い始める) · [Mortal 初心者ガイド](docs/guides/MORTAL_BEGINNER_GUIDE.md) · [ローカルモデル](#ローカルモデルの使い方) · [よくある質問](#よくある質問) · [ドキュメント](docs/README.md)

[简体中文](README.md) | [English](README.en.md) | **日本語**

| ライトモード | ダークモード |
| --- | --- |
| ![ライトモードの分析カード](docs/images/agent-floating-light-preview.png) | ![ダークモードの分析カード](docs/images/agent-floating-preview.png) |

分析カード右上のボタンでテーマを切り替えられます。画像は人工局面を使ったオフラインデモです。ダークモードの画像には模擬モデル応答を含みます。

## v1.0.0 メジャーアップデート概要

1. **四麻＋三麻ローカルエンジン陣容（ONNX・PyTorch 不要）**：雀魂高段位＋天鳳対応の **Mortal-S42 ONNX**（41.6 MiB・PyTorch 不要）を既定推奨に追加。さらに三麻向け **Akagi v3 Native 三麻版**（2.1 MiB・Rust ネイティブ・北抜き対応）と **Hakugin V8 三麻牌譜検討専用**（Replay-Only）を初搭載し、**Windows x64 実行パッケージ v1.0.0** を同時公開しました。
2. **フローティング分析カードの全面刷新**：FluffyStuff 調の新 SVG 牌 37 種、「自動・调用模型・本地模型(mortal)」3 独立スイッチ（自動既定オン・純ローカルエンジン制限免除）、推奨打牌の横に並ぶ代替打牌クリック理由表示、自由リサイズ＆ウィンドウ追従、副露を隠さないコンパクト高さ、インラインの LLM モデル切替と対局履歴を実装しました。
3. **使用量／残高リング・パネル内予算編集＆5 次元使用量ダッシュボード**：対局パネルの使用量リングにホバーして予算進捗・残高を確認し、「分析设置」内の予算カードから日次予算・残高アラートを直接編集可能。設定画面では「按次／整場（東風・南風）／24時間／7日／30日」の 5 次元グラフと自動参考価格表示に対応しました。
4. **ローカル接続の安定化＆設定 UX 改善**：`start.cmd` 起動直後の 7 秒待機＋インライン再試行、ローカルモデル設定の不要な保存ボタン整理＆解説トグル自動保存、LLM 設定の `beforeunload` 未保存離脱警告を追加しました。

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

現在のリリース：**v1.0.0**（メジャーリリース）。初めて使う場合は、チャット連携を含まない標準版 Agent を推奨します。

本版では Mortal-S42 ONNX（PyTorch 不要）・Akagi v3 三麻・Hakugin V8 三麻検討専用を含む **Windows x64 ローカルモデル実行パッケージ v1.0.0** も同時公開しています。Firefox 128+ 実機での対局検証、全対局のチャット送信と実際の Feishu グループ連携は未検証です。

| パッケージ | 用途 |
| --- | --- |
| [**標準版 Agent 拡張（Chromium）**](https://github.com/oreki-L/majsoul-ai-analysis-and-review-agent/releases/download/v1.0.0/majsoul-ai-analysis-and-review-agent-1.0.0.zip) | Chrome・Edge・Brave・Vivaldi・Opera・Arc 向けの推奨入口。多プロトコル LLM・四麻/三麻ローカルモデル管理・リサイズ対応カード・代替打牌理由・残高＆予算管理・更新スクリプト同梱 |
| [標準版 Agent 拡張（Firefox 128+）](https://github.com/oreki-L/majsoul-ai-analysis-and-review-agent/releases/download/v1.0.0/majsoul-ai-analysis-and-review-agent-firefox-1.0.0.zip) | Firefox 128+ デスクトップ専用ビルド（`background.scripts` と固有 `gecko.id` 同梱） |
| [任意のチャット連携版 Agent（Chromium）](https://github.com/oreki-L/majsoul-ai-analysis-and-review-agent/releases/download/v1.0.0/majsoul-agent-chat-1.0.0.zip) / [Firefox 128+](https://github.com/oreki-L/majsoul-ai-analysis-and-review-agent/releases/download/v1.0.0/majsoul-agent-chat-firefox-1.0.0.zip) | 手動の要約共有と全対局の結果通知に対応する別ビルド。Feishu グループ Bot と署名付き HTTPS Webhook に対応（既定で無効）。[ガイド](docs/guides/CHAT_INTEGRATIONS.md) |
| [**任意のローカルモデル実行パッケージ · Windows x64（v1.0.0）**](https://github.com/oreki-L/majsoul-ai-analysis-and-review-agent/releases/download/v1.0.0/majsoul-model-manager-windows-x64-1.0.0.zip) | 本機で Mortal-S42 ONNX / PyTorch・Akagi v3（四麻/三麻）・Hakugin V8 三麻検討を使う場合に取得。管理用 Node 同梱 |
| [独立 Collector（Chromium）](https://github.com/oreki-L/majsoul-ai-analysis-and-review-agent/releases/download/v1.0.0/majsoul-collector-1.0.0.zip) / [Firefox 128+](https://github.com/oreki-L/majsoul-ai-analysis-and-review-agent/releases/download/v1.0.0/majsoul-collector-firefox-1.0.0.zip) | AI 分析や外部更新確認を行わず、収集・表示・エクスポートだけを利用 |
| [ソースパッケージ](https://github.com/oreki-L/majsoul-ai-analysis-and-review-agent/releases/download/v1.0.0/majsoul-ai-analysis-and-review-agent-source-1.0.0.zip) | 開発・ビルド・オフライン検討 |

[全リリースファイルと SHA-256 チェックサム](https://github.com/oreki-L/majsoul-ai-analysis-and-review-agent/releases/tag/v1.0.0)。拡張にはモデルの重みを含みません。同じブラウザプロファイルではいずれか一つだけ有効にしてください。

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

1. 上記 **Windows x64 ローカルモデル実行パッケージ（v1.0.0）** を展開し、`start.cmd` をダブルクリックしてウィンドウを開いたままにします。
2. 拡張設定の「本地麻将模型」で「连接并管理模型」を押して承認すると、**拡張設定画面内で直接**モデルの導入・起動・停止・切替ができ、起動と同時に自動保存・有効化されます。別ブラウザ等では「直接粘贴终端管理 Token」からターミナル出力のトークンを貼り付けて直接接続できます。
3. LLM 解説を併用する場合は、先に「模型管理」で LLM を保存したうえで「用大模型讲解引擎建议」をオン（自動保存）にするか、対局パネルで「调用模型」と「本地模型(mortal)」の両方をオンにします。

| 選べるモデル | 対象範囲と特徴 |
| --- | --- |
| [**Mortal-S42 ONNX**](https://huggingface.co/xzhe121/Mortal-S42-onnx) | **既定おすすめ**、四人半荘（雀魂＋天鳳対応・41.6 MiB）、ONNX Runtime で **PyTorch 不要** |
| [Mortal-S42 PyTorch](https://huggingface.co/haor/Mortal-S42) | 四人半荘・PyTorch 原版（41.6 MiB）、Yuchen と Python 環境を共有 |
| [Yuchen1457/mortal-582500](https://huggingface.co/Yuchen1457/mortal-582500) | コミュニティ Mortal v4、四人半荘（124.7 MiB） |
| [Akagi v3 Native（四麻）](https://github.com/shinkuan/Akagi) | 四人半荘・2.5 MiB、Rust ネイティブ CPU 推論（Python / PyTorch 不要） |
| [Akagi v3 Native（三麻）](https://github.com/shinkuan/Akagi) | **三人麻雀（三麻）**・2.1 MiB、Rust ネイティブ CPU 推論（Python 不要・北抜き対応） |
| Hakugin V8（三麻牌譜検討専用） | **三麻牌譜検討専用**（24.8M パラメータ・95.2 MiB）、リアルタイム対局厳禁（Replay-Only・CC-BY-NC-SA 4.0） |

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
