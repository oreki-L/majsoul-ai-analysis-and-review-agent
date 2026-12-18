# Majsoul Agent · A Mahjong Soul AI learning assistant

**Get advice in Mahjong Soul, compare alternatives, ask why, and truly understand every move.**

An open-source, free browser extension for the Mahjong Soul web client: compute tile efficiency and danger evidence locally with zero setup, connect major LLMs across **4 native API protocols & 16 provider presets** for deep explanations and multi-turn Q&A, or pair with the portable local runtime to run **Mortal-S42 ONNX (no PyTorch)** and **4-player / 3-player (Sanma) local riichi engines** for free.

> [!IMPORTANT]
> **🚀 Landmark Major Release v1.0.0 is here!** A full 4-player + 3-player local engine lineup, reimagined floating analysis card, live balance/budget controls, and 5-dimension usage analytics:
> - **🔥 Mortal-S42 ONNX (No PyTorch) + First 3-Player (Sanma) Local Engines**: Ships **Mortal-S42 ONNX** (41.6 MiB, Mahjong Soul + Tenhou adapted, ONNX Runtime with no PyTorch needed) as the default recommendation, plus **Akagi v3 Native 3p** (2.1 MiB Rust CPU, kita support) and **Hakugin V8 3p Replay-Only** (24.8M params, strictly replay-only); paired with **Windows x64 Local Model Runtime v1.0.0**.
> - **✨ Reimagined Floating Analysis Card**: Crisp new **37 FluffyStuff-style SVG tiles**; one-row **Auto · LLM · Local Model (Mortal)** toggles for 4 flexible modes (auto-analysis on by default, unlimited interval with built-in debounce, pure local Mortal completely exempt from rate limits); **inline clickable alternative discard tiles with reasons**, resizable & window-adaptive floating card, compact non-blocking height, inline LLM model switcher, and inline Match History.
> - **📊 Live Usage/Balance Ring + 5-Dimension Usage Dashboard**: Hover the in-game usage ring to inspect daily budget progress and live credit balances (DeepSeek / Kimi / SiliconFlow / OpenRouter), and edit daily cost/token caps or low-balance alerts directly in the panel's Analysis Settings; new **Per-Match (East/South)** dimension alongside per-run / 24h / 7d / 30d visual charts and auto reference pricing.
> - **⚡ Effortless Local Engine Setup & Unsaved Guard**: 7-second startup tolerance + inline Retry button; Local Models settings hides redundant Save buttons and auto-saves the LLM-explanation toggle; LLM settings adds `beforeunload` protection against accidental unsaved exits.

