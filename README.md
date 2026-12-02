# Majsoul Agent · 雀魂 AI 学习助手

**在雀魂里看建议、问原因，把每一手的取舍弄明白。**

浏览器扩展直接分析雀魂网页版：本地即时计算牌效与危险依据，直连主流大模型（支持 4 大原生协议、16 家服务商预设）深度讲解局面，或接入本机 Mortal / Akagi 日麻引擎给出动作并由 AI 教学。牌局中可随时一键切换模式，遇到不懂的建议，可围绕当时那一手连续追问并在赛后回看。

> [!IMPORTANT]
> **🎉 v0.19.0 重大更新已发布！** 本次为面向核心配置、牌局交互、本机引擎与更新体验的全面重构升级：
> - **四大原生大模型协议 + 16 家服务商一键预设**：原生支持 OpenAI Chat Completions、OpenAI Responses、Claude Messages 与 Google Gemini，内置 DeepSeek / 通义千问 / 豆包 / Kimi / 智谱 GLM / OpenAI / Claude / Gemini / Ollama 等一键预设、思考深度、超时、一键参考价、每日自动调用预算上限与可视化用量仪表盘。
> - **牌局悬浮卡一键切换模式**：无需离开牌桌即可在「大模型」与「本地引擎」之间即时切换，自动联动攻守开关并在未配置时精准直达对应设置页。
> - **本机模型 3 步嵌入式接管 & 跨浏览器 Token 直连**：在扩展设置页内直接完成本机 Mortal / Akagi 的安装、启停与切换，新增免跳外页的终端 Token 直连与端口复用排障提示；同步发布配套 **Windows x64 运行包 v0.19.0**。
> - **内置 SHA-256 校验与自动回滚的一键原地更新器**：扩展包自带 `update.cmd` / `update.sh`，原地更新保留扩展 ID、密钥与全部历史，搭配独立「版本与更新」中心与常驻重载按钮。

