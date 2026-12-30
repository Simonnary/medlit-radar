# Contributing to MedLit Radar

感谢愿意改进 MedLit Radar！这是一个保持**零运行依赖、原生 Node.js ESM + 原生前端**的小项目。

## 开发环境

- Node.js >= 20（推荐 22）
- Git
- 无需数据库；本地开发只需 `.env`（从 `.env.example` 复制，不要提交）

```bash
cp .env.example .env
npm run dev        # 热重启开发
npm test           # 离线单元测试
npm run check:public
npm run smoke      # 真实网络冒烟（需要有效 Key 或至少可访问 PubMed）
```

## 提交前检查

1. `npm test` 全部通过；
2. `npm run check:public` 通过；
3. 如改动了真实上游调用逻辑，尽量跑一次 `npm run smoke`（或说明未跑原因）；
4. 确认 `git diff` 不含任何真实密钥、`.env`、`.data/` 缓存或调试输出。

## 代码约定

- **语言与格式**：ESM（`import`/`export`），2 空格缩进，单引号，分号；沿用现有文件风格，不引入格式化工具依赖。
- **零依赖**：如非必要，不新增 npm 运行依赖；确需新增时请在 PR 说明理由、许可证与安全影响。
- **Provider 边界**：外部服务调用放在 `src/providers/`，返回统一、可序列化、不含密钥的结构；业务编排放在 `src/services/`；HTTP 细节留在 `src/app.js` 与 `src/lib/`。
- **错误语义**：用户输入错误用 `AppError`（4xx）；上游失败转换为可读消息与 502/503；不要把底层密钥、URL 密钥参数或堆栈暴露给客户端。
- **前端安全**：动态文本必须经 `escapeHtml`；不要添加内联 `<script>`、内联事件属性或 `eval` / `new Function`；CSP 由服务端统一下发。
- **测试**：新增/修复行为必须附带离线 `node:test` 测试；测试不得依赖真实网络或真实密钥（用注入的假 `fetchImpl`、临时目录、`sleep: async () => {}`）。
- **文案**：面向用户的中文文案保持清晰、克制；区分「未收录 / 未配置 / 暂不可用 / 查询中」，不编造分区或影响因子。

## 提交信息

使用简洁的 Conventional Commits 前缀，例如：

- `feat: 新增按作者筛选`
- `fix: 修复 EasyScholar 40006 重试判断`
- `docs: 补充部署说明`
- `test: 覆盖 enrich 重试分支`

一次提交聚焦一件事；不要混入格式化无关文件的改动。

## PR 描述建议

- 改动动机与用户可见变化；
- 关键实现决策/取舍；
- 验证方式与结果（`npm test`、`npm run smoke`、浏览器截图等）；
- 是否涉及配置项、API 契约或缓存格式变更（如有，请同步 README 与 `.env.example`）；
- 确认没有提交密钥或 `.env`。

## 许可证

提交贡献即表示你同意以 [MIT License](LICENSE) 授权你的贡献，并确认贡献为你本人原创或你有权提交。
