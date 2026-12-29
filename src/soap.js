'use strict';

const { XMLParser, XMLValidator } = require('fast-xml-parser');

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@_',
  parseTagValue: true,
  trimValues: true
});

// 去掉命名空间前缀：soapenv:Body -> Body
function stripNs(key) {
  const i = String(key).indexOf(':');
  return i === -1 ? String(key) : String(key).slice(i + 1);
}

// 解析 SOAP 报文，返回整个 Envelope 对象；失败抛错
function parseSoapEnvelope(xmlString) {
  if (typeof xmlString !== 'string' || !xmlString.trim()) {
    throw new Error('请求体为空');
  }
  const check = XMLValidator.validate(xmlString);
  if (check !== true) {
    throw new Error(`XML 不合法: ${check.err && check.err.msg ? check.err.msg : '格式错误'}`);
  }
  return parser.parse(xmlString);
}

// 在解析后的 XML 对象树中按本地名深度优先查找元素
function findXmlElement(obj, name) {
  if (obj === null || obj === undefined || typeof obj !== 'object') return undefined;
  const target = String(name);
  for (const key of Object.keys(obj)) {
    if (key.startsWith('@_') || key === '#text') continue;
    const local = stripNs(key);
    if (local === target) return obj[key];
  }
  for (const key of Object.keys(obj)) {
    if (key.startsWith('@_') || key === '#text') continue;
    const child = obj[key];
    if (child !== null && typeof child === 'object') {
      if (Array.isArray(child)) {
        for (const item of child) {
          const found = findXmlElement(item, name);
          if (found !== undefined) return found;
        }
      } else {
        const found = findXmlElement(child, name);
        if (found !== undefined) return found;
      }
    }
  }
  return undefined;
}

// 轻量 XML 合法性检查（保存配置时用）
function isValidXml(str) {
  if (typeof str !== 'string' || !str.trim()) return false;
  return XMLValidator.validate(str) === true;
}

// SOAP 错误模板：字符串替换占位符后原样返回
function buildErrorXml(errorFormat, code, message, field) {
  return String(errorFormat || '')
    .replace(/\{\{code\}\}/g, code == null ? '' : String(code))
    .replace(/\{\{message\}\}/g, message == null ? '' : String(message))
    .replace(/\{\{field\}\}/g, field == null ? '' : String(field));
}

const DEFAULT_SOAP_CONTENT_TYPE = 'text/xml; charset=utf-8';

const SOAP_FAULT_TEMPLATE = `<?xml version="1.0" encoding="utf-8"?>
<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/">
  <soapenv:Body>
    <soapenv:Fault>
      <faultcode>{{code}}</faultcode>
      <faultstring>{{message}}</faultstring>
      <detail>
        <field>{{field}}</field>
      </detail>
    </soapenv:Fault>
  </soapenv:Body>
</soapenv:Envelope>`;

module.exports = {
  parseSoapEnvelope,
  findXmlElement,
  isValidXml,
  buildErrorXml,
  stripNs,
  DEFAULT_SOAP_CONTENT_TYPE,
  SOAP_FAULT_TEMPLATE
};
