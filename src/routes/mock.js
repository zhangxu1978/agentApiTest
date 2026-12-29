'use strict';

const express = require('express');
const service = require('../configService');
const { validateRequest } = require('../validator');
const { parseSoapEnvelope } = require('../soap');
const { sendSuccess, sendError, sendRawError } = require('../response');
const logger = require('../logger');

const router = express.Router();

router.all('*', (req, res) => {
  if (req.path !== '/health') {
    // 在响应结束后记录状态码
    res.on('finish', () => logger.addLog(req, res.statusCode));
  }
  const config = service.getConfigByPath(req.method, req.path);
  if (!config) {
    return sendRawError(res, 404, { code: 'NOT_FOUND', message: `API ${req.method} ${req.path} 不存在` });
  }
  // SOAP 接口：解析请求报文挂到 req.xmlBody，供 validator 按 xml 位置取值
  if (config.method === 'SOAP') {
    try {
      req.xmlBody = parseSoapEnvelope(typeof req.body === 'string' ? req.body : '');
    } catch (e) {
      return sendError(res, config, {
        code: 'INVALID_XML',
        message: `SOAP 报文解析失败：${e.message}`,
        field: ''
      });
    }
  }
  const result = validateRequest(config, req);
  if (!result.ok) {
    const first = result.errors[0];
    return sendError(res, config, {
      code: first.code,
      message: first.message,
      field: first.field || ''
    });
  }
  return sendSuccess(res, config, req);
});

module.exports = router;