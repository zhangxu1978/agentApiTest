# 返回数据按参数条件配置方案

## 1. Summary（目标）

为接口 Mock 增加“条件返回规则”：

- 未配置规则时，完全保持现有行为，返回接口原有的 `response_body`。
- 配置规则后，在现有入参/请求头校验通过后，按规则从上往下做**单参数精确匹配**，命中第一条规则则返回该规则配置的返回数据。
- 配置了规则但未命中任何一条时，回退返回原有的默认 `response_body`。
- 规则只替换返回体内容，响应状态码、Content-Type 等仍沿用接口基础配置。

以现有「众阳-处方明细查询(drug-dispense-info-details)」（ID 19，GET，`/msun-middle-business-drugservice/v1/drug-dispense-info-details`）为例：处方号入参为 query 参数 `outPresId`，可配置 `outPresId = A` 返回 A 的数据、`outPresId = B` 返回 B 的数据；传其他值或不传时不命中规则，返回默认 `response_body`（若 `outPresId` 仍配置为必填，缺失时仍优先走现有必填校验错误逻辑）。

## 2. Current State Analysis（现状）

- `src/db.js`
  - `api_configs` 表只有单一的 `response_body` 字段。
  - 已有 `ensureColumn(table, column, decl)` 轻量迁移机制（第 121–130 行），可在不丢旧数据的前提下补列。
- `src/configService.js`
  - `validateConfigPayload`（第 45–114 行）校验默认 `response_body`（SOAP 校验 XML，其余校验 JSON）。
  - `getConfig` / `getConfigByPath`（第 205–245 行）读取单条/运行时完整配置。
  - `createConfig` / `updateConfig`（第 290–384 行）写入和更新配置；`updateConfig` 支持部分字段更新。
- `src/routes/mock.js`
  - 第 33–42 行先执行 `validateRequest(config, req)`，通过后调用 `sendSuccess(res, config)`，未把 `req` 传给响应层。
  - SOAP 分支已把解析结果挂在 `req.xmlBody` 上（第 22–31 行）。
- `src/response.js`
  - `sendSuccess(res, config)`（第 36–50 行）固定读取 `config.response_body`：SOAP 原样返回字符串，非 SOAP 解析 JSON 后返回。
- `src/validator.js` / `src/soap.js`
  - 参数位置支持 `query/body/path/xml`。
  - `soap.js` 已导出 `findXmlElement(obj, name)`，可按本地标签名（忽略命名空间前缀）从解析后的 SOAP XML 中取值。
- `src/public/index.html` / `src/public/app.js` / `src/public/style.css`
  - 编辑器按 panel 组织（返回数据面板在 `index.html` 第 141–145 行）。
  - `app.js` 使用 `state.draft` 管理草稿，保存时组装固定字段 POST/PUT 到 `/admin/api/configs`；动态行通过 `el()` 创建 DOM 节点并直接修改 draft。

## 3. Proposed Changes（具体改动）

### 3.1 `src/db.js`：增加规则存储列

- 在现有 `ensureColumn(...)` 区域新增：
  - `ensureColumn('api_configs', 'response_rules', "response_rules TEXT NOT NULL DEFAULT '[]'")`
- 存储格式为 JSON 数组字符串，数组顺序即规则优先级，例如：
  ```json
  [
    {
      "location": "query",
      "field": "outPresId",
      "value": "A",
      "response_body": "{\"code\":\"0000\",\"data\":[]}"
    }
  ]
  ```
- 旧数据库启动时自动补列并默认 `'[]'`，无需手工迁移，也不会改变任何现有接口的返回。

### 3.2 `src/configService.js`：规则解析、校验与持久化

- 新增内部辅助函数：
  - `parseResponseRules(raw)`：把数据库文本解析为数组；空值或异常 JSON 安全回退为 `[]`。
  - `validateResponseRules(rules, isSoap)`：返回错误字符串数组，校验规则：
    - `response_rules === undefined`：允许（创建时视为空数组，更新时表示不修改）。
    - 非数组时报错。
    - 每项必须是对象：`location` 必须在 `ALLOWED_LOCATIONS`（`query/body/path/xml`）内；`field` 必须为非空字符串（支持 body/query 的嵌套点路径，如 `input.req_info.pres_no`）；`value` 必须存在且不为 `null`，保存时统一转为字符串（空字符串允许）。
    - `response_body` 必填：SOAP 接口调用 `isValidXml` 校验 XML；非 SOAP 接口调用 `JSON.parse` 校验合法 JSON。
  - `normalizeResponseRules(rules)`：输出只包含 `{ location, field: String(field).trim(), value: String(value), response_body: normalizeBody(response_body) }` 的干净数组，去除前端多余字段。
