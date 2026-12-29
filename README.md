# API Mock 测试工具

本地运行的 API Mock 服务 + Web 管理界面。

可配置：
1. **接口名称**
2. **HTTP 方法**（GET / POST / PUT / DELETE / PATCH）
3. **请求头**（必填 + 正则校验）
4. **入参**（位置 `query/body/path`、类型 `string/number/boolean/object/array`、必填、最小/最大长度、最小/最大值、正则）
5. **内容类型**（`Content-Type`，默认 `application/json; charset=utf-8`）
6. **返回数据**（默认 JSON 响应，支持按参数值配置条件返回规则 `response_rules`）
7. **错误格式**（JSON 模板，支持 `{{code}}` `{{message}}` `{{field}}` 占位符）

外部按配置好的路径访问，参数缺失/类型错误/长度越界/正则不匹配时，按错误格式返回。

---

## 快速开始

需要 Node.js 18+。

```powershell
cd d:\work\work\git\tools\agentApiTest
npm install
npm start
```

打开浏览器访问 <http://localhost:3000/> 即可看到管理界面。

修改端口：设置环境变量 `PORT`，例如 `PORT=8080 npm start`。

---

## 使用示例

### 1. 在管理界面新建接口

**简单接口（用户登录）：**

| 字段 | 值 |
|------|-----|
| 接口名称 | 用户登录 |
| HTTP 方法 | POST |
| 访问路径 | /api/auth/login |
| 内容类型 | application/json; charset=utf-8 |
| 响应状态码 | 200 |
| 返回数据 | `{"code":0,"message":"ok","data":{"token":"mock-token-abc123"}}` |
| 错误格式 | `{"code":1001,"message":"{{message}}","field":"{{field}}"}` |

请求头：`Content-Type` 必填
入参：
- `username` (body, string, 必填, 长度 3~20)
- `password` (body, string, 必填, 长度 6~32)

**嵌套接口（处方提交）：**

入参结构：
```
input (body, object, 必填)
├── req_info (object, 必填)
│   ├── pres_no    (string, 必填, 长度 8~32)
│   └── pres_type  (string, 必填, 正则 ^[0-9]+$)
└── head     (object, 必填)
    ├── bizno     (string, 必填)
    ├── sysno     (string, 必填)
    ├── tarno     (string, 选填)
    ├── time      (string, 选填)
    └── action_no (string, 选填)
```

调用时如缺 `input.req_info.pres_type`，错误：`{"code":1001,"message":"input.req_info.pres_type 必填","field":"input.req_info.pres_type"}`。

### 2. 外部调用

**成功**：
```powershell
curl.exe -X POST http://localhost:3000/api/auth/login `
  -H "Content-Type: application/json" `
  -d '{"username":"alice","password":"secret123"}'
```
返回：`{"code":0,"message":"ok","data":{"token":"mock-token-abc123"}}`

**缺参**：
```powershell
curl.exe -X POST http://localhost:3000/api/auth/login `
  -H "Content-Type: application/json" `
  -d '{"username":"alice"}'
```
返回：`{"code":"REQUIRED","message":"password 必填","field":"password"}`

**类型错误**：
```powershell
curl.exe -X POST http://localhost:3000/api/auth/login `
  -H "Content-Type: application/json" `
  -d '{"username":123,"password":"secret"}'
```
返回：`{"code":"TYPE_ERROR","message":"username 类型应为 string","field":"username"}`

---

## 条件返回数据（response_rules）

在「返回数据」上方的「条件返回规则」面板可添加规则，也可以让 AI 助手通过 `createConfig` / `updateConfig` 的 `response_rules` 参数配置。

- 每条规则包含 `location`（`query/body/path/xml`）、`field`（参数名，支持 `input.req_info.pres_no` 这类点路径）、`value`（精确匹配值，按字符串比较）、`response_body`（命中后返回的 JSON 字符串；SOAP 接口为 XML 字符串）。
- 规则按数组顺序匹配，命中第一条即返回对应 `response_body`；未配置规则或未命中任何规则时，返回默认 `response_body`。
- 先执行原有入参/请求头校验，校验失败仍返回错误格式；规则只替换返回体，HTTP 状态码和 Content-Type 沿用接口配置。
- 管理 API 更新时：不传 `response_rules` 保留原规则，传 `response_rules: []` 清空规则。

例如「众阳-处方明细查询」（处方号参数为 query 的 `outPresId`）：

```json
[
  { "location": "query", "field": "outPresId", "value": "A", "response_body": "{\"code\":\"0000\",\"data\":[{\"outPresId\":\"A\"}]}" },
  { "location": "query", "field": "outPresId", "value": "B", "response_body": "{\"code\":\"0000\",\"data\":[{\"outPresId\":\"B\"}]}" }
]
```

请求 `?outPresId=A` 返回 A 的数据，`?outPresId=B` 返回 B 的数据，其他 `outPresId` 返回默认 `response_body`。

---

## 路径前缀

