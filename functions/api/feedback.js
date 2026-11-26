const CATEGORY_MAP = Object.freeze({
  feature: { label: '功能建议', ghLabel: 'enhancement', prefix: '功能建议' },
  bug: { label: '问题反馈', ghLabel: 'bug', prefix: '问题反馈' },
  atlas: { label: '图谱与译名', ghLabel: 'atlas', prefix: '图谱与译名' },
  other: { label: '其他意见', ghLabel: 'feedback', prefix: '反馈' },
});

const MAX_BODY_BYTES = 32 * 1024;
const JSON_HEADERS = Object.freeze({
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
});

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: JSON_HEADERS });
}

function clean(value, maxLen) {
  if (typeof value !== 'string') return '';
  return value.replace(/\r\n/g, '\n').trim().slice(0, maxLen);
}

function buildIssuePayload(input) {
  const cat = CATEGORY_MAP[input.category] || CATEGORY_MAP.feature;
  const title = clean(input.title, 140);
  const description = clean(input.description, 4000);
  const contact = clean(input.contact, 120);
  const lines = [
    '## 反馈类型',
    cat.label,
    '',
    '## 详细描述',
    description || '（未填写）',
  ];
  if (contact) {
    lines.push('', '## 联系方式（可选）', contact);
  }
  if (input.includeContext && input.context && typeof input.context === 'object') {
    const ctx = input.context;
    const rows = [
      ['数据模式', ctx.mode === 'surface' ? '表面模式' : '体素模式'],
      ['当前图谱', clean(ctx.atlasName, 120) || '—'],
      ['探索视角', clean(ctx.lens, 40) || '—'],
      ['当前脑区', clean(ctx.selectedRegion, 160) || '未选择'],
      ['坐标落点', clean(ctx.coordinate, 80) || '无'],
      ['显示语言', ctx.language === 'en' ? 'English' : '中文'],
      ['视口尺寸', clean(ctx.viewport, 40) || '—'],
      ['提交时间 (UTC)', new Date().toISOString()],
    ];
    lines.push('', '## 页面上下文（不含本地上传文件）');
    for (const [k, v] of rows) lines.push(`- **${k}**：${v}`);
  }
  const issueTitle = `[${cat.prefix}] ${title || description.replace(/\s+/g, ' ').slice(0, 42) || '3D_brain 使用反馈'}`;
  return { title: issueTitle, body: lines.join('\n'), ghLabel: cat.ghLabel };
}

function makeReceiptId() {
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const rand = Math.random().toString(36).slice(2, 8).toUpperCase();
  return `FB-${stamp}-${rand}`;
}

export async function handleFeedbackRequest(request, env = {}, fetchImpl = globalThis.fetch) {
  if (request.method !== 'POST') {
    return jsonResponse({ ok: false, error: '仅支持 POST 请求。' }, 405);
  }

  const contentType = request.headers.get('content-type') || '';
  if (!contentType.toLowerCase().includes('application/json')) {
    return jsonResponse({ ok: false, error: '请求格式无效。' }, 400);
  }

  let rawText;
  try {
    rawText = await request.text();
  } catch {
    return jsonResponse({ ok: false, error: '无法读取请求内容。' }, 400);
  }
  if (!rawText || rawText.length > MAX_BODY_BYTES) {
    return jsonResponse({ ok: false, error: '反馈内容为空或超出长度限制。' }, 400);
  }

  let payload;
  try {
    payload = JSON.parse(rawText);
  } catch {
    return jsonResponse({ ok: false, error: '请求数据格式错误。' }, 400);
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return jsonResponse({ ok: false, error: '请求数据无效。' }, 400);
  }

  // Honeypot field: silently accept spam bots without forwarding anything.
  if (typeof payload.website === 'string' && payload.website.trim().length > 0) {
    return jsonResponse({ ok: true, id: makeReceiptId() }, 200);
  }

  const title = clean(payload.title, 140);
  const description = clean(payload.description, 4000);
  if (!title && !description) {
    return jsonResponse({ ok: false, error: '请至少填写反馈标题或详细说明。' }, 400);
  }

  const token = typeof env.FEEDBACK_GITHUB_TOKEN === 'string' ? env.FEEDBACK_GITHUB_TOKEN.trim() : '';
  const repo = typeof env.FEEDBACK_GITHUB_REPO === 'string' ? env.FEEDBACK_GITHUB_REPO.trim() : '';
  if (!token || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) {
    return jsonResponse({ ok: false, error: '在线反馈服务暂未就绪，请稍后重试或点击“复制反馈内容”。' }, 503);
  }

  const issue = buildIssuePayload(payload);
  const endpoint = `https://api.github.com/repos/${repo}/issues`;
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'Content-Type': 'application/json',
    'User-Agent': '3d-brain-feedback-relay/1.0',
    'X-GitHub-Api-Version': '2022-11-28',
  };

  try {
    let upstream = await fetchImpl(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({ title: issue.title, body: issue.body, labels: [issue.ghLabel] }),
    });
    // Fallback without labels if token only has issue write without label creation
    if (upstream.status === 422 || upstream.status === 403) {
      upstream = await fetchImpl(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify({ title: issue.title, body: issue.body }),
      });
    }
    if (!upstream.ok) {
      return jsonResponse({ ok: false, error: '提交失败，请稍后重试或点击“复制反馈内容”。' }, 502);
    }
    // Never leak upstream repository URL, username, or issue number to the client.
    return jsonResponse({ ok: true, id: makeReceiptId() }, 200);
  } catch {
    return jsonResponse({ ok: false, error: '网络连接异常，请稍后重试或点击“复制反馈内容”。' }, 502);
  }
}

export async function onRequest(context) {
  return handleFeedbackRequest(context.request, context.env);
}

export async function onRequestPost(context) {
  return handleFeedbackRequest(context.request, context.env);
}