- `validateConfigPayload(payload, { partial })` 中补充 `response_rules` 校验；`isSoap` 沿用已合并后的 `method` 判断。
- `createConfig`：
  - INSERT 列表和参数加入 `response_rules`，无规则时存 `'[]'`。
- `updateConfig`：
  - 构造校验对象时加入 `response_rules: payload.response_rules !== undefined ? payload.response_rules : parseResponseRules(existing.response_rules)`。
  - SQL `UPDATE` 增加 `response_rules=@response_rules`：当 `payload.response_rules !== undefined` 时写入规范化后的 JSON 字符串，否则保留 `existing.response_rules`。
  - 这样 AI 助手或旧调用方只更新其他字段时不会清空已有规则；传 `[]` 则显式清空规则。
- `getConfig` 与 `getConfigByPath`：返回对象中附加解析后的 `response_rules` 数组（供编辑器和运行时匹配使用）。
- `listConfigs`：不附带完整规则响应体，避免列表接口因多条大 JSON 响应体而膨胀，现有列表页无需改动。

### 3.3 `src/response.js` 与 `src/routes/mock.js`：按请求匹配并返回对应数据

- 在 `src/response.js` 引入 `findXmlElement`（来自 `./soap`），新增并导出便于验证的内部函数 `findMatchingRule(config, req)`（也可同时导出内部取值函数或只通过 `sendSuccess` 验证）：
  - `rules` 取 `Array.isArray(config.response_rules) ? config.response_rules : []`。
  - 按数组顺序遍历，取参数值：
    - `query`：从 `req.query` 按点路径取值（先直接匹配完整键名，再按 `.` 分段下钻）。
    - `body`：从 `req.body`（非对象则视为 `{}`）按点路径取值。
    - `path`：从 `req.params` 按同样方式取值。
    - `xml`：调用 `findXmlElement(req.xmlBody || {}, field)`（SOAP 请求在 mock 路由已解析好 `req.xmlBody`）。
  - 值为 `undefined` 或 `null` 视为未命中；其余使用 `String(actual) === String(rule.value)` 精确比较（因此 query 字符串 `"A"`、body 数字 `123` 与配置值 `"123"` 可按字符串精确匹配）。
  - 返回第一条命中的规则；都不命中返回 `null`。
- 修改 `sendSuccess(res, config, req)`（`req` 可选，缺省时直接使用默认响应，兼容原调用方式）：
  - `const matched = req ? findMatchingRule(config, req) : null;`
  - `const responseBody = matched ? matched.response_body : config.response_body;`
  - SOAP 分支发送 `responseBody`；非 SOAP 分支 `JSON.parse(responseBody)`（解析失败沿用 `{ raw: responseBody }`），状态码仍用 `config.response_status || 200`，响应头仍用 `config.content_type`。
- 修改 `src/routes/mock.js` 第 42 行：
  - 改为 `return sendSuccess(res, config, req);`
  - 保持校验失败时不进入条件匹配、错误响应逻辑不变。

### 3.4 管理界面：`src/public/index.html`、`src/public/app.js`、`src/public/style.css`

- `index.html`：在「入参定义」和「返回数据 (response_body)」之间新增「条件返回规则 (可选)」面板：
  - 标题栏右侧放 `<button class="btn btn-mini" id="btn-add-response-rule">+ 添加规则</button>`。
  - 面板内放 `<div id="response-rule-list"></div>` 和说明文字：按参数精确匹配、从上到下命中第一条；未命中时返回下方默认返回数据；位置支持 `query/body/path/xml`（`xml` 仅 SOAP 生效），`field` 支持嵌套路径如 `input.req_info.pres_no`。
