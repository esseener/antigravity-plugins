import {
  readResponseTextLimited,
  redactSensitiveText,
  resolveProviderApiKey,
  sanitizeUpstreamError,
  validateExternalBaseUrl,
} from './config.mjs';

export { redactSensitiveText };

export function extractJsonObject(text) {
  const raw = String(text ?? '').trim();
  if (!raw) {
    throw new Error('模型返回为空');
  }
  try {
    return JSON.parse(raw);
  } catch {
    // continue
  }
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced && fenced[1]) {
    try {
      return JSON.parse(fenced[1].trim());
    } catch {
      // continue
    }
  }
  const firstBrace = raw.indexOf('{');
  const lastBrace = raw.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    return JSON.parse(raw.slice(firstBrace, lastBrace + 1));
  }
  throw new Error('未能从模型输出解析 JSON');
}

function buildChatUrl(baseUrl) {
  const { url } = validateExternalBaseUrl(baseUrl);
  if (url.endsWith('/chat/completions')) return url;
  return `${url}/chat/completions`;
}

export async function callChatCompletion({
  provider,
  apiKey,
  model,
  effort = 'off',
  messages,
  timeoutMs = 8000,
  jsonMode = true,
  maxTokens = 600,
}) {
  const url = buildChatUrl(provider?.baseUrl);
  const selectedModel = String(model || provider?.defaultModel || '').trim();
  if (!selectedModel) {
    throw new Error('未指定外部模型 ID');
  }

  const headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }

  let useJsonMode = Boolean(jsonMode);
  let useReasoningEffort = ['low', 'medium', 'high', 'xhigh'].includes(String(effort || '').toLowerCase())
    ? String(effort).toLowerCase()
    : '';

  const deadline = Date.now() + Math.max(1000, timeoutMs);

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const remaining = Math.max(500, deadline - Date.now());
    const body = {
      model: selectedModel,
      messages,
      temperature: 0.1,
      max_tokens: maxTokens,
    };
    if (useJsonMode) {
      body.response_format = { type: 'json_object' };
    }
    if (useReasoningEffort) {
      body.reasoning_effort = useReasoningEffort;
    }

    const resp = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      redirect: 'manual',
      signal: AbortSignal.timeout(remaining),
    });

    if (resp.status >= 300 && resp.status < 400) {
      throw new Error('安全策略拒绝外部接口重定向');
    }

    if (resp.ok) {
      const bodyText = await readResponseTextLimited(resp, 1024 * 1024);
      const data = JSON.parse(bodyText);
      const content = data?.choices?.[0]?.message?.content ?? '';
      return {
        content: typeof content === 'string' ? content : JSON.stringify(content),
        model: data?.model || selectedModel,
        usage: data?.usage || null,
        retriedWithoutEffort: !useReasoningEffort && ['low', 'medium', 'high', 'xhigh'].includes(String(effort || '').toLowerCase()),
      };
    }

    const errText = await readResponseTextLimited(resp, 8 * 1024, { truncateOnLimit: true }).catch(() => '');
    if (resp.status === 400 && attempt < 2) {
      const lower = errText.toLowerCase();
      if (useReasoningEffort && (lower.includes('reasoning_effort') || lower.includes('reasoning') || lower.includes('unknown') || lower.includes('unrecognized'))) {
        useReasoningEffort = '';
        continue;
      }
      if (useJsonMode && (lower.includes('response_format') || lower.includes('json_object'))) {
        useJsonMode = false;
        continue;
      }
    }

    const safeErr = sanitizeUpstreamError(errText, apiKey);
    throw new Error(`HTTP ${resp.status}${safeErr ? `: ${safeErr}` : ''}`);
  }

  throw new Error('外部模型调用重试耗尽');
}

