'use strict';

const configService = require('./configService');
const fileService = require('./fileService');

const RESPONSE_RULES_SCHEMA = {
  type: 'array',
  description: '条件返回规则数组（可选）。按顺序做单参数精确匹配，命中第一条即返回该规则的 response_body；未配置或未命中时返回默认 response_body。',
  items: {
    type: 'object',
    properties: {
      location: { type: 'string', enum: ['query', 'body', 'path', 'xml'], description: '参数位置：query/body/path/xml（xml 仅 SOAP 接口生效）' },
      field: { type: 'string', description: '参数名，支持嵌套点路径，如 outPresId、input.req_info.pres_no' },
      value: { type: 'string', description: '精确匹配的值（按字符串比较），如 A、B、123' },
      response_body: { type: 'string', description: '命中后返回的数据：非 SOAP 接口必须是合法 JSON 字符串，SOAP 接口必须是合法 XML 字符串' }
    },
    required: ['location', 'field', 'value', 'response_body']
  }
};

const TOOLS = [
  {
    type: 'function',
    function: {
      name: 'listConfigs',
      description: '获取所有已配置的API接口列表',
      parameters: { type: 'object', properties: {}, required: [] }
    }
  },
  {
    type: 'function',
    function: {
      name: 'getConfig',
      description: '根据ID获取单个API接口的详细信息',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'integer', description: '接口配置的ID' }
        },
        required: ['id']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'createConfig',
      description: '创建一个新的API接口配置',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: '接口名称，如：用户登录' },
          path: { type: 'string', description: '访问路径，必须以 / 开头，如：/api/auth/login' },
          method: { type: 'string', description: 'HTTP方法，可选值：GET、POST、PUT、DELETE、PATCH、SOAP（SOAP 为 WebService 接口，实际以 POST + XML 报文收发）', enum: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'SOAP'] },
          response_body: { type: 'string', description: '默认返回数据（规则未命中时的兜底）：SOAP 接口为 XML 字符串，其他为有效的 JSON 字符串' },
          response_rules: RESPONSE_RULES_SCHEMA,
          response_status: { type: 'integer', description: 'HTTP响应状态码，默认200' },
          content_type: { type: 'string', description: '响应内容类型，默认 JSON 为 application/json; charset=utf-8，SOAP 为 text/xml; charset=utf-8' },
          error_format: { type: 'string', description: '错误响应模板：SOAP 接口为 XML 字符串（SOAP Fault），其他为有效的 JSON 字符串，均支持占位符：{{code}} {{message}} {{field}}' },
          description: { type: 'string', description: '接口备注说明' },
          source_file_id: { type: 'integer', description: '挂载的上传文件ID（可选）' },
          params: { type: 'array', description: '入参定义数组，每项含 name/location/type/required 等，location 可选 query/body/path/xml（xml 仅 SOAP 接口，表示参数在 SOAP 报文 XML 中的标签）' },
          headers: { type: 'array', description: '请求头校验数组' }
        },
        required: ['name', 'path', 'method', 'response_body', 'error_format']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'updateConfig',
      description: '更新已存在的API接口配置',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'integer', description: '要更新的接口配置ID' },
          name: { type: 'string', description: '接口名称' },
          path: { type: 'string', description: '访问路径' },
          method: { type: 'string', description: 'HTTP方法' },
          response_body: { type: 'string', description: '默认返回的JSON数据（规则未命中时返回）' },
          response_rules: { ...RESPONSE_RULES_SCHEMA, description: RESPONSE_RULES_SCHEMA.description + ' 注意：传此字段会整体替换该接口全部规则，传 [] 清空；只想追加或修改部分规则时，请先 getConfig 获取现有规则并合并后传完整数组。' },
          response_status: { type: 'integer', description: 'HTTP响应状态码' },
          content_type: { type: 'string', description: '响应内容类型' },
          error_format: { type: 'string', description: '错误响应格式' },
          description: { type: 'string', description: '接口备注说明' },
          source_file_id: { type: 'integer', description: '挂载的上传文件ID（传 null 表示解绑）' },
          params: { type: 'array', description: '入参定义数组' },
          headers: { type: 'array', description: '请求头校验数组' }
        },
        required: ['id']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'deleteConfig',
      description: '删除指定的API接口配置',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'integer', description: '要删除的接口配置ID' }
        },
        required: ['id']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'listFiles',
      description: '获取所有已上传的文件列表',
      parameters: { type: 'object', properties: {}, required: [] }
    }
  },
  {
    type: 'function',
    function: {
      name: 'getFile',
      description: '查看某个上传文件的内容（Markdown 形式）',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'integer', description: '文件ID' }
        },
        required: ['id']
      }
    }
  }
];

async function callTool(name, args) {
  switch (name) {
    case 'listConfigs':
      return { success: true, data: configService.listConfigs() };
    case 'getConfig': {
      const config = configService.getConfig(args.id);
      return config ? { success: true, data: config } : { success: false, message: '配置不存在' };
    }
    case 'createConfig':
      try {
        const data = configService.createConfig(args);
        return { success: true, data };
      } catch (e) {
        return { success: false, message: e.message };
      }
    case 'updateConfig':
      try {
        const data = configService.updateConfig(args.id, args);
        return { success: true, data };
      } catch (e) {
        return { success: false, message: e.message };
      }
    case 'deleteConfig': {
      const ok = configService.deleteConfig(args.id);
      return ok ? { success: true } : { success: false, message: '配置不存在' };
    }
    case 'listFiles':
      return { success: true, data: fileService.listFiles() };
    case 'getFile': {
      const file = fileService.getFile(args.id);
      if (!file) return { success: false, message: '文件不存在' };
      const md = fileService.readMd(file.md_path);
      return { success: true, data: { id: file.id, name: file.name, original_name: file.original_name, content: md } };
    }
    default:
      return { success: false, message: `未知工具: ${name}` };
  }
}

module.exports = { TOOLS, callTool };
