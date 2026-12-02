# Majsoul Agent · A Mahjong Soul AI learning assistant

**Get advice in Mahjong Soul, ask why, and understand the choices behind each move.**

A browser extension for the Mahjong Soul web client: compare tile efficiency and danger evidence locally, connect major LLMs across 4 native API protocols (with 16 built-in provider presets) to explain positions, or run a local Mortal / Akagi engine with optional LLM coaching. Switch modes right from the floating card, ask follow-up questions on any decision, and revisit them later.

> [!IMPORTANT]
> **🎉 Major Release v0.19.0 is here!** This milestone overhauls model connectivity, in-game workflow, local engine management, and safe in-place upgrades:
> - **4 Native LLM Protocols + 16 Provider Presets**: Unified routing for OpenAI Chat Completions, OpenAI Responses, Claude Messages, and Google Gemini native APIs, plus presets (DeepSeek, Qwen, Doubao, Kimi, Zhipu GLM, OpenAI, Claude, Gemini, OpenRouter, Ollama, LM Studio, and more), thinking-effort & timeout controls, reference pricing, daily auto-call budget caps, and a visual usage dashboard.
> - **Floating Panel Mode Switcher**: Switch instantly between **LLM** and **Local Engine** directly inside the game overlay, with automatic attack/defense toggle sync and targeted setup prompts.
> - **Embedded 3-Step Local Model Management & In-Page Token Takeover**: Install, start, stop, and switch local Mortal / Akagi models directly inside Extension Settings, with cross-browser manual token takeover and port-reuse (`#reused=1`) troubleshooting; paired with the new **Windows x64 Local Model Runtime v0.19.0**.
> - **Verified In-Place Updater (`update.cmd` / `update.sh`) & Standalone Updates Page**: Bundled SHA-256 verified update scripts with automatic rollback preserve your extension ID, keys, and history, alongside a dedicated Updates view with a persistent reload button.

