# MedLit Radar · 医学文献速递

> 自托管的生物医学文献雷达：检索 PubMed，生成中文标题，查询 EasyScholar 中科院分区与影响因子，支持阅读分诊、AI 速读、筛选排序与 Markdown / CSV 导出。

[![License: MIT](https://img.shields.io/badge/License-MIT-0f766e.svg)](LICENSE)
![Node.js >= 20](https://img.shields.io/badge/Node.js-%3E%3D%2020-2f6f5e.svg)
![Runtime dependencies: 0](https://img.shields.io/badge/runtime%20deps-0-b45309.svg)

MedLit Radar 是一个**独立、可单独部署**的开源项目，代码与数据均从零编写，不复制任何第三方项目的源码或数据集。它既可以直接作为个人/课题组的每日文献速递工具，也可以作为微信小程序「MED小屋」文献速递能力的参考后端。

仓库地址：<https://github.com/Simonnary/medlit-radar>

## 功能

- **PubMed 实时检索**：按关键词与时间范围（近 7 / 30 / 90 / 365 天）检索，E-utilities 分层拉取 `esearch → esummary → efetch`（摘要为 best-effort，失败不影响列表）。
- **中文标题翻译**：兼容 OpenAI Chat Completions 的任意模型服务（火山方舟 / DeepSeek / SiliconFlow 等），批量翻译标题并容忍模型输出的 JSON 噪声；未配置时自动降级，不阻塞英文文献列表。
- **期刊指标**：调用 EasyScholar Open API 获取中科院升级版分区、Top 标记、影响因子与 JCR 分区；未收录、未配置、限流、额度不足等状态都有明确 UI 反馈，不编造数值。
- **省额度设计**：同一期刊 30 天本地 JSON 缓存（仅缓存 `ok` / `not_found`）；`40006` 限流指数退避重试；逐条查询而非并发轰炸；单次最多 15 个唯一期刊。
- **阅读分诊**：收藏 / 待读 / 已读 / 忽略四种状态，保存在浏览器 `localStorage`，支持按分诊筛选。
- **筛选与排序**：中科院 1–4 区 / 未收录、影响因子 ≥ 5 / 10 / 20、时间范围、阅读分诊；排序支持最新发表、IF 降序、中科院分区优先。
- **AI 速读**：按需对单篇文献生成 2–3 条中文要点；仅基于标题与摘要，摘要缺失时会明确提示。
- **导出**：当前筛选结果一键导出为 Markdown 或带 BOM 的 CSV（Excel 友好）。
- **隐私与安全**：所有 Key 仅存在服务端 `.env`，不会进入浏览器、日志、接口响应或缓存文件；响应带 CSP、`X-Frame-Options: DENY`、`nosniff` 等安全头；请求体上限 64 KB，静态目录防路径穿越。
- **零运行依赖**：仅需 Node.js 20+ 原生 `http` / `fetch` / ESM，无数据库、无构建步骤。

## 快速开始

环境要求：Node.js >= 20（已在 Node 22 实测）。

```bash
# 1. 进入项目目录
cd medlit-radar

# 2. 准备配置（.env 已被 gitignore，不会提交）
cp .env.example .env
# 编辑 .env，至少填写 EASYSCHOLAR_SECRET_KEY 与 LLM_* 才会开启对应增强功能；
# 不填任何 Key 也可以只用 PubMed 基础检索。

# 3. 启动
npm start
# 打开 http://127.0.0.1:8787
```

开发时可用热重启：

```bash
npm run dev
```

> 本项目没有第三方运行依赖，无需先执行 `npm install`。`package.json` 里也没有安装脚本。

## 配置项

配置来自环境变量与项目根目录的 `.env`（`src/lib/env.js` 自带轻量解析，不依赖 dotenv；已存在的环境变量优先，方便容器/CI 注入）。

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | 监听地址；对外暴露时建议放在反向代理之后 |
| `PORT` | `8787` | 监听端口（1–65535） |
| `DATA_DIR` | `.data` | 本地缓存目录（EasyScholar 指标缓存） |
| `FEED_CACHE_TTL_MS` | `600000` | 检索结果内存缓存时间（默认 10 分钟） |
| `REQUEST_TIMEOUT_MS` | `15000` | PubMed / EasyScholar 请求超时（1000–60000 ms） |
| `NCBI_TOOL` | `medlit-radar` | NCBI 要求的工具标识 |
| `NCBI_EMAIL` | 空 | NCBI 建议填写的联系邮箱 |
| `NCBI_API_KEY` | 空 | 可选，提高 PubMed 配额 |
| `PUBMED_BASE_URL` | NCBI 官方地址 | 仅代理/测试时覆盖 |
| `EASYSCHOLAR_SECRET_KEY` | 空 | EasyScholar Open API Key；为空时卡片显示「未配置」 |
| `EASYSCHOLAR_ENDPOINT` | 官方端点 | 仅代理/测试时覆盖 |
| `LLM_BASE_URL` | 空 | OpenAI 兼容接口地址，如 `https://ark.cn-beijing.volces.com/api/v3` |
| `LLM_API_KEY` | 空 | 模型服务 Key；仅服务端使用 |
| `LLM_MODEL` | 空 | 模型名，如 `doubao-seed-evolving`、`deepseek-chat` |
| `LLM_TIMEOUT_MS` | `45000` | 单次模型请求超时（5000–120000 ms） |

**降级策略**：未配置 EasyScholar 或 LLM 时服务仍可正常工作；前端会显示配置提示，文献卡片上的指标/中文标题显示为「未配置 / 暂不可用」，不会假装有值。LLM 遇到网络/超时/429/5xx 会自动重试（默认 800 ms、1800 ms），EasyScholar 遇到 40006 按 700 ms、1500 ms 重试。

## 工作流程与架构

```
medlit-radar/
├─ src/
│  ├─ server.js                 # 启动入口：读 .env、监听、优雅关闭
│  ├─ runtime.js                # 组装 PubMed / EasyScholar / Translator / FeedService
│  ├─ app.js                    # 原生 HTTP 路由、静态文件、安全头、错误处理
│  ├─ config.js                 # 环境变量 → 强类型配置（永不出站密钥）
│  ├─ providers/
│  │  ├─ pubmed.js              # E-utilities 检索、摘要 XML 解析、重试
│  │  ├─ easyscholar.js         # 期刊指标查询、解析、文件缓存、限流退避
│  │  └─ translator.js          # OpenAI 兼容翻译 + AI 速读、JSON 容错
│  ├─ services/feed.js          # 检索→缓存→增强→速读的业务编排
│  └─ lib/                      # env / http / cache / text / errors
├─ public/
│  ├─ index.html                # 无内联脚本/事件，CSP 友好
│  ├─ styles.css                # 深绿/暖白学术风响应式样式
│  ├─ app.js                    # 原生 ES Module 交互
│  └─ lib/filters.js            # 筛选/排序/导出纯函数（浏览器与 Node 测试共用）
├─ scripts/
│  ├─ smoke.js                  # 真实网络冒烟（PubMed + EasyScholar + LLM）
│  ├─ check-public.js           # 前端 HTML/JS 静态一致性检查
│  └─ test-helpers.js           # 测试用 fetch / 响应工厂
├─ test/                        # node:test 离线单元测试（45 项）
├─ docs/INSPIRATION.md          # 开源项目调研与借鉴边界
├─ THIRD_PARTY_NOTICES.md
├─ SECURITY.md
└─ CONTRIBUTING.md
```

请求流程：

1. `POST /api/feed`：校验参数 → 查 10 分钟内存缓存（`refresh: true` 跳过）→ 调 PubMed 获取 PMID 列表、summary 与 best-effort 摘要 → 返回基础卡片与 `meta.needsEnrich`。
2. `POST /api/enrich`：前端拿到基础列表后并行调用；服务端并行执行「标题翻译」与「EasyScholar 指标查询」，返回补丁与可展示的 `warnings`，部分失败不影响其他字段。
3. `POST /api/insight`：用户点击「AI 速读」时按需生成，结果保存在内存中，同一 PMID 再次请求直接命中缓存。
4. 筛选 / 排序 / 阅读分诊 / 导出全部在浏览器端完成，不需要额外请求。

## API

所有接口返回 `Cache-Control: no-store`；错误统一为 `{ "ok": false, "error": { "code", "message" } }`。

### `GET /api/health`

```json
{
  "ok": true,
  "name": "medlit-radar",
  "version": "0.1.0",
  "features": { "translation": true, "easyscholar": true }
}
```

只返回功能是否开启，不返回任何密钥值。

### `POST /api/feed`

请求：`{ "query": "semaglutide", "days": 30, "limit": 10, "refresh": false }`

- `query` 必填，1–160 字符；
- `days` 仅支持 `7 / 30 / 90 / 365`；
- `limit` 为 1–20 的整数；
- `refresh: true` 跳过内存缓存重新向 PubMed 拉取。

响应：`{ ok: true, items: [...], meta: { query, days, limit, count, cached, fetchedAt, updatedAt, features, needsEnrich } }`。

条目字段：`pmid, title, titleZh, journal, journalAbbr, pubDate, authors, authorText, doi, url, abstract, translationStatus, rank, insight`。

`rank`：`{ status: "pending|ok|not_found|error|unconfigured", casZone, casText, casTop, impactFactor, jcrQuartile, code?, message? }`。

### `POST /api/enrich`

请求：`{ "pmids": ["43249148"], "retryErrors": false }`（最多 30 个 PMID，去重并校验数字格式）。

响应：

```json
{
  "ok": true,
  "patches": [
    {
      "pmid": "43249148",
      "titleZh": "……",
      "translationStatus": "done",
      "rank": { "status": "ok", "casZone": 2, "casText": "医学2区", "casTop": false, "impactFactor": 5.3, "jcrQuartile": "Q1" },
      "insight": ""
    }
  ],
  "warnings": { "translation": null, "metrics": null },
  "meta": { "enriched": 1, "features": { "translation": true, "easyscholar": true } }
}
```

### `POST /api/insight`

请求：`{ "pmid": "43249148" }`（需要该 PMID 已在本次服务进程的检索结果中）。未配置 LLM 返回 503，上游模型失败返回 502，未知 PMID 返回 404。

响应：`{ "ok": true, "pmid": "43249148", "insight": "• 要点一\n• 要点二", "cached": false }`。

## 测试与验收

```bash
npm test                 # 45 项离线单元测试（node:test，无网络、无密钥）
npm run check:public     # 校验前端 id 引用、资源引用、无内联事件
npm run smoke            # 真实网络冒烟：需本地 .env 配置可用
```

`npm run smoke` 会在随机端口启动一个临时服务，真实检索 `semaglutide`（可用 `SMOKE_QUERY` / `SMOKE_DAYS` / `SMOKE_LIMIT` 调整），并输出不含密钥的摘要：条目数、中文标题数量、指标成功数、首篇中文标题与 AI 速读预览。默认不依赖真实网络的 CI 只跑 `npm test` 与 `npm run check:public`。

本机实测（2026-12-30，PowerShell / Node 22）：`npm test` 45/45 通过；`npm run smoke` 4/4 中文标题、4/4 期刊指标、AI 速读正常；无头 Chrome 渲染截图确认桌面端布局正常。

## 部署建议

- **单机**：Node.js 20+ 直接 `npm start`，用 systemd / pm2 守护；或使用仓库内 `Dockerfile`：

  ```bash
  docker build -t medlit-radar .
  docker run -d --name medlit-radar -p 8787:8787 --env-file .env medlit-radar
  ```

- **公网暴露前**：本项目没有多用户鉴权与限流，建议放在 Nginx / Caddy 等反向代理之后，加 HTTPS、访问控制与速率限制，避免 LLM / EasyScholar 配额被滥用。
- **缓存目录**：`DATA_DIR` 需可写以保存 EasyScholar 30 天缓存；容器部署时挂载卷可保留缓存。
- **微信小程序对接**：小程序不能直接携带服务端 Key 调第三方；可将本项目作为自托管 API 网关部署到 HTTPS 域名并加入小程序 `request` 合法域名（具体合规与备案请以微信公众平台要求为准）。本项目未内置面向小程序的鉴权，正式上线前请增加登录/签名与限流层。

## 数据来源与声明

- 文献元数据与摘要来自 **NCBI PubMed E-utilities**，请遵守 NCBI 使用条款并配置 `NCBI_TOOL` / `NCBI_EMAIL`（可选 `NCBI_API_KEY`）。
- 期刊分区、影响因子来自 **EasyScholar Open API**，请遵守其服务条款与额度限制；指标仅供科研参考，以官方发布为准。
- 中文标题与 AI 速读由用户自行配置的模型服务生成，可能存在误译或遗漏，**不构成诊疗建议**；临床与科研决策请查阅原文。
- 本项目只获取公开元数据与摘要，不抓取、不存储论文全文。

## 开源协议与致谢

本项目基于 [MIT License](LICENSE) 开源。项目在立项时调研了多个开源文献工具，仅借鉴产品概念与架构思路，未复制任何第三方代码、测试或数据；详见 [docs/INSPIRATION.md](docs/INSPIRATION.md) 与 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。

安全披露流程见 [SECURITY.md](SECURITY.md)，参与贡献见 [CONTRIBUTING.md](CONTRIBUTING.md)。
