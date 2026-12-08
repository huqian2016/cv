/* MiniMax 生成工坊 —— 静态前端：表单 → GitHub Actions → Pages 画廊 */
'use strict';

const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const KEYS = {
  owner: 'bs.owner',
  repo: 'bs.repo',
  branch: 'bs.branch',
  workflow: 'bs.workflow',
  token: 'bs.token',
};
const RATIOS = ['16:9', '4:3', '1:1', '9:16', '3:4', '21:9'];
/* 部署位置：仓库 huqian2016/cv 的 minimax-studio/ 目录（Pages 从 main 根目录发布） */
const SITE_DIR = 'minimax-studio';
/* Bump BUILD together with the ?v= query in index.html after changing app.js/style.css. */
const BUILD = '2026-12-08a';
const DEFAULTS = { owner: 'huqian2016', repo: 'cv', branch: 'main', workflow: 'minimax-generate.yml', deleteWorkflow: 'minimax-delete.yml' };
const BASKETBALL_PROMPT =
  'Indoor basketball game with several players in action on a polished wooden court: ' +
  'one player drives to the basket with the ball while two defenders guard him, ' +
  'teammates run into position, a referee follows the play, blurred crowd in the stands, ' +
  'bright arena lighting, dynamic sports camera movement, realistic live-action footage.';

const POLL_INTERVAL = 5000;
const MAX_WAIT = 40 * 60 * 1000;

let polling = false;

/* ------------------------------------------------------------------ helpers */

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch]));
}

function nearestRatio(w, h) {
  const target = w / h;
  let best = RATIOS[0];
  let bestDiff = Infinity;
  for (const ratio of RATIOS) {
    const [a, b] = ratio.split(':').map(Number);
    const diff = Math.abs(Math.log(target / (a / b)));
    if (diff < bestDiff) {
      bestDiff = diff;
      best = ratio;
    }
  }
  return best;
}

function recommendResolution(w, h) {
  const shortSide = Math.min(w, h);
  if (shortSide >= 1400) return '2K';
  if (shortSide >= 700) return '768P';
  return '480P';
}

function currentKind() {
  return document.querySelector('input[name="kind"]:checked').value;
}

function targetSize() {
  const preset = $('sizePreset').value;
  if (preset === 'custom') {
    const w = Number($('customW').value);
    const h = Number($('customH').value);
    return [Math.round(w), Math.round(h)];
  }
  const [w, h] = preset.split('x').map(Number);
  return [w, h];
}

/* ------------------------------------------------------------------ settings */

function loadSettings() {
  $('owner').value = localStorage.getItem(KEYS.owner) || DEFAULTS.owner;
  $('repo').value = localStorage.getItem(KEYS.repo) || DEFAULTS.repo;
  $('branch').value = localStorage.getItem(KEYS.branch) || DEFAULTS.branch;
  $('workflow').value = localStorage.getItem(KEYS.workflow) || DEFAULTS.workflow;
  $('token').value = localStorage.getItem(KEYS.token) || '';
  if (!$('token').value) $('settings').open = true;
  updateLinks();
}

function saveSettings() {
  localStorage.setItem(KEYS.owner, $('owner').value.trim());
  localStorage.setItem(KEYS.repo, $('repo').value.trim());
  localStorage.setItem(KEYS.branch, $('branch').value.trim() || DEFAULTS.branch);
  localStorage.setItem(KEYS.workflow, $('workflow').value.trim() || DEFAULTS.workflow);
  localStorage.setItem(KEYS.token, $('token').value.trim());
  updateLinks();
}

function config() {
  return {
    owner: $('owner').value.trim(),
    repo: $('repo').value.trim(),
    branch: $('branch').value.trim() || DEFAULTS.branch,
    workflow: $('workflow').value.trim() || DEFAULTS.workflow,
    token: $('token').value.trim(),
  };
}

function updateLinks() {
  const { owner, repo } = config();
  if (owner && repo) {
    $('repoLink').hidden = false;
    $('repoLink').href = `https://github.com/${owner}/${repo}`;
    $('pagesLink').hidden = false;
    $('pagesLink').href = `https://${owner}.github.io/${repo}/${SITE_DIR}/`;
  }
}

/* ------------------------------------------------------------------ status */

function setStatus(html, kind) {
  const el = $('status');
  el.className = 'status' + (kind ? ` ${kind}` : '');
  el.innerHTML = html;
}

function elapsedText(startedAt) {
  const seconds = Math.max(0, Math.round((Date.now() - startedAt) / 1000));
  return `${Math.floor(seconds / 60)} 分 ${String(seconds % 60).padStart(2, '0')} 秒`;
}

/* ------------------------------------------------------------------ github */

