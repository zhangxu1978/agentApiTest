'use strict';

const { buildErrorXml, findXmlElement, DEFAULT_SOAP_CONTENT_TYPE } = require('./soap');

function applyPlaceholders(formatObj, ctx) {
  if (formatObj === null || formatObj === undefined) return formatObj;
  if (typeof formatObj === 'string') {
    return formatObj
      .replace(/\{\{code\}\}/g, ctx.code == null ? '' : String(ctx.code))
      .replace(/\{\{message\}\}/g, ctx.message == null ? '' : String(ctx.message))
      .replace(/\{\{field\}\}/g, ctx.field == null ? '' : String(ctx.field));
  }
  if (Array.isArray(formatObj)) {
    return formatObj.map((v) => applyPlaceholders(v, ctx));
  }
  if (typeof formatObj === 'object') {
    const out = {};
    for (const k of Object.keys(formatObj)) {
      out[k] = applyPlaceholders(formatObj[k], ctx);
    }
    return out;
  }
  return formatObj;
}

function buildErrorBody(errorFormatStr, code, message, field) {
  let parsed;
  try {
    parsed = JSON.parse(errorFormatStr);
  } catch (e) {
    parsed = { code: -1, message: 'error_format 配置不合法' };
  }
  return applyPlaceholders(parsed, { code, message, field });
}

function getRuleFieldValue(source, field) {
  if (!source || typeof source !== 'object') return undefined;
  if (Object.prototype.hasOwnProperty.call(source, field)) return source[field];
  return String(field).split('.').reduce((cur, key) => {
    if (!cur || typeof cur !== 'object' || !Object.prototype.hasOwnProperty.call(cur, key)) return undefined;
    return cur[key];
  }, source);
}

function findMatchingRule(config, req) {
  const rules = Array.isArray(config.response_rules) ? config.response_rules : [];
  for (const rule of rules) {
    let actual;
    if (rule.location === 'query') actual = getRuleFieldValue(req.query, rule.field);
    else if (rule.location === 'body') actual = getRuleFieldValue(req.body, rule.field);
    else if (rule.location === 'path') actual = getRuleFieldValue(req.params, rule.field);
    else if (rule.location === 'xml') actual = findXmlElement(req.xmlBody || {}, rule.field);
    if (actual !== undefined && actual !== null && String(actual) === String(rule.value)) {
      return rule;
    }
  }
  return null;
}

function sendSuccess(res, config, req) {
  const matched = req ? findMatchingRule(config, req) : null;
  const responseBody = matched ? matched.response_body : config.response_body;
  // SOAP 接口：response_body 为 XML，原样返回
  if (config.method === 'SOAP') {
    res.setHeader('Content-Type', config.content_type || DEFAULT_SOAP_CONTENT_TYPE);
    return res.status(config.response_status || 200).send(responseBody);
  }
  let body;
  try {
    body = JSON.parse(responseBody);
  } catch (e) {
    body = { raw: responseBody };
  }
  res.setHeader('Content-Type', config.content_type || 'application/json; charset=utf-8');
  res.status(config.response_status || 200).send(JSON.stringify(body));
}

function sendError(res, config, { code, message, field }) {
  // SOAP 接口：error_format 为 XML 模板，字符串替换占位符后原样返回
  if (config.method === 'SOAP') {
    const xml = buildErrorXml(config.error_format, code, message, field);
    res.setHeader('Content-Type', config.content_type || DEFAULT_SOAP_CONTENT_TYPE);
    return res.status(config.response_status || 200).send(xml);
  }
  const body = buildErrorBody(config.error_format, code, message, field);
  res.setHeader('Content-Type', config.content_type || 'application/json; charset=utf-8');
  res.status(config.response_status || 200).send(JSON.stringify(body));
}

function sendRawError(res, status, body) {
  res.status(status).json(body);
}

module.exports = { sendSuccess, sendError, sendRawError, buildErrorBody, findMatchingRule };
