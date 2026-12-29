# SOAP (WebService) 端口支持方案

## Summary

在现有 Mock 工具中增加 SOAP 接口支持。采纳用户的思路：**HTTP 方法下拉框新增 `SOAP` 选项**，同时**入参「位置」下拉框新增 `xml` 选项**。`SOAP` 接口本质上仍是 `POST` 请求（请求体为 XML 报文），服务端按 POST + path 匹配配置，解析 SOAP Envelope，用 `location=xml` 的入参定义校验 XML 内的元素，响应返回配置的 XML 报文（成功/错误均为 XML，错误用 SOAP Fault 模板）。

## 核心设计决策

| 问题           | 决策                                                                                                                 |
| ------------ | ------------------------------------------------------------------------------------------------------------------ |
| SOAP 请求如何到达？ | SOAP 接口在 DB 中 `method='SOAP'`，Mock 分发时视为 `POST` 匹配；请求 `Content-Type: text/xml` 或 `application/soap+xml`            |
| 入参如何定义？      | 复用现有「入参定义」表格，位置新增 `xml`：顶层 `xml` 参数按**标签名（忽略命名空间前缀）在 Envelope 中递归查找**，children 对应子标签；重复标签自动映射为 array               |
| 响应如何配置？      | `method=SOAP` 时 `response_body` 为 **XML 字符串**（跳过 JSON 校验，改为 XML 合法性校验），`content_type` 默认 `text/xml; charset=utf-8` |
| 错误响应？        | `method=SOAP` 时 `error_format` 为 **XML 模板**（默认给 SOAP Fault 模板），`{{code}}/{{message}}/{{field}}` 占位符改为字符串替换后原样返回    |
| XML 解析依赖     | 新增 `fast-xml-parser`（纯 JS，无原生编译，兼容现有 better-sqlite3 环境即可装）                                                         |
| AI 助手        | agent 工具 schema 的 method enum 加入 SOAP，系统提示词同步说明 xml 位置                                                             |

## Current State Analysis