async function githubApi(path, { method = 'GET', body, token } = {}) {
  const response = await fetch(`https://api.github.com${path}`, {
    method,
    cache: 'no-store',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`GitHub API ${response.status}: ${text.slice(0, 300)}`);
  }
  return text ? JSON.parse(text) : null;
}

async function dispatchWorkflow(cfg, inputs, workflow = cfg.workflow) {
  await githubApi(
    `/repos/${cfg.owner}/${cfg.repo}/actions/workflows/${encodeURIComponent(workflow)}/dispatches`,
    { method: 'POST', body: { ref: cfg.branch, inputs }, token: cfg.token },
  );
}

async function findRun(cfg, sinceMs, workflow = cfg.workflow) {
  const data = await githubApi(
    `/repos/${cfg.owner}/${cfg.repo}/actions/workflows/${encodeURIComponent(workflow)}/runs` +
      `?event=workflow_dispatch&per_page=30`,
    { token: cfg.token },
  );
  const runs = (data.workflow_runs || [])
    .filter((run) => new Date(run.created_at).getTime() >= sinceMs - 60000)
    .sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
  return runs[0] || null;
}

/* ------------------------------------------------------------------ manifest */

function rawMediaUrl(cfg, file) {
  return `https://raw.githubusercontent.com/${cfg.owner}/${cfg.repo}/${cfg.branch}/${SITE_DIR}/media/${file}`;
}

async function fetchManifest(cfg) {
  // raw.githubusercontent.com (and Pages) cache aggressively, which makes deletes look
  // pending and new items invisible; the contents API is always fresh, so try it first.
  const urls = [];
  if (cfg.owner && cfg.repo) {
    urls.push({
      url: `https://api.github.com/repos/${cfg.owner}/${cfg.repo}/contents/${SITE_DIR}/media/manifest.json?ref=${encodeURIComponent(cfg.branch)}&t=${Date.now()}`,
      headers: {
        Accept: 'application/vnd.github.raw',
        ...(cfg.token ? { Authorization: `Bearer ${cfg.token}` } : {}),
      },
    });
  }
  urls.push({ url: `media/manifest.json?t=${Date.now()}`, headers: {} });

  for (const { url, headers } of urls) {
    try {
      const response = await fetch(url, { cache: 'no-store', headers });
      if (response.ok) return JSON.parse(await response.text());
    } catch (error) {
      /* try the next source */
    }
  }
  return { items: [] };
}

/* ------------------------------------------------------------------ gallery */

function buildItem(cfg, item, fresh) {
  const card = document.createElement('article');
  card.className = 'item' + (fresh ? ' fresh' : '');

  const media = document.createElement('div');
  media.className = 'media';
  const src = `media/${item.file}`;
  const fallback = rawMediaUrl(cfg, item.file);

  if (item.kind === 'video') {
    const video = document.createElement('video');
    video.controls = true;
    video.preload = 'metadata';
    video.src = src;
    video.addEventListener('error', () => {
      if (video.src !== fallback) video.src = fallback;
    }, { once: true });
    media.append(video);
  } else {
    const img = document.createElement('img');
    img.loading = 'lazy';
    img.alt = item.prompt || 'generated image';
    img.src = src;
    img.addEventListener('error', () => {
      if (img.src !== fallback) img.src = fallback;
    }, { once: true });
    media.append(img);
  }

  const body = document.createElement('div');
  body.className = 'body';

  const meta = document.createElement('div');
  meta.className = 'meta';
  const chips = [
    item.kind === 'video' ? '视频' : '图片',
    item.model,
    `${item.width}×${item.height}`,
    item.kind === 'video' && item.duration ? `${item.duration}s` : null,
  ].filter(Boolean);
  meta.innerHTML = chips.map((chip) => `<span>${escapeHtml(chip)}</span>`).join('');

  const prompt = document.createElement('p');
  prompt.className = 'prompt';
  prompt.textContent = item.prompt || '';

  const links = document.createElement('div');
  links.className = 'links';
  const linksHtml =
    `<a href="${escapeHtml(src)}" target="_blank" rel="noreferrer">打开</a>` +
    `<a href="${escapeHtml(src)}" download>下载</a>`;
  links.innerHTML = cfg.owner && cfg.repo
    ? linksHtml.replace('</a>', `</a><a href="${escapeHtml(fallback)}" target="_blank" rel="noreferrer">原始文件</a>`)
    : linksHtml;

  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'link-danger';
  remove.textContent = '删除';
  remove.title = '从仓库删除这条作品（会移除文件与清单条目）';
  remove.addEventListener('click', () => deleteItem(item, remove));
  links.append(remove);

  body.append(meta, prompt, links);
  card.append(media, body);
  return card;
}