[**Download v0.19.0**](https://github.com/oreki-L/majsoul-ai-analysis-and-review-agent/releases/tag/v0.19.0) · [What's New](#major-update-highlights-v0190) · [Highlights](#why-choose-majsoul-agent) · [Quick start](#quick-start) · [Mortal Beginner Guide](docs/guides/MORTAL_BEGINNER_GUIDE.md) · [Local models](#using-local-models) · [FAQ](#faq) · [Documentation](docs/README.md)

[简体中文](README.md) | **English** | [日本語](README.ja.md)

| Light mode | Dark mode |
| --- | --- |
| ![Floating analysis card in light mode](docs/images/agent-floating-light-preview.png) | ![Floating analysis card in dark mode](docs/images/agent-floating-preview.png) |

Switch themes with the button at the top right of the analysis card. These are offline demonstrations with synthetic positions; the dark-mode image includes a simulated model response.

## Major Update Highlights (v0.19.0)

1. **Unified 4-Protocol LLM Routing & 16 Provider Presets**: Native support for OpenAI Chat Completions (`/chat/completions`), OpenAI Responses (`/responses`), Anthropic Claude (`/v1/messages`), and Google Gemini native APIs, with one-click presets for DeepSeek, Qwen, Doubao, Kimi, Zhipu GLM, SiliconFlow, OpenAI, Gemini, Claude, OpenRouter, Ollama, LM Studio, Magpie, CC Switch, and custom gateways.
2. **Thinking Effort, Timeout, Pricing & Daily Budget Controls**: Toggle reasoning and choose `low` / `medium` / `high` thinking effort, set custom request timeouts (10–180s), fill built-in reference pricing with custom multipliers, enforce daily automatic-call cost/token caps (manual analysis and follow-ups remain unblocked), and inspect everything in the upgraded Usage Dashboard.
3. **In-Game Floating Mode Switcher**: Toggle directly between LLM and Local Engine inside the floating card; switching to the local engine automatically enables attack/defense hints, and extension-reload disconnects surface clear refresh guidance.
4. **Embedded Local Engine Takeover & Revamped Manager WebUI**: Aligns the beginner card and Local Models tab into a 3-step flow where you can manage, install, start, and stop local models directly inside Extension Settings; adds in-page management token takeover for cross-browser / incognito setups and targeted `#reused=1` port-in-use guidance, shipping with the paired **Windows x64 Runtime v0.19.0**.
5. **Verified In-Place Updater Scripts & Dedicated Updates Page**: Extension builds bundle `update.cmd` (Windows) and `update.sh` (macOS / Linux) with SHA-256 verification and automatic rollback so upgrades keep your extension ID and local data intact, paired with a standalone Updates view featuring collapsible release notes, a persistent Reload button, and GitHub API rate-limit fallback.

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

Current release: **v0.19.0** (Major Update). Start with the standard Agent, which does not include the chat module.

This release also ships the paired **Windows x64 Local Model Runtime v0.19.0** (revamped WebUI, in-page token takeover, and port-in-use guidance). Live Firefox 128+ sessions, full-match chat delivery, and real Feishu group integration remain untested.

| Package | Who it is for |
| --- | --- |
| [**Standard Agent extension (Chromium)**](https://github.com/oreki-L/majsoul-ai-analysis-and-review-agent/releases/download/v0.19.0/majsoul-ai-analysis-and-review-agent-0.19.0.zip) | Recommended for Chrome, Edge, Brave, Vivaldi, Opera and Arc: multi-protocol LLM, embedded local engine manager, floating mode switcher, follow-ups, review tools, verified in-place updater and settings |
| [Standard Agent extension (Firefox 128+)](https://github.com/oreki-L/majsoul-ai-analysis-and-review-agent/releases/download/v0.19.0/majsoul-ai-analysis-and-review-agent-firefox-0.19.0.zip) | Dedicated Firefox 128+ package (`background.scripts` Event Page and `browser_specific_settings.gecko`) |
| [Optional Agent with Chat (Chromium)](https://github.com/oreki-L/majsoul-ai-analysis-and-review-agent/releases/download/v0.19.0/majsoul-agent-chat-0.19.0.zip) / [Firefox 128+](https://github.com/oreki-L/majsoul-ai-analysis-and-review-agent/releases/download/v0.19.0/majsoul-agent-chat-firefox-0.19.0.zip) | Alternative build with manual summaries and full-match notifications for Feishu group bots and signed HTTPS webhooks. Sending is off by default. [Guide](docs/guides/CHAT_INTEGRATIONS.md) |
| [**Optional local model runtime · Windows x64 (v0.19.0)**](https://github.com/oreki-L/majsoul-ai-analysis-and-review-agent/releases/download/v0.19.0/majsoul-model-manager-windows-x64-0.19.0.zip) | Download when you want local Mortal / Akagi; includes bundled Node, revamped WebUI, and in-page token takeover |
| [Standalone Collector (Chromium)](https://github.com/oreki-L/majsoul-ai-analysis-and-review-agent/releases/download/v0.19.0/majsoul-collector-0.19.0.zip) / [Firefox 128+](https://github.com/oreki-L/majsoul-ai-analysis-and-review-agent/releases/download/v0.19.0/majsoul-collector-firefox-0.19.0.zip) | Collection, display and export without AI analysis or external update-check network access |
| [Source package](https://github.com/oreki-L/majsoul-ai-analysis-and-review-agent/releases/download/v0.19.0/majsoul-ai-analysis-and-review-agent-source-0.19.0.zip) | Development, builds and offline review |

[All release files and SHA-256 checksums](https://github.com/oreki-L/majsoul-ai-analysis-and-review-agent/releases/tag/v0.19.0). Extension packages contain no model weights. Enable only one extension build per browser profile.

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

1. Download and extract **Optional local model runtime · Windows x64 (v0.19.0)** to a writable folder, then double-click `start.cmd` and keep the console open.
2. In extension “模型设置 → 本地麻将模型” (or the right-rail beginner card), click “连接并管理模型” and approve access. You can then install, start, stop, and switch models directly in Extension Settings without copying analysis tokens.
   - For cross-browser or incognito profiles, expand “直接粘贴终端管理 Token” and paste the `Management bearer token` printed in the `start.cmd` window for immediate in-page takeover.
3. For engine actions alone, save directly. For LLM explanations, save an LLM profile under “模型管理” first, then enable “用大模型讲解引擎建议”.
4. Back in the game, use the floating card's mode switcher to toggle effortlessly between LLM and Local Engine.

| Optional model | Scope and characteristics |
| --- | --- |
| [Yuchen1457/mortal-582500](https://huggingface.co/Yuchen1457/mortal-582500) | **Recommended starter**, Community Mortal v4, four-player hanchan (~124.7 MiB) |
| [VoidShine/mortal-298k](https://huggingface.co/VoidShine/mortal-298k) | Community Mortal v4, four-player hanchan; its author advises against ranked play |
| Akagi v3 Native | Experimental, four-player hanchan; ~2.64 MB weights, separate Rust CPU runtime, no Python / PyTorch |
| Old weak Mortal example bundled with Akagi v2 | Retained starter and regression path |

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
