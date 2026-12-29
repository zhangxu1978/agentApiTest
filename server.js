'use strict';

const path = require('path');
const express = require('express');

require('./src/db'); // init DB
const adminRouter = require('./src/routes/admin');
const agentRouter = require('./src/routes/agent');
const filesRouter = require('./src/routes/files');
const convertRouter = require('./src/routes/convert');
const mcpRouter = require('./src/routes/mcp');
const mockRouter = require('./src/routes/mock');

const app = express();
const PORT = process.env.PORT || 3421;

app.use(express.json({ limit: '5mb' }));
app.use(express.urlencoded({ extended: true, limit: '5mb' }));
// SOAP 请求体：text/xml / application/soap+xml 解析为字符串，交给 mock 路由处理
app.use(express.text({ type: ['text/xml', 'application/soap+xml'], limit: '5mb' }));

// Health check
app.get('/health', (req, res) => {
  res.json({ ok: true, status: 'up', uptime: process.uptime(), timestamp: Date.now() });
});

// Static admin UI
app.use(express.static(path.join(__dirname, 'src', 'public')));

// Admin REST API
app.use('/admin/api', adminRouter);

// Agent API
app.use('/agent', agentRouter);

// Files API
app.use('/files', filesRouter);

// Public conversion API (upload file → return markdown)
app.use('/api/convert', convertRouter);

// MCP server (Streamable HTTP, stateless)
app.use('/mcp', mcpRouter);

// Catch-all mock dispatcher (must be last)
app.use(mockRouter);

// Global error handler
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error('[error]', err);
  res.status(500).json({ ok: false, message: err.message || '服务器内部错误' });
});

app.listen(PORT, () => {
  console.log(`\n  agent-api-test running`);
  console.log(`  Admin UI : http://localhost:${PORT}/`);
  console.log(`  Admin API: http://localhost:${PORT}/admin/api/configs`);
  console.log(`  MCP (HTTP): http://localhost:${PORT}/mcp`);
  console.log(`  Mock APIs: registered dynamically from DB\n`);
});