function renderGallery(cfg, items) {
  const gallery = $('gallery');
  gallery.innerHTML = '';
  if (!items.length) {
    gallery.innerHTML = '<p class="empty">还没有作品。提交第一个请求吧。</p>';
    return;
  }
  for (const item of items) gallery.append(buildItem(cfg, item));
}

async function refreshGallery(freshId) {
  const cfg = config();
  const manifest = await fetchManifest(cfg);
  const items = Array.isArray(manifest.items) ? manifest.items : [];
  renderGallery(cfg, items);
  return items;
}

async function waitForDeletion(cfg, id, startedAt) {
  const deadline = Date.now() + 5 * 60 * 1000;
  let run = null;
  while (Date.now() < deadline) {
    await sleep(4000);
    const manifest = await fetchManifest(cfg);
    if (!(manifest.items || []).some((entry) => entry.id === id)) return;
    try {
      if (!run || run.status !== 'completed') {
        run = (await findRun(cfg, startedAt, DEFAULTS.deleteWorkflow)) || run;
      }
    } catch (error) {
      /* transient API error, keep polling */
    }
    if (run && run.status === 'completed' && run.conclusion !== 'success') {
      throw new Error(`删除任务失败（${run.conclusion}），详见 Actions 日志`);
    }
  }
  throw new Error('删除超时（5 分钟），请到 Actions 页面确认');
}

async function deleteItem(item, button) {
  const cfg = config();
  if (!cfg.token) {
    setStatus('<p>删除需要先填写 PAT（Actions: Read and write）。</p>', 'err');
    return;
  }
  const label = item.kind === 'video' ? '视频' : '图片';
  if (!confirm(`确定删除这条${label}作品？\n\n${item.file}\n\n会从仓库移除该文件与清单条目，无法撤销。`)) return;

  button.disabled = true;
  button.textContent = '删除中…';
  const startedAt = Date.now();
  try {
    await dispatchWorkflow(
      cfg,
      { entry_id: item.id, request_id: `del-${Date.now()}` },
      DEFAULTS.deleteWorkflow,
    );
    setStatus('<p>已提交删除任务，等待 Actions 完成…</p>', 'busy');
    await waitForDeletion(cfg, item.id, startedAt);
    setStatus(`<p>已删除 ${escapeHtml(item.file)}。</p>`, 'ok');
    await refreshGallery();
  } catch (error) {
    setStatus(`<p>删除失败：${escapeHtml(error.message)}</p>`, 'err');
    button.disabled = false;
    button.textContent = '删除';
  }
}

/* ------------------------------------------------------------------ submit */

function collectInputs(requestId) {
  const [width, height] = targetSize();
  const kind = currentKind();
  return {
    kind,
    prompt: $('prompt').value.trim(),
    target_size: `${width}x${height}`,
    image_model: $('imageModel').value,
    video_model: $('videoModel').value,
    video_resolution: $('videoResolution').value,
    video_ratio: $('videoRatio').value,
    video_duration: String(Number($('videoDuration').value) || 6),
    video_audio: $('videoAudio').value,
    request_id: requestId,
  };
}

async function watch(cfg, startedAt, requestId) {
  const deadline = Date.now() + MAX_WAIT;
  let run = null;

  while (Date.now() < deadline) {
    await sleep(POLL_INTERVAL);

    try {
      if (!run || run.status !== 'completed') run = await findRun(cfg, startedAt) || run;
    } catch (error) {
      /* keep polling; transient API hiccups are not fatal */
    }

    if (run) {
      const state = run.status === 'completed' ? `已结束（${run.conclusion}）` : run.status;
      setStatus(
        `<p>GitHub Actions：${escapeHtml(state)} · 已等待 ${elapsedText(startedAt)}</p>` +
          `<p><a href="${escapeHtml(run.html_url)}" target="_blank" rel="noreferrer">查看运行日志</a></p>`,
        'busy',
      );
    } else {
      setStatus(`<p>已提交，等待 Actions 启动… · 已等待 ${elapsedText(startedAt)}</p>`, 'busy');
    }

    const manifest = await fetchManifest(cfg);
    const item = (manifest.items || []).find((entry) => entry.id === requestId);
    if (item) {
      setStatus(
        `<p>生成完成：${escapeHtml(item.model)} ${item.width}×${item.height} · 用时 ${elapsedText(startedAt)}</p>` +
          `<p><a href="media/${escapeHtml(item.file)}" target="_blank" rel="noreferrer">打开作品</a></p>`,
        'ok',
      );
      await refreshGallery(requestId);
      return;
    }

    if (run && run.status === 'completed' && run.conclusion !== 'success') {
      setStatus(
        `<p>生成失败（${escapeHtml(run.conclusion)}），常见原因：MINIMAX_API_KEY 未配置、额度不足、提示词被内容安全拦截。</p>` +
          `<p><a href="${escapeHtml(run.html_url)}" target="_blank" rel="noreferrer">查看运行日志</a></p>`,
        'err',
      );
      return;
    }
  }

  setStatus('<p>等待超时（40 分钟）。请到 Actions 页面确认任务状态。</p>', 'err');
}

