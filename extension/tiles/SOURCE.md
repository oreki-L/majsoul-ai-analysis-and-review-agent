# 牌面资源

本目录的 37 张 SVG 牌面基于开源公有领域项目 [FluffyStuff/riichi-mahjong-tiles](https://github.com/FluffyStuff/riichi-mahjong-tiles)（固定提交 `26e127ba2117f45cdce5ea0225748cc0cfad3169`，**CC0 1.0 Universal / Public Domain**）的 `Regular` 浅色矢量图，由本项目的 `scripts/generate-tiles.mjs` 预处理合成，覆盖 34 种常规牌与 3 种赤五。它们不是雀魂截图，也没有使用游戏纹理、角色或商标。

预处理内容：
- 清理上游 Inkscape 编辑元数据与未使用 `<defs>`，统一尺寸为 `300x400` 纯矢量路径（不依赖系统字体或外部网络资源）；
- 为每张牌合成浅色暖白圆角牌底，确保在深色与浅色面板下均有清晰边缘；
- 为白板（`5z.svg`）额外添加极淡细框以提升辨识度，未知牌仍由面板另行显示问号。

校验当前 37 张牌面：在仓库根目录运行 `npm run check`（或 `node scripts/generate-tiles.mjs --check`）；如需从上游 `Regular` 目录重新生成，运行 `node scripts/generate-tiles.mjs --from <Regular目录>`。

早期提交已在公开前移除旧截图牌面、旧安装包和研究文件，旧素材不属于本项目分发范围。
