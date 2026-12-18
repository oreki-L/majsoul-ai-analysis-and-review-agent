# Hakugin V8（`Nagarashima/sanma-mahjong-ai-hakugin`）三麻离线复盘专项评估

2026-12-18 · 评估对象：`Nagarashima/sanma-mahjong-ai-hakugin`（Commit `7fe7ee2b111d193e69e25392de209480424180e1`，Release `v1.0.0`）。

## 结论与准入判定

- **技术结论（可落地）**：`Hakugin V8`（`hakugin-v8-boost1b-best.pth`，24.8M 参数 `EquivariantSanmaBrain`）在 **Windows x64 GNU（Rust 1.99.1 + 无 MSVC）** 下成功原生编译 `v8-sanma` 专用 `libriichi.pyd`（4.63 MiB），**27/27** 项上游三麻规则与特征校验全部通过，**10/10** 项三麻战术基准正常运行；且可直接复用项目现有便携 Python 3.11.9 + PyTorch 2.7.0 CPU 运行时，支持安全的 `torch.load(..., weights_only=True)`，单线程 CPU 热推理 **p50 42.13 ms / p95 54.0 ms**。
- **合规与产品边界（强制离线复盘限定）**：
  - 权重许可为 **CC-BY-NC-SA 4.0**（非商业使用、相同方式共享），源码 `libriichi/` 与 `mortal/` 为 **AGPL-3.0-or-later**（分发 `libriichi.pyd` 时须随包附带对应源码、锁定的 `Cargo.lock` 与 vendored crates）。
  - 作者在 `README.md` 与 `NOTICE.md` 中设置了明确的 **Fair-Play Notice**：**严禁用于雀魂、天凤等在线对局的实时辅助或自动打牌，仅限局后牌谱复盘、研究与 AI 对战实验**。
- **准入建议（待用户确认后接入）**：建议以 **「三麻牌谱复盘专用（Replay-Only）」** 独立档位接入，并在**扩展 Worker + 本地引擎进程两层硬拦截 `mode === 'live'`**（仅允许 `mode === 'replay'` 或离线 CLI `engine-review.cjs`），禁止仅靠文案提示规避 Fair-Play 约束。在四麻与三麻实时辅助场景继续使用 Apache-2.0 权重的 `Mortal-S42 ONNX/PyTorch`、`Yuchen1457` 与 `Akagi v3 Native (4p/3p)`。

## 实测资产与锁定信息

| 资产 | 大小 | SHA-256 | 说明 |
| --- | ---: | --- | --- |
| 上游仓库提交 | — | `7fe7ee2b111d193e69e25392de209480424180e1` | Tag `v1.0.0`，未提交 `Cargo.lock`（打包需自行锁定并归档） |
| `hakugin-v8-boost1b-best.pth` | 99,873,963 B (95.25 MiB) | `c27e0a7fee26574a356437be8bee38cbdebe297a496de0f371c766d1c4e3d29b` | `weights_only=True` 安全加载通过；24,801,459 参数 |
| `libriichi.pyd`（本地实编） | 4,853,248 B (4.63 MiB) | `6809ce0dadb92a73ea204bc3bf32d8ae81a1687da9959606afdebddebc1d9bfb` | Rust 1.99.1 GNU + `rust-lld` + `PYO3_PYTHON` 3.11.9，无 MSVC |

## Windows x64 实测证据

1. **编译与依赖**：
   - 使用仓库已有的 `Rust 1.99.1 GNU` + `w64devkit` + `voidshine-runtime-clean/python/python.exe`（Python 3.11.9），执行 `cargo build --lib --release --no-default-features --features pymod`（附 `-L native=<python_dir>` 链接 `python311.dll`），成功产出 `libriichi.dll -> libriichi.pyd`。
   - 注意：上游 `libriichi/src/bin/{stat,validate_logs}.rs` 为旧版 `riichi` crate 残留二进制，编译时必须加 `--lib`；另外未随库提交 `Cargo.lock`，如正式接入须把锁定后的 `Cargo.lock` 与 vendored crates 随工具包归档以满足 AGPL-3.0。
2. **规则与引擎校验（27/27 通过）**：
   - 运行上游 `tools/verify_libriichi_v5.py`，全部 27 项通过（涵盖 `1m -> 9m` 宝牌循环、`SPCalculator` 剔除 `2m–8m`、立直中仅允许摸北拔北、抢北、国士暗槓枪槓、雀魂双倍役满与西入 40,000 点终局判定、`v8-sanma` 11 通道特征与 FP16 打包一致）。
3. **推理架构与 CPU 性能**：
   - 架构：`EquivSanmaV8(ch=256, res=36, attn=6x8h, 27-tile)`，输入观测形状 `(780, 34)`，动作空间 `44`（含 `37=立直, 38=北抜, 39=ポン, 40=カン, 41=和了, 42=流局, 43=パス`）。
   - 加载耗时：`345.27 ms`；首次推理：`104.78 ms`。
   - 单线程 CPU 热推理（15 次）：**p50 `42.13 ms`、p95 `54.00 ms`、max `54.00 ms`**（4 线程因 batch=1 同步开销为 p50 `67.11 ms` / p95 `98.60 ms`，推荐固定单线程）。
   - 10 项三麻战术基准（`tools/sanma_tactical_bench.py`）全部正常输出概率分布与 Q 值（如 `S01` 切 `1m` 留 `9m` 宝牌 79%、`S02` 立直摸北拔北 100%、`S03` 亲立直现物 `1m` 兜牌 89%、`S09` 国士暗槓枪槓和了 94%）。
   - ONNX 导出探测：当前便携 Python 环境未安装 `onnx` 导出包（后续如需免 PyTorch ONNX 化需单独在开发环境导出并校验 `EquivariantSanmaBrain` 的 `scaled_dot_product_attention` 算子对齐；PyTorch 路径已可直接复用现有 `mortal-v4-win64-py3119-torch270cpu` 环境）。

## 若正式接入需落实的工程门禁

1. **硬性离线复盘门禁**：在 `extension/model-analysis-worker.js`、`extension/engine-agent.js` 与独立 `agent/hakugin-worker.py` / `agent/engine-server.cjs` 同步校验 `source === 'replay'`，对任何 `live` 对局直接拒绝（`REPLAY_ONLY_MODEL_REFUSED`）。
2. **目录与设置页标注**：在模型管理页与设置页显式标注「仅限三麻牌谱复盘 · CC-BY-NC-SA 4.0 · 禁止实时对局使用」，且不参与实时自动分析开关。
3. **AGPL-3.0 源码合规**：与 Mortal v4 一致，单独锁定 `libriichi` 源码、生成的 `Cargo.lock` 与 vendored crates，并以独立文件名（如 `libriichi_hakugin_v8.pyd`）存放在专属模型目录，不与四麻 `libriichi.pyd` 冲突。

> 注：以上性能与正确性结果来自本地受控测试与上游 10 局面基准，不代表对真实雀魂王座段位实战牌力的独立认证；原始实测脚本与产物保存在 Git 忽略的 `research/evidence/hakugin-v8-eval/`。