[**下载 v0.19.0**](https://github.com/oreki-L/majsoul-ai-analysis-and-review-agent/releases/tag/v0.19.0) · [重大更新](#v0190-重大更新一览) · [核心亮点](#为什么选择-majsoul-agent) · [快速开始](#快速开始) · [Mortal 新手指引](docs/guides/MORTAL_BEGINNER_GUIDE.md) · [本地模型使用](#本地模型使用) · [常见问题](#常见问题) · [详细文档](docs/README.md)

[简体中文](README.md) | [English](README.en.md) | [日本語](README.ja.md)

| 白天模式 | 黑夜模式 |
| --- | --- |
| ![白天模式的悬浮分析卡](docs/images/agent-floating-light-preview.png) | ![黑夜模式的悬浮分析卡](docs/images/agent-floating-preview.png) |

两种主题均可通过分析卡右上角按钮切换。以上为人工局面的离线演示，黑夜模式图包含模拟模型响应。

## v0.19.0 重大更新一览

1. **多协议大模型统一路由与 16 家服务商预设**：告别单一兼容接口限制，统一路由 OpenAI Chat Completions（`/chat/completions`）、OpenAI Responses（`/responses`）、Claude / Anthropic（`/v1/messages`）与 Google Gemini 原生协议；设置页内置 DeepSeek、通义千问（国内/国际）、豆包、Kimi、智谱 GLM、硅基流动、OpenAI、Google Gemini、Claude、OpenRouter、Ollama、LM Studio、Magpie、CC Switch 及自定义中转预设，选定即填地址与推荐模型标签。
2. **精细化推理、费用与预算控制**：支持主流推理模型的「开启思考」与「低 / 中 / 高」思考深度切换、10–180 秒自定义请求超时；费用区新增「一键填入参考价」与「价格倍率」（适配中转折扣），支持设置「每日自动调用费用 / Token 上限」（超限自动暂停自动分析，手动分析与追问不受阻），并升级侧边「用量与本地会话」可视化仪表盘。
3. **悬浮分析卡一键模式切换与断联兜底**：牌局内悬浮分析卡新增「大模型 ↔ 本地引擎」快捷切换，切至本地引擎时自动联动开启「攻守建议」，若目标模式尚未配置则精准弹出引导并直达对应设置页签；扩展重载导致页面连接失效时给出清晰刷新提示。
4. **本机模型 3 步嵌入式接管 & 全新管理页**：右侧推荐指引与「本地麻将模型」页签全面对齐为清晰 3 步流程，首次授权后即可**直接在扩展设置页内**完成模型安装、启停、切换与目录查看；新增「页内粘贴终端管理 Token 直接接管」（解决跨浏览器、不同配置文件或无痕窗口无法继承 Cookie 的痛点），并在端口复用（`EADDRINUSE`）场景下通过 `#reused=1` 输出定向排障引导；独立本机管理 WebUI 同步完成视觉重构，并发布配套 Windows x64 运行包 `v0.19.0`。
5. **一键安全原地更新器与独立「版本与更新」页**：标准版与聊天版构建包内置经隔离测试的 `update.cmd`（Windows）与 `update.sh`（macOS / Linux），自动拉取最新匹配资产、校验 SHA-256 并安全覆盖原扩展目录，出错自动回滚且保留扩展 ID、API Key 与全部历史；侧边栏直达独立「版本与更新」页，提供常驻「重载扩展」按钮、可点击展开的更新日志预览、左右分栏升级指南以及 GitHub API 限流自动回退。

## 为什么选择 Majsoul Agent

- **零门槛起步，按需渐进升级**：加载扩展即可零配置使用本地牌效与危险依据，无需 API Key；接入云端或本机 LLM 只需选预设并填密钥；想上本地 Mortal / Akagi 引擎时再下载解压双击的便携运行包。普通使用无需安装 Node.js、Python 或 Rust，也无需代理、证书或浏览器远程调试。
- **牌局中随时切换模式，引擎与大模型各展所长**：支持纯本地牌效、纯 LLM、本地引擎、引擎＋LLM 讲解四种路径，并在悬浮分析卡内一键切换。支持多份命名配置，本地模型按需下载，无需一次装齐。
- **先看引擎动作，再读 AI 教学讲解**：引擎动作校验通过后立即呈现，LLM 随后围绕冻结事实讲解思路且**不能改写引擎首选**；讲解失败可单独重试，连续追问无需重跑引擎。
- **每一手都能冻结上下文连续追问**：直接在悬浮分析卡内多轮提问，前轮问答自动进入该决策分支；牌局继续推进后，仍可随时切回旧决策继续问，绝不混入后来出现的牌；刷新页面后可恢复已保存讨论。
- **有据可查的本地牌理与复盘工作台**：本地实时计算向听、候选弃牌有效牌及逐家现物／筋／壁证据，供 LLM 只读工具核对，展开依据即可逐项对照；独立「工具与历史」页聚合对局历史、决策主题整理、NAGA 牌谱导出、官方 Mortal 复盘与可选整场记忆学习。
- **推理深度、用量与费用全面透明可控**：手动分析与主动开启的自动提示分离，支持按巡数、频率、每局次数及**每日费用／Token 上限**精准控流；思考深度、超时、参考价与中转倍率均可定制，引擎耗时与 LLM 用量分开记录并支持导出，未知费用保持未知。
- **双内核跨浏览器 + 原地校验更新 + 物理权限隔离**：同时提供 Chromium 全系（Chrome / Edge / Brave / Vivaldi / Opera / Arc）与 Firefox 128+ 专用包；内置 SHA-256 校验与回滚的原地更新脚本；独立 Collector 不含任何 AI 与外联更新代码，可选聊天版与标准版严格隔离。

### 已测结果与范围

纯 LLM 实时综合分析版本 **v0.16.18** 增加当前事实核对卡、弃牌比较和本地格式修复。同一牌谱的 51 个决策点上，实验配置 `XF-current-facts-comparison` 交付 51/51，独立盲评通过 41/51（80.39%）；样本范围有限，不能推断实战胜率或其他牌谱的表现。

**提示词 v20／事实卡 v15 的 76 个冻结点全部交付，盲评及单条复核后通过 75/76；其中自动教学 64/64，防守追问 11/12。** 唯一确认的重大错误发生在防守追问中，首答交付 72/76。

这次回放使用参与开发的冻结局面、缓存 Mortal 动作和真实 LLM 回答；未重跑引擎或验证在线整场。盲评及单条复核的范围、方法和局限见[v20 实测报告](docs/TEACHING_FACTS_V20_LIVE_20261124.md)，结果不代表实战牌力或胜率。

### 围绕一手牌，把问题问清楚

例如，你可以在同一个决策的讨论中依次提问：

> “为什么建议打九万？”
>
> “如果改打二筒，会损失哪些进张？”
>
> “上家已经立直，这里的攻守取舍是什么？”
>
> “你刚才提到的安全牌，具体是指哪几张？”

回答使用**当时的手牌、公开桌面、原建议与本分支问答**。之后从历史中找回这一手，还能接着讨论。这里展示的是提问示例，具体回答由所配置模型生成。

**当场分析 → 针对决策追问 → 历史回看 → 继续讨论**，是 Majsoul Agent 的核心学习流程。讨论保存在本机，受存储容量限制。

## 下载

当前发布版本：**v0.19.0**（重大更新）。第一次使用，推荐下载不含聊天模块的标准 Agent。

本版同步发布配套的 **Windows x64 本地模型运行包 v0.19.0**（含重构管理 WebUI、页内 Token 直连与端口复用排障提示）。Firefox 128+ 真实浏览器实局联调、以及聊天推送的真实整场与飞书群联调仍待完成。

| 下载内容 | 适合谁 |
| --- | --- |
| [**标准 Agent 扩展（Chromium）**](https://github.com/oreki-L/majsoul-ai-analysis-and-review-agent/releases/download/v0.19.0/majsoul-ai-analysis-and-review-agent-0.19.0.zip) | 推荐入口，适用于 Chrome、Edge、Brave、Vivaldi、Opera、Arc 等 Chromium 系浏览器；包含多协议 LLM、本地引擎接管、悬浮模式切换、追问、复盘工具、原地更新器与设置，不含聊天模块 |
| [标准 Agent 扩展（Firefox 128+）](https://github.com/oreki-L/majsoul-ai-analysis-and-review-agent/releases/download/v0.19.0/majsoul-ai-analysis-and-review-agent-firefox-0.19.0.zip) | Firefox 128+ 桌面端专用包（含 `background.scripts` 与独立 `gecko.id`） |
| [可选 Agent 聊天版（Chromium）](https://github.com/oreki-L/majsoul-ai-analysis-and-review-agent/releases/download/v0.19.0/majsoul-agent-chat-0.19.0.zip) / [Firefox 128+](https://github.com/oreki-L/majsoul-ai-analysis-and-review-agent/releases/download/v0.19.0/majsoul-agent-chat-firefox-0.19.0.zip) | 替代安装包，支持终局战绩分享、整场结算推送、飞书群和签名 HTTPS Webhook；默认不发送。见[使用指引](docs/guides/CHAT_INTEGRATIONS.md) |
| [**可选本地模型运行包 · Windows x64（v0.19.0）**](https://github.com/oreki-L/majsoul-ai-analysis-and-review-agent/releases/download/v0.19.0/majsoul-model-manager-windows-x64-0.19.0.zip) | 想在本机运行 Mortal / Akagi 时下载，自带管理所需的 Node，已更新至新版管理界面与 Token 直连支持；步骤见[Mortal 新手指引](docs/guides/MORTAL_BEGINNER_GUIDE.md) |
| [独立 Collector（Chromium）](https://github.com/oreki-L/majsoul-ai-analysis-and-review-agent/releases/download/v0.19.0/majsoul-collector-0.19.0.zip) / [Firefox 128+](https://github.com/oreki-L/majsoul-ai-analysis-and-review-agent/releases/download/v0.19.0/majsoul-collector-firefox-0.19.0.zip) | 只采集、展示与导出，不包含 AI 分析或外部联网更新检查 |
| [源码包](https://github.com/oreki-L/majsoul-ai-analysis-and-review-agent/releases/download/v0.19.0/majsoul-ai-analysis-and-review-agent-source-0.19.0.zip) | 开发、构建与离线复盘 |

[全部发布文件与 SHA-256 校验](https://github.com/oreki-L/majsoul-ai-analysis-and-review-agent/releases/tag/v0.19.0)。扩展包不含模型权重；同一浏览器配置只启用一种扩展。

## 快速开始

准备 Chromium 系浏览器（Chrome、Edge、Brave、Vivaldi、Opera、Arc）或 Firefox 128+，打开[雀魂网页版](https://game.maj-soul.com/)。当前仅适配 `game.maj-soul.com`，扩展界面为简体中文。

### 1. 安装扩展

**Chromium 系浏览器（Chrome / Edge / Brave / Vivaldi / Opera / Arc）**：

1. 下载并解压上方的**标准 Agent 扩展**到固定文件夹（不要放在临时目录；安装后请保留该文件夹，移动或删除会导致扩展失效）。
2. 手动复制并在浏览器顶部地址栏粘贴打开扩展管理页（如 `chrome://extensions`、`edge://extensions`、`brave://extensions`、`vivaldi://extensions`、`opera://extensions`）后按回车，开启“开发者模式”。
3. 点击“加载已解压的扩展程序”（Edge 中为“加载解压缩的扩展”），选择**直接包含 `manifest.json` 的文件夹**。
4. 刷新雀魂网页，再进入牌局，让扩展从游戏连接建立前开始采集。

**Firefox 128+（专用包）**：

1. 下载或通过 `npm run build` 生成对应版本的 `*-firefox-*.zip` 专用包并解压（内含 `background.scripts` 与 `browser_specific_settings.gecko`）。
2. 在地址栏打开 `about:debugging#/runtime/this-firefox`，点击“临时载入附加组件”，选择解压目录中的 `manifest.json`。未签名临时载入在 Firefox 重启后需重新载入；真实雀魂页面的 Firefox 端到端实战仍待进一步验证。
3. 刷新雀魂网页，再进入牌局。

**扩展内检查更新与安全原地升级**：

- 在设置页左侧底栏（或悬浮分析卡右上角）点击**「检查更新」**，即可进入独立「版本与更新」页对比最新版本并展开查看更新日志；支持按需开启每日提醒，并在 GitHub API 限流时自动回退至 Releases 页，绝不静默下载或安装。
- **自动覆盖升级（推荐，v0.19.0 新增）**：进入**浏览器当前加载的原扩展文件夹**，直接双击 `update.cmd`（macOS / Linux 运行 `update.sh`），脚本将自动下载对应版本并校验 SHA-256、原地覆盖文件并在失败时自动回滚；随后在设置页点**「重载扩展」**即可生效。**请勿先删除旧扩展或移动目录，也勿将脚本拖到其他目录运行**，以免扩展 ID 变化导致本机配置与历史丢失。
- **手动覆盖升级**：下载新版本压缩包，直接解压覆盖原扩展文件夹，再到设置页点击「重载扩展」（或在浏览器扩展页点击刷新），已保存的配置、密钥与历史记录都会完整保留。

### 2. 先体验本地分析，无需 API Key

1. 在页面的牌局获取器中确认自家座位，等待完整采集开局与手牌。需要打开获取器时，可点击分析卡底部的“牌局获取器”。
2. 保持“调用模型”关闭，开启“手牌建议”；需要时一并开启“危险牌提示”。
3. 在“全局分析”中点击“分析当前局面”，展开分析依据，查看向听、候选弃牌的有效牌比较与危险证据。

**看到本地牌效率计算，就完成了第一次使用。** 这条路径不发送模型请求，也不产生 API 费用；本地牌效比较不提供完整的综合攻守判断。

### 普通使用：接入 AI 分析与追问

完成上面的安装与本地分析后，继续配置自己的模型服务：

1. 点击悬浮卡上的「模型配置」（或在扩展管理页打开设置），进入「模型管理」。
2. 展开「手动连接自备服务」，从**「服务商」预设**直接选择（支持 DeepSeek、通义千问、豆包、Kimi、智谱 GLM、硅基流动、OpenAI、Google Gemini、Claude、OpenRouter、Ollama、LM Studio 等；自建中转选「自定义中转 / 其他服务」并按需选择 `OpenAI Chat` / `OpenAI Responses` / `Claude` / `Gemini` 协议）：

   | 配置项 | 怎么填写 |
   | --- | --- |
   | 服务商与协议 | 选定服务商后自动填好服务地址与协议；自定义中转可任选 4 种原生协议 |
   | 服务地址 | 预设自动填充，也可手填服务商提供的 HTTPS 地址或本机 HTTP 地址 |
   | 模型名称 | 可直接点推荐模型快捷标签、点击「获取列表」拉取目录，或手动填写精确模型 ID |
   | API Key | 你自己的服务密钥（仅保存在本机扩展存储）；本机无鉴权服务可留空 |

3. 需要控制推理质量与成本时，可展开「高级设置与费用估算」调整**开启思考／思考深度（低·中·高）**、**请求超时**、一键填入参考价与价格倍率，以及**每日自动调用预算上限**；可先点「测试连接」验证接口连通与 function tools 支持。
4. 点击「保存设置」并允许浏览器访问所配置接口。
5. 回到牌局，开启「调用模型」，按需要开启「手牌建议」「危险牌提示」和「攻守建议」，点击「分析当前局面」。
6. 收到建议后，在对应决策的讨论中直接提问（支持中文输入法安全的 `Enter` 发送 / `Shift+Enter` 换行）；之后可从「工具与历史」重新打开这条讨论。

**看到模型建议，并能在对应决策下收到追问回答，就完成了 AI 路径的首次使用。**

需要连续提示时，再主动开启“自动分析”；可在“分析设置”限制自动调用的起始巡数、频率和每局次数，并配合设置页的每日预算上限防超支。手动“分析当前局面”始终请求综合分析，不受自动调用限制。开启模型调用后，会把当时的自家手牌、公开对局信息、全部公开牌河及相关已采集事件发给所配置服务；追问还会附带原建议与该决策问答，费用由该服务收取。当前界面没有逐字段授权开关。

支持多份命名配置；Ollama / LM Studio 以及本机网关 Magpie / CC Switch 均已纳入预设，具体要求见[模型配置](docs/guides/MODEL_CONFIGURATION.md)。

### 本地模型使用

需要 Mortal / Akagi 时，再安装可选运行包。**解压、双击、在扩展设置页内直接接管并安装模型，不用自己搭建 Node.js、Python 或 Rust 环境。** 当前便携运行包适用于 Windows x64，首次安装模型仍需联网下载权重与必要依赖。

1. 先完成上方标准 Agent 的安装。下载上方 **Windows x64 本地模型运行包（v0.19.0）**，完整解压到可写目录。
2. 双击解压目录中的 `start.cmd` 并保持运行窗口开启。
3. 打开扩展设置页的「本地麻将模型」（或右侧「推荐：免费本地 Mortal 模型」卡片），点击**「连接并管理模型」**（或推荐卡片的一键启用按钮）授予本机权限并完成授权，即可**直接在扩展设置页内**安装、启停与切换本地模型，**无需手动复制分析 Token**。
   - **跨浏览器 / 无痕窗口快捷方式**：若不便跳转外页或未继承管理页会话，可展开「直接粘贴终端管理 Token」，粘贴 `start.cmd` 终端输出的 `Management bearer token` 即可页内直接接管。
   - 若重复双击 `start.cmd` 提示已有旧服务占用端口，请关闭原管理终端（或结束旧 `node.exe`）后重试，或直接粘贴原终端的管理 Token。
4. 只看引擎动作时直接保存即可；需要 LLM 讲解时，先在「模型管理」保存自己的 LLM 服务，再在「本地麻将模型」开启**「用大模型讲解引擎建议」**并保存。
5. 回到牌局，确认座位与采集状态完整，开启「调用模型」即可分析；同时配置了大模型与本地引擎时，可直接在悬浮分析卡顶栏**一键切换「大模型 / 本地引擎」模式**。本地引擎需要从开局采集的完整四麻事件；当前社区模型支持范围见下表。

**扩展「本地麻将模型」工作区显示服务已启动，并在牌局分析后显示对应模型来源，即可确认本地引擎路径已接通。**

停止使用时，可在扩展设置页或独立管理页点击「停止服务」，再关闭运行窗口。仅关闭扩展「调用模型」会停止请求，本地服务仍在运行。

| 可选模型 | 适用范围与特点 |
| --- | --- |
| [Yuchen1457/mortal-582500](https://huggingface.co/Yuchen1457/mortal-582500) | **推荐入门**，社区 Mortal v4，四人半庄（约 124.7 MiB） |
| [VoidShine/mortal-298k](https://huggingface.co/VoidShine/mortal-298k) | 社区 Mortal v4，四人半庄；作者不推荐排位 |
| Akagi v3 Native | 实验选项，四人半庄；约 2.64 MB 权重，独立 Rust CPU 运行包，无需 Python / PyTorch |
| Akagi v2 附带的旧 Mortal 弱示例 | 保留的旧版起步与回归路径 |

社区 v4 不等于官网 Mortal 4.1；Akagi v3 是另一套行为克隆模型，版本号不代表牌力排名。两个 v4 共用模型运行环境，VoidShine 无需先安装 Akagi。

资产默认保存在 `%LOCALAPPDATA%\MajsoulAgent\models`，重新解压新版运行包可复用已校验资产，旧版包内安装目录不会自动迁移。从 v0.14.0 升级时，请同时更新扩展和运行包。

[完整安装、切换与故障排查](docs/guides/MODEL_MANAGER.md) · [引擎与 LLM 解释](docs/guides/MJAI.md) · [社区 v4 说明](docs/guides/MORTAL_V4.md)

## 更多功能

| 功能 | 对你有什么帮助 |
| --- | --- |
| 精简悬浮分析卡与一键模式切换 | 在游戏页面实时查看建议与依据，支持明暗主题、窄/宽切换、收起胶囊及大模型/本地引擎一键切换 |
| 独立「工具与历史」页 | 聚合决策历史回跳、主题整理、整场结算记录、NAGA 导出与官方 Mortal 复盘，保持牌局主页专注清爽 |
| 手牌位置提示与快捷校准 | 手动校准后，在手牌区域高对比标出建议牌与危险提示 |
| 用量仪表盘与预算控制 | 分开统计引擎耗时与 LLM Token／估算费用，支持参考价、中转倍率、每日自动调用预算上限与数据导出 |
| 对局历史与牌谱分析 | 查看已采集对局的结算记录；游戏载入牌谱后，可手动选择分析位置，游标不控制游戏画面 |
| 可选整场记忆学习 | 在满足完整采集条件后整理本人实际动作，生成待确认观察；可手动保存讲解偏好、修正或删除记忆，默认关闭 |
| 可选 NAGA 导出 | 将满足条件的完整四麻牌谱转换后预览、复制或下载，由你自行提交；不自动上传或付费 |
| Mortal 官网复盘入口 | 用雀魂原生分享链接打开官网；另可导入有限旧版英文 Classic 1.5.3 / Mortal 3 报告，对齐后按需解释，不支持当前全部官网报告 |
| 独立 Collector | 只想记录时，可使用不含模型代码与模型主机权限的独立牌局获取器，查看结算历史并导出 |

更多使用说明：[记忆学习](docs/guides/USER_MEMORY.md) · [会话与用量](docs/guides/AGENT_SESSIONS.md)。与其他实时 HUD、离线复盘及 LLM 助手的路线差异见[生态对照](docs/research/RIICHI_ECOSYSTEM_RESEARCH.md)和[参考索引](docs/REFERENCES.md)。

## 常见问题

**装好后没有牌局数据？** 确认游戏域名为 `game.maj-soul.com`，扩展已启用，并在安装后刷新游戏。采集需要从连接建立前开始；缺少开局数据时请等待下一小局，不会凭空补齐旧事件。

**为什么仍显示“仅本地分析”？** 检查模型设置中已保存且未停用模型、接口权限已允许，以及牌局面板中的“调用模型”已开启。这两个开关控制配置启用与实际调用；自动分析还需要单独开启。

**哪些大模型接口可以直接用？** 原生支持 OpenAI Chat Completions、OpenAI Responses、Claude / Anthropic Messages 与 Google Gemini 四大协议，内置 16 家主流云端与本机服务商预设。接口需支持工具调用（function tools）；可先点击设置页「测试连接」确认基本连通，测试通过不代表麻将建议质量已得到验证。

**不配置 LLM，也能用本地引擎吗？** 可以，引擎动作在本机生成。需要讲解或连续追问时，须另配可用的 LLM，并在「本地麻将模型」开启「用大模型讲解引擎建议」；相关局面与问答会发送至该 LLM 服务。

**模型下载或连接失败怎么办？** 先确认 `start.cmd` 窗口未关闭、扩展已授予本机权限；如遇跨浏览器或会话未继承，可在扩展设置页直接粘贴终端输出的 `Management bearer token` 接管；若提示旧服务占用端口，请先关闭原管理终端（或结束旧 `node.exe`）后重新启动。社区 v4 权重下载依赖 Hugging Face 网络；更多排查见[模型管理指南](docs/guides/MODEL_MANAGER.md)。

**更新扩展会丢失配置和历史吗？** 不会，前提是**不要先卸载旧扩展或移动原扩展文件夹**。建议直接在原扩展目录双击 `update.cmd`（或运行 `update.sh`）原地校验覆盖，再点击设置页「重载扩展」，所有密钥、配置、记忆与历史记录都会保留。

**支持其他服务器或桌面客户端吗？** Chromium 全系（Chrome、Edge、Brave、Vivaldi、Opera、Arc）通用标准包，Firefox 128+ 提供专用构建包；Safari、Steam 桌面端与其他地区游戏域名仍未适配。英文、日文 README 不代表相应游戏服已受支持。

## 数据与当前支持范围

局面分析的模型输入限于自家手牌、公开桌面与截至该决策的已采集历史，不发送对手暗牌、账号凭据或未来事件；启用记忆后，还可读取已保存的讲解偏好与观察。API Key、讨论与用量保存在扩展本地，项目没有中转服务器或遥测上传；使用云端模型时，相关数据会发送至你配置的服务。NAGA 牌谱导出与局面分析不同，导出内容包含四家手牌，请预览后自行决定是否提交。历史受本地容量限制，不提供云同步或永久保存保证。[数据与权限](SECURITY.md)

扩展提供分析和学习辅助，不自动打牌。可选记忆只在开启后采集满足条件的本人实时对局，观察候选可供后续解释参考，可由你确认为明确偏好、修正或删除。关闭学习会停止新采集；已有记忆需删除或清除后才移除，不能替代当前局面事实。[记忆学习说明](docs/guides/USER_MEMORY.md)

当前验证涵盖固定权重真实推理、人工局面、合成协议及模拟 LLM 联调等范围；Akagi v3 已通过在线空目录安装，两个社区 v4 的完整离线安装已验证，Hugging Face 权重完整在线下载链路尚未通过。真实网页整场、断线恢复、实战牌力与冻结样本以外的付费 LLM 教学质量仍待验证。LLM 解释不是引擎内部思考的还原，也不构成胜率承诺。

[验证总览](VALIDATION.md) · [v4 验收](docs/validation/MORTAL_V4_VALIDATION.md) · [v3 验收](docs/validation/AKAGI_V3_VALIDATION.md) · [会话与用量](docs/guides/AGENT_SESSIONS.md)

## 开发与文档

仅开发、构建源码时需要 Node.js 22.19+；安装普通扩展 ZIP 无需开发环境。

```sh
npm ci
npm run check
npm test
npm run build
```

Agent 使用适配 Manifest V3 的 Pi Agent 运行时，通过只读工具读取冻结的授权局面；采集与分析分层，Collector 保持独立。

[文档入口](docs/README.md) · [功能与实现核查](docs/development/FEATURE_AUDIT.md) · [架构](ARCHITECTURE.md) · [模块解耦](docs/development/DECOUPLING.md) · [贡献](CONTRIBUTING.md) · [更新记录](CHANGELOG.md) · [参考索引](docs/REFERENCES.md)

项目源码与 37 张原创 SVG 牌面采用 [MIT 许可证](LICENSE)。可选模型、原生组件和上游源码分别适用自身许可。[第三方公告](THIRD_PARTY_NOTICES.md) · [许可来源](licenses/SOURCES.md)
