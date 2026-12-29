'use strict';

// Stdio 模式下 stdout 只能输出 MCP 协议报文，防止依赖库的日志污染协议流
console.log = (...args) => console.error(...args);

const { StdioServerTransport } = require('@modelcontextprotocol/sdk/server/stdio.js');
const { createMcpServer } = require('./src/mcpServer');

async function main() {
  const server = createMcpServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error('[mcp] stdio server started');
}

main().catch((err) => {
  console.error('[mcp] 启动失败:', err);
  process.exit(1);
});