async function onSubmit(event) {
  event.preventDefault();
  if (polling) return;

  const cfg = config();
  if (!cfg.owner || !cfg.repo) return setStatus('<p>请先填写 Owner / Repository。</p>', 'err');
  if (!cfg.token) return setStatus('<p>请先填写 Fine-grained PAT（Actions: Read and write）。</p>', 'err');

  const prompt = $('prompt').value.trim();
  if (!prompt) return setStatus('<p>请填写内容描述。</p>', 'err');

  const [width, height] = targetSize();
  if (!(width >= 16 && height >= 16)) return setStatus('<p>目标尺寸无效。</p>', 'err');

  const requestId = crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const startedAt = Date.now();

  saveSettings();
  polling = true;
  $('submitBtn').disabled = true;
  $('submitBtn').textContent = '生成中…';
  setStatus('<p>正在提交到 GitHub Actions…</p>', 'busy');

  try {
    await dispatchWorkflow(cfg, collectInputs(requestId));
    await watch(cfg, startedAt, requestId);
  } catch (error) {
    setStatus(`<p>提交失败：${escapeHtml(error.message)}</p>`, 'err');
  } finally {
    polling = false;
    $('submitBtn').disabled = false;
    $('submitBtn').textContent = '提交生成';
  }
}

/* ------------------------------------------------------------------ wiring */

function syncSizeUi() {
  const custom = $('sizePreset').value === 'custom';
  $('customSize').hidden = !custom;
  const [width, height] = targetSize();
  if (!(width > 0 && height > 0)) return;

  $('videoRatio').value = nearestRatio(width, height);
  $('videoResolution').value = recommendResolution(width, height);
  updateVideoConstraints();
  updateVideoHint();
}

function updateVideoConstraints() {
  const model = $('videoModel').value;
  const option = [...$('videoResolution').options].find((o) => o.value === '2K');
  const allowed = model === 'MiniMax-H3';
  option.disabled = !allowed;
  option.textContent = allowed ? '2K' : '2K（仅 H3）';
  // 2K 只有 MiniMax-H3 支持，模型不支持时降级分辨率而不是强行改模型
  if (!allowed && $('videoResolution').value === '2K') $('videoResolution').value = '768P';
}

function updateVideoHint() {
  const [width, height] = targetSize();
  $('videoHint').textContent = `将按 ${$('videoResolution').value} / ${$('videoRatio').value} 生成，再等比裁剪到 ${width}×${height}。`;
}

function syncKindUi() {
  const kind = currentKind();
  for (const group of document.querySelectorAll('.group[data-kind]')) {
    group.hidden = group.dataset.kind !== kind;
  }
  const limit = kind === 'image' && $('imageModel').value === 'image-01' ? 1500 : 7000;
  $('prompt').maxLength = limit;
  $('promptHint').textContent = `建议用英文描述，效果更稳定；当前上限 ${limit} 字符。`;
}

function init() {
  loadSettings();
  const buildEl = $('build');
  if (buildEl) buildEl.textContent = BUILD;
  syncKindUi();
  syncSizeUi();

  for (const input of document.querySelectorAll('input[name="kind"]')) {
    input.addEventListener('change', syncKindUi);
  }
  $('imageModel').addEventListener('change', syncKindUi);
  $('sizePreset').addEventListener('change', syncSizeUi);
  $('customW').addEventListener('input', syncSizeUi);
  $('customH').addEventListener('input', syncSizeUi);
  $('videoModel').addEventListener('change', () => {
    updateVideoConstraints();
    updateVideoHint();
  });
  $('videoResolution').addEventListener('change', updateVideoHint);
  $('videoRatio').addEventListener('change', updateVideoHint);

  for (const id of ['owner', 'repo', 'branch', 'workflow', 'token']) {
    $(id).addEventListener('change', saveSettings);
  }
  $('clearToken').addEventListener('click', () => {
    localStorage.removeItem(KEYS.token);
    $('token').value = '';
    setStatus('<p>已清除本机保存的 Token。</p>');
  });
  $('presetBtn').addEventListener('click', () => {
    $('prompt').value = BASKETBALL_PROMPT;
  });
  $('form').addEventListener('submit', onSubmit);
  $('refreshBtn').addEventListener('click', () => refreshGallery());

  refreshGallery();
}

init();