每个接口的 `访问路径` 是完整路径，因此支持任意前缀：
- `/api/...`
- `/mock/...`
- `/v1/...`

---

## 错误格式占位符

`error_format`（JSON 字符串）支持：
- `{{code}}` — 错误码（`REQUIRED` / `TYPE_ERROR` / `TOO_SHORT` / `TOO_LONG` / `OUT_OF_RANGE` / `PATTERN_MISMATCH` / `MISSING_HEADER` / `HEADER_PATTERN_MISMATCH`）
- `{{message}}` — 人类可读消息
- `{{field}}` — 出错的字段名

如需在校验失败时返回 HTTP 400，把接口的 `响应状态码` 配置为 400 即可。

---

## 目录结构

```
agentApiTest/
├── server.js                # Express 入口（含 /mcp 挂载）
├── mcp-server.js            # MCP Stdio 独立启动入口（npm run mcp）
├── package.json
├── data/mock.db             # SQLite 数据库（运行时生成）
└── src/
    ├── db.js                # SQLite 初始化 + 建表
    ├── configService.js     # 配置 CRUD
    ├── tools.js             # 核心工具定义与执行（内置 Agent 与 MCP 共用）
    ├── mcpServer.js         # MCP Server 工厂与工具注册
    ├── validator.js         # 参数/请求头校验
    ├── response.js          # 响应/错误格式化
    ├── routes/
    │   ├── admin.js         # 管理 API: /admin/api/configs
    │   ├── mcp.js           # MCP Streamable HTTP 路由: /mcp
    │   └── mock.js          # Mock 路由: catch-all 分发
    └── public/              # Web 管理界面（静态资源）
        ├── index.html
        ├── app.js
        └── style.css
```

---

## 管理 API

- `GET    /admin/api/configs`          列表
- `GET    /admin/api/configs/:id`       详情
- `POST   /admin/api/configs`           新增
- `PUT    /admin/api/configs/:id`       更新
- `DELETE /admin/api/configs/:id`       删除

请求/响应均为 JSON。

---

## MCP（供外部 AI 调用项目工具）

本项目已内置 MCP Server，支持 **Streamable HTTP** 和 **Stdio** 两种接入方式，外部 AI（如 TRAE、Cursor、Claude Desktop 等）可直接调用 Mock 接口管理与测试工具。

### 方式一：Streamable HTTP（推荐，随 Web 服务启动）

先启动服务：`npm start`（默认端口 `3421`，可用环境变量 `PORT` 修改）。MCP 地址为：

```
http://localhost:3421/mcp
```

在 AI 客户端的 MCP 配置中添加（以 JSON 配置为例）：

```json
{
  "mcpServers": {
    "api-mock": {
      "url": "http://localhost:3421/mcp"
    }
  }
}
```

> 无状态 Streamable HTTP 模式，支持标准 MCP 客户端通过 POST 通信；`GET /mcp` 返回 405。若希望外部 AI 通过 `testMockRequest` 测到本服务，请确保访问地址与 `PORT` 一致（或通过环境变量 `MOCK_BASE_URL` 指定）。

### 方式二：Stdio（由 AI 客户端直接拉起子进程）

在 AI 客户端的 MCP 配置中添加：

```json
{
  "mcpServers": {
    "api-mock": {
      "command": "node",
      "args": ["d:\\work\\work\\git\\tools\\agentApiTest\\mcp-server.js"]
    }
  }
}
```

也可以手动执行 `npm run mcp` 启动 Stdio 模式。Stdio 与 Web 服务共用同一个 SQLite 数据库（`data/mock.db`），配置实时互通。若使用 `testMockRequest` 测试接口，请确保 Web 服务也已启动（或设置 `MOCK_BASE_URL`）。

### MCP 工具列表

| 工具名 | 说明 |
|--------|------|
| `listConfigs` | 获取所有 Mock 接口列表 |
| `getConfig` | 根据 ID 获取接口详情（入参、请求头、条件返回规则） |
| `createConfig` | 创建 Mock 接口（支持 SOAP、条件返回规则等） |
| `updateConfig` | 更新 Mock 接口配置 |
| `deleteConfig` | 删除 Mock 接口 |
| `listFiles` | 获取已上传文件列表 |
| `getFile` | 获取文件 Markdown 内容 |
| `ingestTextFile` | 将文本形式的接口文档保存到文件库 |
| `convertFile` | 将本地文件（docx/pdf/图片等）转换为 Markdown（不入库） |
| `testMockRequest` | 向 Mock 服务发送真实 HTTP 请求，验证配置与参数校验 |
| `getMockLogs` | 查询 Mock 访问日志，排查请求失败或规则未命中原因 |

---

## 常见问题

**Q: `better-sqlite3` 安装失败？**
A: Node 18+ 通常会自动下载预编译的二进制。如果失败，可安装 `windows-build-tools` 后重试。

**Q: 数据存在哪？**
A: `data/mock.db`，删除该文件即重置所有配置。

**Q: 是否支持多用户/权限？**
A: 当前版本不包含认证，仅建议在内网或本机使用。
