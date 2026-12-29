'use strict';

const fs = require('fs');
const path = require('path');
const http = require('http');
const https = require('https');
const { McpServer } = require('@modelcontextprotocol/sdk/server/mcp.js');
const { z } = require('zod');

const fileService = require('./fileService');
const logger = require('./logger');
const { callTool } = require('./tools');

const responseRuleSchema = z.object({
  location: z.enum(['query', 'body', 'path', 'xml']).describe('参数位置：query/body/path/xml（xml 仅 SOAP 接口生效）'),
  field: z.string().describe('参数名，支持嵌套点路径，如 outPresId、input.req_info.pres_no'),
  value: z.string().describe('精确匹配的值（按字符串比较），如 A、B、123'),
  response_body: z.string().describe('命中后返回的数据：非 SOAP 接口必须是合法 JSON 字符串，SOAP 接口必须是合法 XML 字符串')
});

const RESPONSE_RULES_DESC = '条件返回规则数组（可选）。按顺序做单参数精确匹配，命中第一条即返回该规则的 response_body；未配置或未命中时返回默认 response_body。';
const PARAMS_DESC = '入参定义数组。每项字段：name(必填), location(query/body/path/xml，顶层必填), type(string/number/boolean/object/array，必填), required(布尔), min_length, max_length, min_value, max_value, pattern(正则), description, children(object/array 的子参数数组，子参数无需 location)';
const HEADERS_DESC = '请求头校验数组，每项含 name(必填)、required(布尔，是否必填)、pattern(可选，正则表达式)';

function toMcpResult(result) {
  const ok = result && result.success !== false;
  return {
    content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
    isError: !ok
  };
}

function wrap(handler) {
  return async (args) => {
    try {
      const result = await handler(args);
      return toMcpResult(result);
    } catch (e) {
      return toMcpResult({ success: false, message: e.message || String(e) });
    }
  };
}

