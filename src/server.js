#!/usr/bin/env node
import path from 'node:path';
import { loadDotEnv } from './lib/env.js';
import { loadConfig } from './config.js';
import { createRuntime } from './runtime.js';
import { createApp } from './app.js';

loadDotEnv(path.resolve(process.cwd(), '.env'));

const config = loadConfig(process.env);
const runtime = createRuntime(config);
const app = createApp({ config, feedService: runtime.feedService });
const server = app.createServer();

server.on('error', (err) => {
  if (err && err.code === 'EADDRINUSE') {
    console.error(`端口 ${config.port} 已被占用，请设置 PORT 环境变量后重试。`);
  } else {
    console.error('服务启动失败：', err && err.message ? err.message : String(err));
  }
  process.exitCode = 1;
});

server.listen(config.port, config.host, () => {
  const features = runtime.feedService.features();
  console.log(`MedLit Radar v${config.version} 已启动：http://${config.host}:${config.port}`);
  console.log(`PubMed: 已启用 | 标题翻译: ${features.translation ? '已启用' : '未配置'} | EasyScholar 指标: ${features.easyscholar ? '已启用' : '未配置'}`);
});

function shutdown(signal) {
  console.log(`\n收到 ${signal}，正在关闭服务…`);
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(1), 3000).unref();
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