[**Download v1.0.0**](https://github.com/oreki-L/majsoul-ai-analysis-and-review-agent/releases/tag/v1.0.0) · [What's New](#major-update-highlights-v100) · [Highlights](#why-choose-majsoul-agent) · [Quick start](#quick-start) · [Mortal Beginner Guide](docs/guides/MORTAL_BEGINNER_GUIDE.md) · [Local models](#using-local-models) · [FAQ](#faq) · [Documentation](docs/README.md)

[简体中文](README.md) | **English** | [日本語](README.ja.md)

| Light mode | Dark mode |
| --- | --- |
| ![Floating analysis card in light mode](docs/images/agent-floating-light-preview.png) | ![Floating analysis card in dark mode](docs/images/agent-floating-preview.png) |

Switch themes with the button at the top right of the analysis card. These are offline demonstrations with synthetic positions; the dark-mode image includes a simulated model response.

## Major Update Highlights (v1.0.0)

1. **Next-Gen 4-Player & 3-Player (Sanma) Local Engine Matrix (ONNX, No PyTorch)**:
   - **Mortal-S42 ONNX (Default Recommendation)**: Mahjong Soul high-rank + Tenhou adapted Mortal v4 weights at just **41.6 MiB** running on ONNX Runtime—no PyTorch download required; PyTorch `Mortal-S42` and community `Yuchen1457/mortal-582500` remain available.
   - **First 3-Player (Sanma) Local Engines**: Introduces **Akagi v3 Native (3p)** (2.1 MiB Rust native CPU, no Python, kita support) and **Hakugin V8 (3p Replay-Only)** (24.8M params, strictly for replay review, never live games).
   - Paired with **Windows x64 Local Model Runtime v1.0.0** and direct links to upstream Hugging Face / Mortal / Akagi community pages.
2. **Reimagined In-Game Floating Analysis Experience**:
   - **37 New FluffyStuff-Style SVG Tiles**: Clean, crisp faces with subtle haku framing across light and dark themes.
   - **One-Row Independent Switches (`Auto · LLM · Local Model`)**: Freely combine pure local rules, pure LLM, pure local engine, or local engine + LLM coaching; auto-analysis defaults on with unlimited interval (debounced & deduplicated), and **pure local Mortal is exempt from turn/interval/round rate limits**.
   - **Inline Alternative Discards + Clickable Reasons & Concise Evidence**: Smaller alternative discard tiles sit right beside the recommended discard—click any to inspect its reasoning; boilerplate disclaimers are stripped; folding collapses only explanation text; early discards keep prior analyses running to completion.
   - **Free Resize, Auto-Scale & Compact Height**: Drag borders freely or toggle window auto-scaling; compact default height avoids covering bottom-right melds; segmented `Live | Replay` toggle, riichi indicator lights, inline LLM model switcher, flattened Tools & History, and inline Match History.
3. **Live Usage/Balance Ring, In-Panel Budget Controls & 5-Dimension Usage Dashboard**:
   - Hover the floating panel usage/balance ring to view daily budget progress, session/round usage, and live remaining credit (DeepSeek / Kimi / SiliconFlow / OpenRouter); expand the panel's **Analysis Settings → Rate & Budget Limits** card to edit daily cost/token caps or low-balance alerts inline.
   - Settings expands the visual Usage Dashboard by default with a new **Per-Match (East/South)** view alongside per-run / 24h / 7d / 30d charts, token composition bars, auto reference pricing, and fallback cost estimation.
4. **Smoother Local Setup & Zero-Friction Settings**:
   - Built-in ~7s startup wait + inline **Retry** button when connecting after launching `start.cmd`; Local Models hides redundant Save controls and auto-saves the LLM-explanation toggle; LLM settings adds `beforeunload` protection for unsaved edits.

## Why choose Majsoul Agent

- **Start small, scale on demand**: Local tile-efficiency analysis works out of the box with no API key; connect cloud or local LLMs via 16 presets across 4 native protocols; add local Mortal / Akagi engines later via a portable runtime package. No Node.js, Python, Rust, proxy, certificate, or browser remote-debugging setup required for normal use.
- **Instant mode switching**: Run local efficiency alone, pure LLM, local engine, or engine + LLM coaching—and switch between LLM and local engine right inside the floating card.
- **See the engine action before the explanation**: Validated engine actions appear first, followed by LLM commentary that cannot rewrite the engine's top choice. Retry failed explanations separately; follow-ups never rerun the engine.
- **Keep discussing each frozen decision**: Ask multi-turn questions inside the analysis card while earlier exchanges stay bound to that decision. Revisit older decisions after the hand moves on without leaking later tiles; saved discussions restore after refresh.
- **Inspectable evidence & dedicated review tools**: Local calculations compute shanten, candidate discard acceptance, and per-opponent genbutsu / suji / wall evidence for both you and read-only LLM tools. A dedicated Tools & History sub-page houses game history, topic summaries, NAGA export, Official Mortal review, and optional full-match memory learning.
- **Transparent usage & cost controls**: Separate manual and opt-in automatic calls, enforce turn/interval/round limits plus daily cost/token caps, and track engine latency and LLM usage/estimated cost separately with JSON export.
- **Cross-browser, safe in-place updates & strict isolation**: Supports Chromium browsers (Chrome, Edge, Brave, Vivaldi, Opera, Arc) and Firefox 128+, bundles verified rollback-capable updater scripts, and keeps the standalone Collector and optional Chat build strictly isolated.

### Measured results and scope

Version **v0.16.18** adds current-state facts, per-opponent discard comparisons and local format recovery for live pure-LLM analysis. On 51 decisions from one game record, the experimental configuration `XF-current-facts-comparison` delivered 51/51 and passed 41/51 (80.39%) independent blind reviews. This limited sample does not establish general playing strength.

**Prompt v20 / fact card v15 delivered all 76 frozen cases; blind review and one independent re-review passed 75/76: 64/64 automatic teaching and 11/12 defensive follow-ups.** The one confirmed major error occurred in a defensive follow-up; 72/76 were delivered on the first response.

The replay used development cases, cached Mortal actions and real LLM answers; it did not rerun the engine or validate full live games. See the [v20 report](docs/TEACHING_FACTS_V20_LIVE_20261124.md) for the review, scope and limitations. These results do not establish playing strength or win rate.

### Understand a hand through follow-up questions

For example, ask within the same decision's discussion:

> “Why discard the nine of characters?”
>
> “What effective tiles would I lose by discarding the two of circles instead?”
>
> “The player before me has declared riichi. How should I balance attack and defense?”
>
> “Which exact tiles did you mean by safe tiles?”

Answers use **the hand and public table at that decision, the original recommendation and exchanges in that discussion**. Reopen the decision from history to continue. These are example questions; answers depend on your configured model.

**Analyze → ask about the decision → revisit history → continue the discussion** is the core learning workflow. Discussions are stored locally, within capacity limits.

## Downloads

Current release: **v1.0.0** (Major Release). Start with the standard Agent, which does not include the chat module.

This release also ships the paired **Windows x64 Local Model Runtime v1.0.0** (featuring Mortal-S42 ONNX without PyTorch, Akagi v3 3p Native, and Hakugin V8 3p Replay-Only). Live Firefox 128+ sessions, full-match chat delivery, and real Feishu group integration remain untested.

| Package | Who it is for |
| --- | --- |
| [**Standard Agent extension (Chromium)**](https://github.com/oreki-L/majsoul-ai-analysis-and-review-agent/releases/download/v1.0.0/majsoul-ai-analysis-and-review-agent-1.0.0.zip) | Recommended for Chrome, Edge, Brave, Vivaldi, Opera and Arc: multi-protocol LLM, 4p/3p local engine manager, resizable floating card, inline alternatives, balance/budget controls, review tools, verified in-place updater and settings |
| [Standard Agent extension (Firefox 128+)](https://github.com/oreki-L/majsoul-ai-analysis-and-review-agent/releases/download/v1.0.0/majsoul-ai-analysis-and-review-agent-firefox-1.0.0.zip) | Dedicated Firefox 128+ package (`background.scripts` Event Page and `browser_specific_settings.gecko`) |
| [Optional Agent with Chat (Chromium)](https://github.com/oreki-L/majsoul-ai-analysis-and-review-agent/releases/download/v1.0.0/majsoul-agent-chat-1.0.0.zip) / [Firefox 128+](https://github.com/oreki-L/majsoul-ai-analysis-and-review-agent/releases/download/v1.0.0/majsoul-agent-chat-firefox-1.0.0.zip) | Alternative build with manual summaries and full-match notifications for Feishu group bots and signed HTTPS webhooks. Sending is off by default. [Guide](docs/guides/CHAT_INTEGRATIONS.md) |
| [**Optional local model runtime · Windows x64 (v1.0.0)**](https://github.com/oreki-L/majsoul-ai-analysis-and-review-agent/releases/download/v1.0.0/majsoul-model-manager-windows-x64-1.0.0.zip) | Download when you want local Mortal-S42 ONNX / PyTorch, Akagi v3 (4p/3p), or Hakugin V8 3p Replay-Only; includes bundled Node |
| [Standalone Collector (Chromium)](https://github.com/oreki-L/majsoul-ai-analysis-and-review-agent/releases/download/v1.0.0/majsoul-collector-1.0.0.zip) / [Firefox 128+](https://github.com/oreki-L/majsoul-ai-analysis-and-review-agent/releases/download/v1.0.0/majsoul-collector-firefox-1.0.0.zip) | Collection, display and export without AI analysis or external update-check network access |
| [Source package](https://github.com/oreki-L/majsoul-ai-analysis-and-review-agent/releases/download/v1.0.0/majsoul-ai-analysis-and-review-agent-source-1.0.0.zip) | Development, builds and offline review |

[All release files and SHA-256 checksums](https://github.com/oreki-L/majsoul-ai-analysis-and-review-agent/releases/tag/v1.0.0). Extension packages contain no model weights. Enable only one extension build per browser profile.

## Quick start

Use a Chromium browser (Chrome, Edge, Brave, Vivaldi, Opera, Arc) or Firefox 128+ and open [Mahjong Soul](https://game.maj-soul.com/). Only `game.maj-soul.com` is currently adapted. **The extension UI is Simplified Chinese**; the steps below retain its actual button labels.

### 1. Install the extension

**Chromium browsers**:

1. Download and extract the **Standard Agent extension** above to a permanent folder (keep the folder after installation; moving or deleting it breaks the extension).
2. Open `chrome://extensions` (or `edge://extensions`, etc.), enable **Developer mode**, choose **Load unpacked**, and select the folder directly containing `manifest.json`.
3. Refresh Mahjong Soul before entering a game so collection starts before the game connection is established.

**Firefox 128+**:

1. Extract the `*-firefox-*.zip` package, open `about:debugging#/runtime/this-firefox`, click **Load Temporary Add-on...**, and pick `manifest.json`.
2. Refresh Mahjong Soul before entering a game.

**In-extension updates & safe in-place upgrades**:

- Click **检查更新** in the settings sidebar (or the floating card header) to open the standalone Updates page.
- **Recommended automatic in-place upgrade**: Open the **original extension folder currently loaded by your browser** and double-click `update.cmd` (or run `update.sh` on macOS/Linux). It downloads the matching asset, verifies SHA-256, updates files in place with automatic rollback on failure, and keeps your extension ID, keys, and history intact. Then click **重载扩展** in Settings. Do **not** remove the old extension or move the folder first.

### 2. Try local analysis without an API key

1. Confirm your seat in the game collector and wait for a complete round start and hand to be collected. Open it with “牌局获取器” at the bottom of the analysis card if needed.
2. Leave “调用模型” off and enable “手牌建议”; enable “危险牌提示” too if desired.
3. Under “全局分析”, click “分析当前局面”. Expand the evidence to see shanten, effective-tile comparisons for candidate discards and danger evidence.

**Seeing the local tile-efficiency calculation completes your first use.** This path makes no model requests and incurs no API charges. Local efficiency comparisons do not provide a complete attack/defense judgment.

### Standard use: AI analysis and follow-up questions

After installation and local analysis, configure your own model service:

1. Click “模型配置” on the card to open “模型管理”.
2. Expand “手动连接自备服务”, choose a **服务商** preset (16 presets including DeepSeek, Qwen, Doubao, Kimi, GLM, OpenAI, Gemini, Claude, OpenRouter, Ollama, LM Studio; or choose custom and pick one of the 4 native protocols), and enter your API Key and model ID (or pick from quick chips / “获取列表”).
3. Optionally open “高级设置与费用估算” to configure thinking effort, request timeout, reference pricing / multiplier, and daily automatic-call budget caps. Use “测试连接” to verify connectivity and function-tool support.
4. Click “保存设置” and grant browser access to the endpoint.
5. Back in the game, enable “调用模型” and desired analysis toggles, then click “分析当前局面” and ask follow-up questions directly in the card.

Multiple named profiles are supported; see [model configuration](docs/guides/MODEL_CONFIGURATION.md).

### Using local models

Install the optional runtime when you want Mortal / Akagi. **Extract it, double-click `start.cmd`, and manage models directly inside Extension Settings—no Node.js, Python or Rust setup required.** The portable package currently targets Windows x64.

1. Download and extract **Optional local model runtime · Windows x64 (v1.0.0)** to a writable folder, then double-click `start.cmd` and keep the console open.
2. In extension “模型设置 → 本地麻将模型” (or the right-rail beginner card), click “连接并管理模型” and approve access. You can then install, start, stop, and switch models directly in Extension Settings—starting a model auto-saves and enables it immediately.
   - For cross-browser or incognito profiles, expand “直接粘贴终端管理 Token” and paste the `Management bearer token` printed in the `start.cmd` window for immediate in-page takeover.
3. For engine actions alone, play directly. For LLM explanations, save an LLM profile under “模型管理” first, then flip “用大模型讲解引擎建议” (auto-saved) or check both “调用模型” and “本地模型(mortal)” in-game.
4. Back in the game, pure local Mortal runs free with zero turn/interval/round throttling.

| Optional model | Scope and characteristics |
| --- | --- |
| [**Mortal-S42 ONNX**](https://huggingface.co/xzhe121/Mortal-S42-onnx) | **Default recommendation**, 4-player hanchan (Mahjong Soul + Tenhou adapted, 41.6 MiB), ONNX Runtime **without PyTorch** |
| [Mortal-S42 PyTorch](https://huggingface.co/haor/Mortal-S42) | 4-player hanchan PyTorch weights (41.6 MiB), shares Python runtime with Yuchen |
| [Yuchen1457/mortal-582500](https://huggingface.co/Yuchen1457/mortal-582500) | Community Mortal v4, four-player hanchan (124.7 MiB) |
| [Akagi v3 Native (4p)](https://github.com/shinkuan/Akagi) | Four-player hanchan; 2.5 MiB weights, Rust native CPU runtime, no Python / PyTorch |
| [Akagi v3 Native (3p)](https://github.com/shinkuan/Akagi) | **Three-player (Sanma)**; 2.1 MiB weights, Rust native CPU runtime (no Python), supports kita |
| Hakugin V8 (3p Replay-Only) | **Three-player replay review only** (24.8M params, 95.2 MiB); strictly Replay-Only, never live games, CC-BY-NC-SA 4.0 |

Community v4 is not official Mortal 4.1. Akagi v3 is a separate behavior-cloning model; version numbers do not rank playing strength. Assets default to `%LOCALAPPDATA%\MajsoulAgent\models` so newer runtime packages reuse validated downloads.

[Installation, switching and troubleshooting](docs/guides/MODEL_MANAGER.md) · [Engine and LLM explanations](docs/guides/MJAI.md) · [Community v4 details](docs/guides/MORTAL_V4.md)

## More features

| Feature | How it helps |
| --- | --- |
| Draggable, collapsible analysis card + mode switcher | Read advice and evidence in-game with light/dark themes, narrow/wide toggle, and instant LLM / Local Engine switching |
| Dedicated Tools & History view | Groups decision history, topic summaries, match settlements, NAGA export, and Official Mortal review away from the live card |
| Hand-position hints | After manual calibration, mark recommended tiles and danger hints directly over your hand |
| Usage dashboard & budget caps | Track engine latency and LLM tokens / estimated costs separately with reference pricing, multipliers, daily auto-call caps, and export |
| Optional full-match memory learning | Summarize qualifying personal live games into candidate observations and save explicit explanation preferences; off by default |
| Optional NAGA export & Official Mortal entry | Preview/export qualifying 4-player replays for NAGA, open Official Mortal with native share links, or import legacy English reports |
| Standalone Collector | Record without model code, model-host permissions, or external update checks |

More: [memory learning](docs/guides/USER_MEMORY.md) · [sessions and usage](docs/guides/AGENT_SESSIONS.md) · [ecosystem comparison](docs/research/RIICHI_ECOSYSTEM_RESEARCH.md) · [reference index](docs/REFERENCES.md).

## FAQ

**No game data after installation?** Check the domain is `game.maj-soul.com`, the extension is enabled, and you refreshed the game after installing. Collection must begin before the connection is established.

**Which LLM APIs work?** OpenAI Chat Completions, OpenAI Responses, Anthropic Claude Messages, and Google Gemini native APIs are supported with 16 built-in presets. Endpoints must support function tools; run “测试连接” first.

**Can I use an engine without an LLM?** Yes, engine actions run locally. Enable “用大模型讲解引擎建议” with a saved LLM profile when you also want explanations or follow-up questions.

**Will updating erase my settings or history?** No—keep the original extension folder and run `update.cmd` / `update.sh` in place (or extract over it), then click “重载扩展”.

**Other servers or desktop clients?** Chromium browsers and Firefox 128+ (dedicated package) are built; Safari, Steam desktop, and other regional domains are not adapted. Translated READMEs do not imply support for other game regions.

## Data and current support

Position-analysis inputs contain your hand, public table and collected history up to that decision, excluding opponents' hidden hands, account credentials and future events. API keys, discussions and usage records stay in local extension storage with no relay server or telemetry uploads. [Data and permissions](SECURITY.md)

The extension assists analysis and learning; it does not play automatically. Validation covers fixed-weight real inference, synthetic positions and protocols, and mock-LLM integration. Akagi v3 passed online installation from an empty directory; full offline installation passed for both community v4 models, while the full online Hugging Face weight-download path, full live web games, reconnection recovery, playing strength, and paid-LLM teaching quality beyond the frozen sample remain to be validated.

[Validation overview](VALIDATION.md) · [v4 evidence](docs/validation/MORTAL_V4_VALIDATION.md) · [v3 evidence](docs/validation/AKAGI_V3_VALIDATION.md) · [Sessions and usage](docs/guides/AGENT_SESSIONS.md)

## Development and documentation

Node.js 22.19+ is needed only for development and source builds, not for loading the standard extension ZIP.

```sh
npm ci
npm run check
npm test
npm run build
```

[Documentation](docs/README.md) · [Feature and implementation audit](docs/development/FEATURE_AUDIT.md) · [Architecture](ARCHITECTURE.md) · [Module separation](docs/development/DECOUPLING.md) · [Contributing](CONTRIBUTING.md) · [Changelog](CHANGELOG.md) · [References](docs/REFERENCES.md)

Supplementary documentation is in Simplified Chinese. Project code and 37 original SVG tile faces are [MIT licensed](LICENSE). Optional models, native components and upstream code retain their own licenses. [Third-party notices](THIRD_PARTY_NOTICES.md) · [License sources](licenses/SOURCES.md)