function performHttpRequest(baseUrl, { method = 'GET', path: reqPath = '/', query, headers = {}, body }) {
  return new Promise((resolve, reject) => {
    const url = new URL(reqPath, baseUrl.endsWith('/') ? baseUrl : baseUrl + '/');
    if (query && typeof query === 'object') {
      for (const [k, v] of Object.entries(query)) {
        if (v !== undefined && v !== null) url.searchParams.append(k, String(v));
      }
    }
    let payload = null;
    const reqHeaders = { ...headers };
    if (body !== undefined && body !== null && method.toUpperCase() !== 'GET') {
      if (typeof body === 'string') {
        payload = body;
      } else if (Buffer.isBuffer(body)) {
        payload = body;
      } else {
        payload = JSON.stringify(body);
        const hasCt = Object.keys(reqHeaders).some((k) => k.toLowerCase() === 'content-type');
        if (!hasCt) reqHeaders['Content-Type'] = 'application/json';
      }
      reqHeaders['Content-Length'] = Buffer.byteLength(payload);
    }

    const isHttps = url.protocol === 'https:';
    const transport = isHttps ? https : http;
    const req = transport.request(
      {
        hostname: url.hostname,
        port: url.port || (isHttps ? 443 : 80),
        path: url.pathname + url.search,
        method: method.toUpperCase(),
        headers: reqHeaders,
        timeout: 20000
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let parsed = text;
          try { parsed = JSON.parse(text); } catch (e) { /* 非 JSON 原样返回 */ }
          resolve({ status: res.statusCode, headers: res.headers, body: parsed });
        });
      }
    );
    req.on('timeout', () => req.destroy(new Error('Mock 请求超时（20s）')));
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

function createMcpServer(options = {}) {
  const mockBaseUrl = options.mockBaseUrl || process.env.MOCK_BASE_URL || `http://127.0.0.1:${process.env.PORT || 3421}`;
  const server = new McpServer({
    name: 'agent-api-test',
    version: '1.0.0'
  });

  server.registerTool('listConfigs', {
    description: '获取所有已配置的 Mock API 接口列表',
    inputSchema: {},
    annotations: { readOnlyHint: true }
  }, wrap(() => callTool('listConfigs', {})));

  server.registerTool('getConfig', {
    description: '根据 ID 获取单个 Mock API 接口的完整配置（含入参、请求头校验、条件返回规则）',
    inputSchema: {
      id: z.number().int().describe('接口配置的 ID')
    },
    annotations: { readOnlyHint: true }
  }, wrap((args) => callTool('getConfig', args)));

  const configFields = {
    name: z.string().describe('接口名称，如：用户登录'),
    path: z.string().describe('访问路径，必须以 / 开头，如：/api/auth/login'),
    method: z.enum(['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'SOAP']).describe('HTTP 方法；SOAP 接口实际以 POST + XML 报文收发'),
    response_body: z.string().describe('默认返回数据（规则未命中时的兜底）：SOAP 接口为合法 XML 字符串，其他为合法 JSON 字符串'),
    response_rules: z.array(responseRuleSchema).optional().describe(RESPONSE_RULES_DESC),
    response_status: z.number().int().min(100).max(599).optional().describe('HTTP 响应状态码，默认 200'),
    content_type: z.string().optional().describe('响应 Content-Type，默认 JSON 为 application/json; charset=utf-8，SOAP 为 text/xml; charset=utf-8'),
    error_format: z.string().describe('错误响应模板（JSON 或 SOAP XML 字符串），支持占位符 {{code}} {{message}} {{field}}'),
    description: z.string().optional().describe('接口备注说明'),
    source_file_id: z.number().int().optional().describe('关联的上传文件 ID（可选）'),
    params: z.array(z.record(z.string(), z.any())).optional().describe(PARAMS_DESC),
    headers: z.array(z.record(z.string(), z.any())).optional().describe(HEADERS_DESC)
  };

  server.registerTool('createConfig', {
    description: '创建一个新的 Mock API 接口配置。创建后外部即可通过对应 path 请求该接口。',
    inputSchema: configFields
  }, wrap((args) => callTool('createConfig', args)));

  server.registerTool('updateConfig', {
    description: '更新已存在的 Mock API 接口配置（只传需要修改的字段；response_rules 与 params 若传入会整体替换）。',
    inputSchema: {
      id: z.number().int().describe('要更新的接口配置 ID'),
      name: configFields.name.optional(),
      path: configFields.path.optional(),
      method: configFields.method.optional(),
      response_body: configFields.response_body.optional(),
      response_rules: z.array(responseRuleSchema).optional().describe(RESPONSE_RULES_DESC + ' 传 [] 清空；只想修改部分规则时请先 getConfig 合并后传完整数组；不传则保持原规则不变。'),
      response_status: configFields.response_status,
      content_type: configFields.content_type,
      error_format: configFields.error_format.optional(),
      description: configFields.description,
      source_file_id: z.number().int().nullable().optional().describe('挂载的上传文件 ID（传 null 解绑）'),
      params: configFields.params,
      headers: configFields.headers
    }
  }, wrap((args) => callTool('updateConfig', args)));

  server.registerTool('deleteConfig', {
    description: '删除指定的 Mock API 接口配置',
    inputSchema: {
      id: z.number().int().describe('要删除的接口配置 ID')
    },
    annotations: { destructiveHint: true }
  }, wrap((args) => callTool('deleteConfig', args)));

  server.registerTool('listFiles', {
    description: '获取已上传的参考文档/接口文件列表',
    inputSchema: {},
    annotations: { readOnlyHint: true }
  }, wrap(() => callTool('listFiles', {})));

  server.registerTool('getFile', {
    description: '查看某个上传文件的 Markdown 内容',
    inputSchema: {
      id: z.number().int().describe('文件 ID')
    },
    annotations: { readOnlyHint: true }
  }, wrap((args) => callTool('getFile', args)));

  server.registerTool('ingestTextFile', {
    description: '将文本形式的接口文档/说明保存到项目的文件库中（会入库并生成 Markdown），之后可通过 getFile 读取或挂载到接口配置',
    inputSchema: {
      name: z.string().optional().describe('文件名，如 api-doc.md，默认 pasted.txt'),
      content: z.string().min(1).describe('文本内容'),
      description: z.string().optional().describe('文件描述')
    }
  }, wrap(async (args) => {
    const file = await fileService.ingestTextContent(args.content, args.name || 'pasted.txt', args.description || '');
    return { success: true, data: file };
  }));

  server.registerTool('convertFile', {
    description: '将本地文件（docx/pdf/pptx/xlsx/图片/文本等）转换为 Markdown，不写入数据库，直接返回转换结果',
    inputSchema: {
      filePath: z.string().describe('服务端本地文件绝对路径'),
      filename: z.string().optional().describe('可选，指定文件名（含扩展名），默认取 filePath 的文件名')
    },
    annotations: { readOnlyHint: true }
  }, wrap(async (args) => {
    const resolved = path.resolve(args.filePath);
    const buffer = fs.readFileSync(resolved);
    if (buffer.length > 50 * 1024 * 1024) {
      throw new Error('文件超过 50MB 上限');
    }
    const filename = args.filename || path.basename(resolved);
    const result = await fileService.convertBuffer(buffer, filename);
    return { success: true, data: { filename, ...result } };
  }));

  server.registerTool('testMockRequest', {
    description: '向 Mock 服务发送一次真实的 HTTP 请求以测试接口配置和参数校验是否生效',
    inputSchema: {
      method: z.enum(['GET', 'POST', 'PUT', 'DELETE', 'PATCH']).optional().describe('HTTP 方法，默认 GET（测试 SOAP 接口请用 POST 并在 body 传 XML 字符串）'),
      path: z.string().describe('请求路径，如 /api/auth/login'),
      query: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional().describe('Query 参数键值对'),
      headers: z.record(z.string(), z.string()).optional().describe('请求头键值对'),
      body: z.any().optional().describe('请求体：对象会自动 JSON 序列化；字符串按原文发送（如 XML）')
    },
    annotations: { readOnlyHint: true }
  }, wrap(async (args) => {
    const result = await performHttpRequest(mockBaseUrl, args);
    return { success: true, data: result };
  }));

  server.registerTool('getMockLogs', {
    description: '查询 Mock 接口的访问日志（按时间倒序），用于排查外部请求为什么返回错误或规则未命中',
    inputSchema: {
      limit: z.number().int().min(1).max(100).optional().describe('返回条数，默认 20，最大 100'),
      offset: z.number().int().min(0).optional().describe('分页偏移量，默认 0'),
      date: z.string().optional().describe('日期过滤，格式 YYYY-MM-DD（UTC+8），不传不限日期'),
      pathLike: z.string().optional().describe('路径模糊匹配关键字，如 /api/auth')
    },
    annotations: { readOnlyHint: true }
  }, wrap(async (args) => ({
    success: true,
    data: logger.getLogs({
      limit: args.limit || 20,
      offset: args.offset || 0,
      date: args.date || '',
      pathLike: args.pathLike || ''
    })
  })));

  return server;
}

module.exports = { createMcpServer };