* 方法枚举散布在：[configService.js](d:/work/work/git/tools/agentApiTest/src/configService.js#L5) `ALLOWED_METHODS`、[index.html](d:/work/work/git/tools/agentApiTest/src/public/index.html#L68-L74) 下拉框、[agentService.js](d:/work/work/git/tools/agentApiTest/src/agentService.js#L60) 工具 schema
* 位置枚举：[configService.js](d:/work/work/git/tools/agentApiTest/src/configService.js#L6) `ALLOWED_LOCATIONS = ['query','body','path']`；前端 [app.js](d:/work/work/git/tools/agentApiTest/src/public/app.js#L287) 硬编码 `select(['query','body','path'],...)`
* 校验：[validator.js](d:/work/work/git/tools/agentApiTest/src/validator.js#L175-L196) `validateParamsTree` 按 location 取值后走 `validateNode` 递归校验（required/type/长度/范围/pattern），`xml` 位置可无缝接入
* Mock 分发：[mock.js](d:/work/work/git/tools/agentApiTest/src/routes/mock.js#L11-L30) `getConfigByPath(req.method, req.path)` 按 method+path 精确匹配；[server.js](d:/work/work/git/tools/agentApiTest/server.js#L16-L17) 只装了 json/urlencoded 解析器，`text/xml` 不会被解析（body 原文可拿到）
* 响应：[response.js](d:/work/work/git/tools/agentApiTest/src/response.js#L34-L49) `sendSuccess`/`sendError` 都走 `JSON.parse` + 占位符替换
* 测试调用：[app.js](d:/work/work/git/tools/agentApiTest/src/public/app.js#L488-L522) 用 JSON body fetch
* DB：`api_configs.method` 是文本列，无需 schema 变更

## Proposed Changes

### 1. `package.json` — 新增依赖

* `fast-xml-parser`：解析请求 SOAP 报文 + 服务端校验 XML 合法性

### 2. `server.js` — 注册 XML 请求体解析

在 json/urlencoded 之后加：

```js
app.use(express.text({ type: ['text/xml', 'application/soap+xml'], limit: '5mb' }));
```

这样 SOAP 请求的 `req.body` 是 XML 字符串。

### 3. 新建 `src/soap.js` — SOAP/XML 工具模块

* `parseSoapEnvelope(xmlString)`：fast-xml-parser 解析（`parseTagValue: true, trimValues: true, ignoreAttributes: false`），返回整个 Envelope 对象；解析失败抛错
* `findXmlElement(obj, name)`：按**本地名**（去 `ns:` 前缀）深度优先查找元素，供 validator 用
* `stripNs(key)`：`soapenv:Body` → `Body`
* `isValidXml(str)`：用 `XMLValidator.validate` 做轻量合法性检查（保存配置时用）
* `buildErrorXml(errorFormat, code, message, field)`：字符串替换 `{{code}}/{{message}}/{{field}}`
* `buildTestEnvelope(params)`：**前端**生成测试报文用不到（前端自己拼），此函数可不做，前端用模板字符串拼

### 4. `src/configService.js` — 枚举与校验

* `ALLOWED_METHODS` 增加 `'SOAP'`
* `ALLOWED_LOCATIONS` 增加 `'xml'`
* `validateConfigPayload`：
  * `response_body`：当 `method==='SOAP'` 时改为「非空字符串 + XML 合法（XMLValidator）」，否则维持 JSON 校验
  * `error_format`：当 `method==='SOAP'` 时改为「非空字符串 + XML 合法」，否则维持 JSON 校验
* `createConfig`：`content_type` 默认值按 method 区分——SOAP → `text/xml; charset=utf-8`，其余维持 JSON
* 新增 `getConfigByPathFlexible(method, path)`：按 path 查所有行，命中规则为 `(row.method === 'SOAP' ? 'POST' : row.method) === method.toUpperCase()`；`getConfigByPath` 保留兼容（内部改调 flexible 逻辑或保留原实现）

### 5. `src/validator.js` — 支持 xml 位置

* `validateParamsTree` 增加 `else if (p.location === 'xml')` 分支：`source = req.xmlBody`（由 mock.js 预先解析好塞上），`value = findXmlElement(req.xmlBody, p.name)`，未找到则 value 为 undefined（走现有 REQUIRED 逻辑）
* 新增 `xmlTypeMatches(raw, type)`：XML 文本值是 string，需宽松判断——`number`：`typeof raw === 'number' || /^\d+(\.\d+)?$/.test(raw)`；`boolean`：`typeof raw === 'boolean' || ['true','false'].includes(raw)`；string/object/array 同现有逻辑（fast-xml-parser 的 `parseTagValue` 已会把纯数字文本转 number）。`validateNode` 内的类型检查通过参数注入或包一层区分

### 6. `src/routes/mock.js` — 分发与解析

* 改用 `getConfigByPathFlexible(req.method, req.path)`
* 命中 `config.method === 'SOAP'` 时：
  * `req.body` 为空 → `req.xmlBody = {}`（让 required 校验自然报错）
  * 否则 `try { req.xmlBody = parseSoapEnvelope(req.body) } catch → sendError(res, config, { code:'INVALID_XML', message:'SOAP 报文解析失败', field:'' })`
* 非 SOAP 走原逻辑不动

### 7. `src/response.js` — SOAP 响应分支

* `sendSuccess`：`config.method === 'SOAP'` → 不 JSON.parse，直接 `res.type(config.content_type || 'text/xml; charset=utf-8').status(...).send(config.response_body)`
* `sendError`：SOAP → `buildErrorXml(config.error_format, ...)` 原样发送（XML）；非 SOAP 维持 JSON 占位符逻辑

### 8. `src/public/index.html` — 表单与测试弹窗

* `#f-method` 增加 `<option>SOAP</option>`
* 测试弹窗增加 SOAP 专用区块（默认 hidden）：`<textarea id="t-soap-body">`，标签「SOAP 请求报文 (XML)」；选中 SOAP 接口时隐藏 t-body/t-query 的 body 部分、显示它

### 9. `src/public/app.js` — 前端逻辑

* 位置下拉：`select(['query','body','path'],...)` → 增加 `'xml'`
* 切换 method=SOAP 时：
  * `#f-content-type` 自动填 `text/xml; charset=utf-8`（用户仍可改）
  * response\_body/error\_format 的实时 JSON 校验切换为 XML 校验（浏览器 `DOMParser`，`parsererror` 判定非法）
  * error\_format 为空时自动填 SOAP Fault 模板：
    ```xml
    <soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/">
      <soapenv:Body><soapenv:Fault><faultcode>{{code}}</faultcode><faultstring>{{message}}</faultstring><detail><field>{{field}}</field></detail></soapenv:Fault></soapenv:Body>
    </soapenv:Envelope>
    ```
* 列表/详情的 method 徽标：`method-${c.method}` 自动得到 `method-SOAP`
* 测试调用（`openTestModal`/`doTest`）：
  * SOAP 时预填 `#t-soap-body`：根据 draft 中 `location='xml'` 的顶层参数自动生成 Envelope（Body 内操作元素名取 path 最后一段，参数作子标签，number→0、boolean→true、其他→空字符串；object/array 按 children 递归）
  * 发送：`method: 'POST'`、headers `Content-Type: text/xml; charset=utf-8`、body 为报文原文；展示响应原文

### 10. `src/public/style.css` — 徽标配色

* 增加 `.method-SOAP { ... }`（选一个区别于现有方法簇的颜色）

### 11. `src/agentService.js` — AI 助手同步

* `createConfig`/`updateConfig` 工具 schema：`method` description 与 enum 增加 `SOAP`；`params` description 说明 `location` 可选 `query/body/path/xml`（xml 仅 SOAP 接口）
* 系统提示词「接口配置参数说明」同步更新：method 可选值加 SOAP，并注明 SOAP 接口 `response_body`/`error_format` 是 XML 字符串

## Assumptions & Decisions

* 不做 WSDL 解析/生成（保持工具轻量，后续可加「上传 WSDL 自动生成入参定义」作为增强）
* SOAP 响应为静态预设 XML，不做请求参数回显占位符（如需要后续再加）
* 入参 `xml` 位置按标签名匹配，不支持 XPath；命名空间前缀忽略
* 已有配置数据无需迁移（method 为文本列，新增枚举值向后兼容）

## Verification

1. `npm install fast-xml-parser`（装依赖）
2. `node server.js` 启动
3. 前端新建 SOAP 接口：方法选 SOAP、路径 `/soap/user`、定义 xml 入参（如 `username` string 必填、`age` number）、response\_body 填一段 XML、error\_format 用 Fault 模板，保存成功
4. 用 `curl.exe`（Windows 环境，注意不用 `&&` 连写）发正常报文：
   ```
   curl.exe -X POST http://localhost:3421/soap/user -H "Content-Type: text/xml" --data "<soapenv:Envelope xmlns:soapenv=\"http://schemas.xmlsoap.org/soap/envelope/\"><soapenv:Body><username>tom</username><age>18</age></soapenv:Body></soapenv:Envelope>"
   ```
   预期：返回配置的 XML，状态 200
5. 缺 `username` → 返回 SOAP Fault XML，`{{message}}` 已替换为「username 必填」
6. 传 `age=abc` → 报 `TYPE_ERROR`
7. 发非法 XML → 返回 `INVALID_XML` 错误
8. 前端「测试调用」：选 SOAP 接口弹出 XML 报文编辑框（已自动生成），发起调用结果正确
9. AI 助手对话：「帮我创建一个 SOAP 接口」能创建成功（method=SOAP、xml 入参）
10. 回归：原 GET/POST JSON 接口收发不受影响