export async function callChatCompletionWithTools(
  provider,
  {
    apiKey: explicitApiKey,
    model,
    messages,
    tools = [],
    reasoningEffort = '',
    effort = '',
    timeoutMs = 30000,
    maxTokens = 2048,
  } = {},
) {
  const url = buildChatUrl(provider?.baseUrl);
  const selectedModel = String(model || provider?.defaultModel || '').trim();
  if (!selectedModel) {
    throw new Error('未指定外部模型 ID');
  }

  const apiKey = explicitApiKey !== undefined ? String(explicitApiKey || '') : resolveProviderApiKey(provider);
  const headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }

  const rawEff = String(reasoningEffort || effort || '').trim().toLowerCase();
  let useReasoningEffort = ['low', 'medium', 'high', 'xhigh'].includes(rawEff) ? rawEff : '';
  const hasTools = Array.isArray(tools) && tools.length > 0;
  const deadline = Date.now() + Math.max(2000, timeoutMs);

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const remaining = Math.max(500, deadline - Date.now());
    const body = {
      model: selectedModel,
      messages,
      temperature: 0.1,
      max_tokens: maxTokens,
    };
    if (hasTools) {
      body.tools = tools;
      body.tool_choice = 'auto';
    }
    if (useReasoningEffort) {
      body.reasoning_effort = useReasoningEffort;
    }

    const resp = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      redirect: 'manual',
      signal: AbortSignal.timeout(remaining),
    });

    if (resp.status >= 300 && resp.status < 400) {
      throw new Error('安全策略拒绝外部接口重定向');
    }

    if (resp.ok) {
      const bodyText = await readResponseTextLimited(resp, 2 * 1024 * 1024);
      const data = JSON.parse(bodyText);
      if (data?.error) {
        const errMsg = typeof data.error === 'string' ? data.error : JSON.stringify(data.error);
        const safe = sanitizeUpstreamError(errMsg, apiKey);
        throw new Error(`上游返回错误${safe ? `: ${safe}` : ''}`);
      }
      if (!Array.isArray(data?.choices) || data.choices.length === 0) {
        throw new Error('上游响应缺少有效的 choices 数组');
      }
      const msg = data.choices[0]?.message;
      if (!msg || typeof msg !== 'object') {
        throw new Error('上游响应缺少有效的 message 对象');
      }
      const rawContent = msg.content ?? '';
      const content = typeof rawContent === 'string' ? rawContent : JSON.stringify(rawContent);
      const toolCalls = Array.isArray(msg.tool_calls)
        ? msg.tool_calls.filter((tc) => tc && typeof tc === 'object')
        : [];
      const assistantMessage = {
        role: 'assistant',
        content,
      };
      if (typeof msg.reasoning_content === 'string') {
        assistantMessage.reasoning_content = msg.reasoning_content;
      }
      if (toolCalls.length > 0) {
        assistantMessage.tool_calls = toolCalls;
      }
      return {
        message: assistantMessage,
        content,
        toolCalls,
        usage: data?.usage || null,
        model: data?.model || selectedModel,
      };
    }

    const errText = await readResponseTextLimited(resp, 8 * 1024, { truncateOnLimit: true }).catch(() => '');
    const lower = errText.toLowerCase();
    if (resp.status === 400 && attempt === 0) {
      if (
        useReasoningEffort &&
        (lower.includes('reasoning_effort') || lower.includes('reasoning') || lower.includes('unknown') || lower.includes('unrecognized')) &&
        !lower.includes('tools') &&
        !lower.includes('tool_choice')
      ) {
        useReasoningEffort = '';
        continue;
      }
    }

    const safeErr = sanitizeUpstreamError(errText, apiKey);
    const err = new Error(`HTTP ${resp.status}${safeErr ? `: ${safeErr}` : ''}`);
    if (
      resp.status === 400 &&
      hasTools &&
      (lower.includes('tools') || lower.includes('tool_choice') || lower.includes('function') || lower.includes('not support') || lower.includes('unsupported'))
    ) {
      err.toolsUnsupported = true;
    }
    throw err;
  }

  throw new Error('外部模型调用重试耗尽');
}
