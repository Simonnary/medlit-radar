# Third-Party Notices

MedLit Radar 的自行编写代码以 MIT License 发布，版权归 `MedLit Radar contributors` 所有（见 `LICENSE`）。

## 打包的第三方代码与数据

**无。** 本项目没有运行时 npm 依赖，不包含任何第三方源码、测试、字体文件、图标集或数据集。`package.json` 未声明 `dependencies` 或 `devDependencies`，测试仅使用 Node.js 内置模块（`node:test`、`node:assert/strict` 等）。

## 灵感与概念参考

项目立项时调研了若干开源文献工具，仅借鉴产品概念与架构思路，未复制代码或数据。完整列表、许可证、参考 commit 与借鉴边界见 [docs/INSPIRATION.md](docs/INSPIRATION.md)。

- `drpwchen/paper-radar`（MIT）— 文献雷达与阅读分诊概念
- `cyanheads/pubmed-mcp-server`（Apache-2.0）— PubMed 检索分层与元数据组织思路
- `Dianel555/paper-search-mcp-nodejs`（MIT）— Provider 分层与统一论文模型思路
- `genomoncology/biomcp`（MIT）— 生物医学工具模块化思路
- `JetBrains-Research/pubtrends`（Apache-2.0）— 文献趋势探索产品思路

上述项目名称与许可证仅用于致谢与来源说明，不表示这些项目对 MedLit Radar 的认可或背书，也不表示 MedLit Radar 包含其代码。

## 外部服务

本项目通过 HTTPS 调用以下第三方服务，**不打包、不再分发**其代码或数据；使用者需自行遵守各服务的条款与配额：

| 服务 | 用途 | 条款/文档 |
| --- | --- | --- |
| NCBI PubMed E-utilities | 文献检索、摘要元数据 | <https://www.ncbi.nlm.nih.gov/home/about/policies/> |
| EasyScholar Open API | 中科院分区、影响因子、JCR 等期刊指标 | <https://www.easyscholar.cc/> |
| OpenAI 兼容 Chat Completions 服务 | 中文标题翻译、AI 速读（用户自行配置） | 以所选模型服务商条款为准 |

## 引用信息

如在学术或项目文档中提及本工具，可引用：

> MedLit Radar contributors. *MedLit Radar: a self-hosted biomedical literature radar* (v0.1.0) [Computer software]. 2026. https://github.com/your-org/medlit-radar

（发布到 GitHub 后请将示例地址替换为实际仓库地址。）