- `app.js`：
  - `emptyDraft()` 增加 `response_rules: []`。
  - `selectConfig` 与 `loadDraftFromFullConfig` 拷贝配置时加入 `response_rules: JSON.parse(JSON.stringify(cfg.response_rules || []))`，兼容无该字段的旧响应。
  - `showEditor()` 中调用 `renderResponseRules()`。
  - 新增 `renderResponseRules()` / `responseRuleCard(rule, index)`：使用现有 `el()`、`select()` 模式渲染规则卡片（避免大段返回 JSON 塞进窄表格）：
    - 第一行：`location` 下拉框（`query/body/path/xml`）、`field` 输入框（placeholder 如 `outPresId` 或 `input.req_info.pres_no`）、`value` 输入框（placeholder 如 `A`），以及「上移」「下移」「删除」按钮（上下移用于调整优先级，调用数组交换后重新渲染）。
    - 第二行：`response_body` 文本域（`class="code-area"`、`rows="4"`），SOAP 接口提示 XML，其余提示 JSON。
    - 所有输入事件直接更新 `state.draft.response_rules[index]` 对应字段；文本域旁显示即时 JSON/XML 合法性提示（复用 `DOMParser` / `JSON.parse` 的校验方式，不修改默认 `response_body` 校验函数的行为）。
  - 保存时 `saveConfig()` 的 `body` 增加 `response_rules: state.draft.response_rules.map(r => ({ location: r.location, field: r.field, value: r.value, response_body: r.response_body }))`；后端返回校验错误时继续通过现有 `toast` 展示具体原因。
  - 在 `DOMContentLoaded` 绑定 `btn-add-response-rule` 点击事件：向草稿追加默认项 `{ location: 'query', field: '', value: '', response_body: state.draft.response_body || '' }` 并重新渲染（预填当前默认返回体，方便用户在现有数据上修改出 A/B 版本）。
- `style.css`：在文件末尾补充少量样式类（复用现有国风主题变量 `--panel-2`、`--border`、`--radius-md` 等）：
  - `.response-rule-item`：卡片间距、内边距、边框和浅底色。
  - `.response-rule-head`：横向网格布局（位置窄列、参数名列、匹配值列、按钮自适应列），窄屏可换行。
  - `.response-rule-actions`：上移/下移/删除按钮横向排列。

### 3.5 `README.md`：补充使用说明

- 在第 11 行「返回数据」说明和示例章节补充“条件返回规则”简短说明，并以众阳接口为例给出配置：
  - 位置 `query`、参数名 `outPresId`、匹配值 `A` → 对应返回体；匹配值 `B` → 另一返回体；未命中走默认返回数据。

## 4. Assumptions & Decisions（已确认决策与边界）

- 已与用户确认：
  1. 匹配方式为**单参数精确匹配**，不做正则或多条件 AND 组合。
  2. 配置了规则但未命中任何规则时，**返回原默认 `response_body`**。
- 匹配顺序为规则列表从上到下，命中第一条即停止，支持在界面调整顺序。
- 仅替换返回数据体；HTTP 状态码、Content-Type 和错误响应格式仍使用接口自身配置。
- 保留现有请求参数校验顺序：先校验请求，校验失败仍返回原错误格式，不进入条件返回匹配。
- 不自动改写数据库中现有的「众阳-处方明细查询」记录；升级后它的规则为空、返回完全不变，由用户在页面按需添加规则。A/B 对应的真实报文由使用者在规则中自行粘贴。

## 5. Verification（验证步骤）

1. **静态/模块级校验**
   - 用 `node -e` 直接测试 `configService.validateConfigPayload`：
     - 合法 query 规则通过；
     - 非法 location、空 field、缺 value、非法 JSON 返回体（非 SOAP）/非法 XML 返回体（SOAP）均返回明确错误；
     - 不传 `response_rules` 时不报错。
   - 用模拟 `req` 调用导出的 `findMatchingRule` / `sendSuccess`，覆盖 A、B、C（未命中）、大小写不同（不应命中）、嵌套 body 路径、XML 参数以及第一条优先。
2. **接口端到端验证（不污染现有配置）**
   - 用独立 `PORT`（如 3431）启动服务，通过 `/admin/api/configs` 新建一个临时测试接口（规则为 `query.outPresId = A/B`，默认返回 `{"from":"default"}`），验证后删除该临时接口并停止临时服务。
   - Windows 下使用 `curl.exe` 分别请求 `?outPresId=A`、`?outPresId=B`、`?outPresId=C`，确认依次返回 A、B 和默认数据；不带规则的旧接口请求结果保持不变。
   - 调用 `PUT /admin/api/configs/:id` 仅更新 `description` 不带 `response_rules`，确认规则仍保留；传 `response_rules: []` 后确认恢复只返回默认数据。
3. **Web 界面手工验证**
   - 打开编辑器，为临时接口添加两条规则并保存，重新点击左侧接口加载，确认规则完整回填且 JSON 状态提示正确。
   - 用「测试调用」分别传 `outPresId=A/B/C` 验证返回值；用上移/下移验证优先级调整；验证「取消」和「删除规则」不残留草稿。
