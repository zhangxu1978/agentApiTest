'use strict';

const express = require('express');
const { StreamableHTTPServerTransport } = require('@modelcontextprotocol/sdk/server/streamableHttp.js');
const { createMcpServer } = require('../mcpServer');

const router = express.Router();

router.post('/', async (req, res) => {
  const server = createMcpServer();
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  res.on('close', () => {
    transport.close().catch(() => {});
    server.close().catch(() => {});
  });

  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (e) {
    console.error('[mcp] 请求处理失败:', e);
    if (!res.headersSent) {
      res.status(500).json({
        jsonrpc: '2.0',
        error: { code: -32603, message: e.message || 'Internal server error' },
        id: null
      });
    }
  }
});

function methodNotAllowed(req, res) {
  res.status(405).set('Allow', 'POST').json({
    jsonrpc: '2.0',
    error: { code: -32000, message: 'Method not allowed: 本服务使用无状态 Streamable HTTP，请通过 POST 请求 /mcp。' },
    id: null
  });
}

router.get('/', methodNotAllowed);
router.delete('/', methodNotAllowed);

module.exports = router;
