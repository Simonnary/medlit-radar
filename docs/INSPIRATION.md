# 开源项目调研与借鉴边界

MedLit Radar 立项前调研了 GitHub 上可合法借鉴的文献检索/阅读工具。**本项目所有源码、测试、样式与文案均为独立编写**，未复制、未改写、未 vendoring 下列任何项目的代码、测试、文档文本或数据集。调研只用于理解产品形态、架构分层和交互思路。

## 候选项目与借鉴点

| 项目 | 许可证 | 调研时参考 commit | 调研时 stars | 借鉴的概念 | 未采用的内容 |
| --- | --- | --- | --- | --- | --- |
| [drpwchen/paper-radar](https://github.com/drpwchen/paper-radar) | MIT | `6fab1e0` | 109 | 「个人文献雷达 + 阅读分诊（收藏/待读/已读/忽略）」工作流；多源抓取与去重思路 | Python 代码、RSS/网页抓取实现、前端模板、数据文件 |
| [cyanheads/pubmed-mcp-server](https://github.com/cyanheads/pubmed-mcp-server) | Apache-2.0 | `046f32c` | 182 | PubMed/Europe PMC 检索分层、结构化元数据与摘要处理、错误与重试语义 | TypeScript MCP server 代码、工具 schema、提示词文本 |
| [Dianel555/paper-search-mcp-nodejs](https://github.com/Dianel555/paper-search-mcp-nodejs) | MIT | `de5a35d` | 192 | Node.js Provider 分层、统一论文数据模型、限流/错误处理思路 | 源码、平台适配器、测试与配置 |
| [genomoncology/biomcp](https://github.com/genomoncology/biomcp) | MIT | `222fa4d` | 713 | 生物医学工具模块化、CLI 与服务复用分层 | Rust 代码、工具实现、数据集 |
| [JetBrains-Research/pubtrends](https://github.com/JetBrains-Research/pubtrends) | Apache-2.0 | `3f1345a` | 50 | PubMed 检索与文献趋势探索的产品思路 | Jupyter notebook、分析代码与数据 |

> 上表 commit 与 stars 为 2026-12-30 调研时的快照，仅用于说明调研来源；如项目后续变化，以各仓库当前页面为准。

## 评估后未采用的项目类型

调研中排除了以下候选，未参考其代码与数据：

- **无 LICENSE 或未明确授权**的仓库：默认保留全部权利，不复制；
- **GPL-3.0 / AGPL-3.0** 仓库：与 MIT 发布目标不兼容或网络分发义务过重，不作为代码/文本来源；
- 打包了 **受限制第三方数据集** 的仓库（如需要单独订阅/授权才能再分发的引文索引数据）：不引入数据文件；
- 只提供爬虫脚本、使用方式可能违反目标站点条款的仓库：不采用。

## 独立实现边界

- 后端使用 Node.js 原生 `http` / `fetch` / ESM 从零实现，无运行依赖、无框架、无代码片段拷贝。
- 前端为原生 HTML/CSS/ES Module，无 UI 框架、无模板复用。
- PubMed E-utilities、EasyScholar Open API、OpenAI 兼容 Chat Completions 均通过公开接口调用，没有复制第三方客户端库。
- 测试与辅助脚本全部为原创，测试夹具为手写样例，不包含真实患者数据或受版权保护的论文全文。
- 本项目为独立仓库 `medlit-radar`，与父级 MED小屋 仓库的文献速递实现相互独立；后续如需复用，按各自许可证与项目规范处理。
