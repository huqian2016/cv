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
/* Deployed under huqian2016/cv → minimax-studio/ (Pages publishes from the repo root). */
const SITE_DIR = 'minimax-studio';
/* Bump BUILD together with the ?v= query in index.html after changing app.js/style.css. */
const BUILD = '2026-12-12a';
const LANG_KEY = 'bs.lang';
const LANGS = ['ja', 'en', 'zh'];
let LANG = 'ja';
const t = (key, vars) => window.t(key, vars);
const DEFAULTS = { owner: 'huqian2016', repo: 'cv', branch: 'main', workflow: 'minimax-generate.yml', deleteWorkflow: 'minimax-delete.yml', i2vWorkflow: 'minimax-video-from-image.yml' };
const BASKETBALL_PROMPT =
  'Indoor basketball game with several players in action on a polished wooden court: ' +
  'one player drives to the basket with the ball while two defenders guard him, ' +
  'teammates run into position, a referee follows the play, blurred crowd in the stands, ' +
  'bright arena lighting, dynamic sports camera movement, realistic live-action footage.';

const POLL_INTERVAL = 5000;
const MAX_WAIT = 40 * 60 * 1000;

let polling = false;
/* Local image chosen in the form; uploaded to the repo right before dispatching. */
let pendingFirstFrame = null;

/* ------------------------------------------------------------------ helpers */

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch]));
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (error) {
    /* fall through to the execCommand fallback */
  }
  const area = document.createElement('textarea');
  area.value = text;
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.append(area);
  area.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch (error) {
    ok = false;
  }
  area.remove();
  return ok;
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

function applyLanguage(lang, { refresh = true } = {}) {
  LANG = LANGS.includes(lang) ? lang : 'ja';
  window.currentLang = LANG;
  localStorage.setItem(LANG_KEY, LANG);
  document.documentElement.lang = LANG;
  document.title = t('meta.title');

  for (const el of document.querySelectorAll('[data-i18n]')) {
    const key = el.dataset.i18n;
    el.textContent = key === 'footer.version' ? t(key, { build: BUILD }) : t(key);
  }
  for (const el of document.querySelectorAll('[data-i18n-ph]')) {
    el.setAttribute('placeholder', t(el.dataset.i18nPh));
  }

  syncKindUi();
  updateVideoConstraints();
  updateVideoHint();
  if (refresh) refreshGallery();
}

function elapsedText(startedAt) {
  const total = Math.max(0, Math.round((Date.now() - startedAt) / 1000));
  return t('msg.elapsed', { m: Math.floor(total / 60), s: String(total % 60).padStart(2, '0') });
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

/* ------------------------------------------------------------------ upload */

const UPLOAD_DIR = `${SITE_DIR}/media/uploads`;
const UPLOAD_MAX_EDGE = 1600;

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error || new Error('read failed'));
    reader.readAsDataURL(file);
  });
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('image decode failed'));
    img.src = src;
  });
}

/* Downscale in the browser so the committed file stays small (JPEG, longest edge 1600 px). */
async function prepareFirstFrame(file) {
  if (!file.type.startsWith('image/')) throw new Error(t('msg.badFirstFrameFile'));
  const img = await loadImage(await readFileAsDataUrl(file));
  if (!img.naturalWidth || !img.naturalHeight) throw new Error(t('msg.badFirstFrameFile'));

  const scale = Math.min(1, UPLOAD_MAX_EDGE / Math.max(img.naturalWidth, img.naturalHeight));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
  canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);

  const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
  return {
    preview: dataUrl,
    base64: dataUrl.split(',')[1],
    width: canvas.width,
    height: canvas.height,
    name: file.name || 'first-frame.jpg',
    file,
  };
}

/* Fallback for tokens without Contents: write - squeeze the frame into the dispatch payload. */
const INLINE_BUDGET = 38000; // base64 characters, keeps the whole dispatch body well under the limit
const INLINE_STEPS = [[512, 0.72], [448, 0.7], [384, 0.7], [320, 0.62], [288, 0.6]];

async function inlineFirstFrame(upload) {
  const img = await loadImage(upload.preview);
  for (const [edge, quality] of INLINE_STEPS) {
    const scale = Math.min(1, edge / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    const url = canvas.toDataURL('image/jpeg', quality);
    if (url.length <= INLINE_BUDGET) return url;
  }
  throw new Error(t('msg.firstFrameTooBig'));
}

async function uploadFirstFrame(cfg, upload) {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-');
  const token = Math.random().toString(16).slice(2, 8);
  const path = `${UPLOAD_DIR}/${stamp}-${token}.jpg`;
  try {
    await githubApi(`/repos/${cfg.owner}/${cfg.repo}/contents/${path}`, {
      method: 'PUT',
      token: cfg.token,
      body: {
        message: `chore(minimax-studio): first frame ${stamp}-${token}.jpg`,
        content: upload.base64,
        branch: cfg.branch,
      },
    });
  } catch (error) {
    if (/GitHub API 40[13]/.test(error.message)) {
      const denied = new Error(t('msg.uploadNeedsContents'));
      denied.needsContents = true;
      throw denied;
    }
    throw error;
  }
  return path; // repo-relative; the workflow reads it from the checkout
}

function showFirstFramePreview(upload) {
  const box = $('sourcePreview');
  if (!upload) {
    box.hidden = true;
    box.innerHTML = '';
    return;
  }
  box.hidden = false;
  box.innerHTML = '';
  const img = document.createElement('img');
  img.src = upload.preview;
  img.alt = upload.name;
  const meta = document.createElement('span');
  meta.textContent = `${upload.name} · ${upload.width}×${upload.height}`;
  box.append(img, meta);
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

function applySource(_button, cfg, item, kind) {
  document.querySelector(`input[name="kind"][value="${kind}"]`).checked = true;
  if (kind === 'image') $('imageModel').value = 'MiniMax-H3-Image';
  syncKindUi();
  $('sourceImage').value = rawMediaUrl(cfg, item.file);
  pendingFirstFrame = null;
  showFirstFramePreview(null);
  updateVideoHint();
  $('sourceImage').scrollIntoView({ behavior: 'smooth', block: 'center' });
}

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
    item.kind === 'video' ? t('item.video') : t('item.image'),
    item.model,
    `${item.width}×${item.height}`,
    item.kind === 'video' && item.duration ? `${item.duration}s` : null,
  ].filter(Boolean);
  meta.innerHTML = chips.map((chip) => `<span>${escapeHtml(chip)}</span>`).join('');

  const prompt = document.createElement('p');
  prompt.className = 'prompt';
  prompt.textContent = item.prompt || '';
  prompt.title = item.prompt || '';
  prompt.tabIndex = 0;
  prompt.setAttribute('role', 'button');
  const togglePrompt = () => {
    const expanded = prompt.classList.toggle('expanded');
    prompt.setAttribute('aria-expanded', String(expanded));
  };
  prompt.addEventListener('click', togglePrompt);
  prompt.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      togglePrompt();
    }
  });

  const links = document.createElement('div');
  links.className = 'links';
  const linksHtml =
    `<a href="${escapeHtml(src)}" target="_blank" rel="noreferrer">${escapeHtml(t('item.open'))}</a>` +
    `<a href="${escapeHtml(src)}" download>${escapeHtml(t('item.download'))}</a>`;
  links.innerHTML = cfg.owner && cfg.repo
    ? linksHtml.replace('</a>', `</a><a href="${escapeHtml(fallback)}" target="_blank" rel="noreferrer">${escapeHtml(t('item.raw'))}</a>`)
    : linksHtml;

  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'link-danger';
  remove.textContent = t('item.delete');
  remove.title = t('item.deleteTitle');
  remove.addEventListener('click', () => deleteItem(item, remove));

  const copy = document.createElement('button');
  copy.type = 'button';
  copy.className = 'link-copy';
  copy.textContent = t('item.copy');
  copy.title = t('item.copyTitle');
  copy.addEventListener('click', async () => {
    const ok = await copyText(item.prompt || '');
    setStatus(`<p>${escapeHtml(ok ? t('msg.copied') : t('msg.copyFailed'))}</p>`, ok ? 'ok' : 'err');
  });
  links.append(copy);

  if (item.kind === 'image') {
    const useFirst = document.createElement('button');
    useFirst.type = 'button';
    useFirst.className = 'link-use';
    useFirst.textContent = t('item.useAsFirstFrame');
    useFirst.title = t('item.useAsFirstFrameTitle');
    useFirst.addEventListener('click', () => {
      applySource(useFirst, cfg, item, 'video');
      setStatus(`<p>${escapeHtml(t('msg.firstFrameSet', { file: item.file }))}</p>`);
    });
    links.append(useFirst);

    const useSource = document.createElement('button');
    useSource.type = 'button';
    useSource.className = 'link-use';
    useSource.textContent = t('item.useAsSource');
    useSource.title = t('item.useAsSourceTitle');
    useSource.addEventListener('click', () => {
      applySource(useSource, cfg, item, 'image');
      setStatus(`<p>${escapeHtml(t('msg.sourceSet', { file: item.file }))}</p>`);
    });
    links.append(useSource);
  }

  links.append(remove);

  body.append(meta, prompt, links);
  card.append(media, body);
  return card;
}

function renderGallery(cfg, items) {
  const gallery = $('gallery');
  gallery.innerHTML = '';
  if (!items.length) {
    gallery.innerHTML = `<p class="empty">${escapeHtml(t('gallery.empty'))}</p>`;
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
      throw new Error(t('msg.deleteTaskFailed', { conclusion: run.conclusion }));
    }
  }
  throw new Error(t('msg.deleteTimeout'));
}

async function deleteItem(item, button) {
  const cfg = config();
  if (!cfg.token) {
    setStatus(`<p>${escapeHtml(t('msg.needTokenDelete'))}</p>`, 'err');
    return;
  }
  const label = item.kind === 'video' ? t('item.video') : t('item.image');
  if (!confirm(t('msg.confirmDelete', { kind: label, file: item.file }))) return;

  button.disabled = true;
  button.textContent = t('item.deleting');
  const startedAt = Date.now();
  try {
    await dispatchWorkflow(
      cfg,
      { entry_id: item.id, request_id: `del-${Date.now()}` },
      DEFAULTS.deleteWorkflow,
    );
    setStatus(`<p>${escapeHtml(t('msg.deleteSubmitted'))}</p>`, 'busy');
    await waitForDeletion(cfg, item.id, startedAt);
    setStatus(`<p>${escapeHtml(t('msg.deleted', { file: item.file }))}</p>`, 'ok');
    await refreshGallery();
  } catch (error) {
    setStatus(`<p>${escapeHtml(t('msg.deleteFailed', { error: error.message }))}</p>`, 'err');
    button.disabled = false;
    button.textContent = t('item.delete');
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

function collectInputs(requestId, sourceImage = '') {
  const [width, height] = targetSize();
  const kind = currentKind();
  const base = {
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
  if (sourceImage) base.first_frame = sourceImage;
  return base;
}

/* Image editing only needs the source image, so it skips the video-only inputs. */
function collectImageEditInputs(requestId, sourceImage) {
  const [width, height] = targetSize();
  return {
    kind: 'image',
    prompt: $('prompt').value.trim(),
    target_size: `${width}x${height}`,
    image_model: $('imageModel').value,
    first_frame: sourceImage,
    request_id: requestId,
  };
}

function collectFirstFrameInputs(requestId, firstFrame) {
  const [width, height] = targetSize();
  return {
    first_frame: firstFrame,
    prompt: $('prompt').value.trim(),
    target_size: `${width}x${height}`,
    video_model: $('videoModel').value,
    video_resolution: $('videoResolution').value,
    video_duration: String(Number($('videoDuration').value) || 6),
    video_audio: $('videoAudio').value,
    request_id: requestId,
  };
}

async function watch(cfg, startedAt, requestId, workflow = cfg.workflow, inlineFrame = false) {
  const deadline = Date.now() + MAX_WAIT;
  let run = null;

  while (Date.now() < deadline) {
    await sleep(POLL_INTERVAL);

    try {
      if (!run || run.status !== 'completed') run = await findRun(cfg, startedAt, workflow) || run;
    } catch (error) {
      /* keep polling; transient API hiccups are not fatal */
    }

    if (run) {
      const state = run.status === 'completed'
        ? t('msg.finished', { conclusion: run.conclusion })
        : run.status;
      setStatus(
        `<p>${escapeHtml(t('msg.actions', { state, elapsed: elapsedText(startedAt) }))}</p>` +
          `<p><a href="${escapeHtml(run.html_url)}" target="_blank" rel="noreferrer">${escapeHtml(t('msg.viewLogs'))}</a></p>`,
        'busy',
      );
    } else {
      setStatus(`<p>${escapeHtml(t('msg.waitingStart', { elapsed: elapsedText(startedAt) }))}</p>`, 'busy');
    }

    const manifest = await fetchManifest(cfg);
    const item = (manifest.items || []).find((entry) => entry.id === requestId);
    if (item) {
      setStatus(
        `<p>${escapeHtml(t('msg.generated', {
          model: item.model, w: item.width, h: item.height, elapsed: elapsedText(startedAt),
        }))}</p>` +
          `<p><a href="media/${escapeHtml(item.file)}" target="_blank" rel="noreferrer">${escapeHtml(t('msg.openWork'))}</a></p>` +
          (inlineFrame ? `<p class="muted">${escapeHtml(t('msg.inlineHint'))}</p>` : ''),
        'ok',
      );
      await refreshGallery(requestId);
      return;
    }

    if (run && run.status === 'completed' && run.conclusion !== 'success') {
      setStatus(
        `<p>${escapeHtml(t('msg.genFailed', { conclusion: run.conclusion }))}</p>` +
          `<p><a href="${escapeHtml(run.html_url)}" target="_blank" rel="noreferrer">${escapeHtml(t('msg.viewLogs'))}</a></p>`,
        'err',
      );
      return;
    }
  }

  setStatus(`<p>${escapeHtml(t('msg.timeout40'))}</p>`, 'err');
}

async function onSubmit(event) {
  event.preventDefault();
  if (polling) return;

  const cfg = config();
  if (!cfg.owner || !cfg.repo) return setStatus(`<p>${escapeHtml(t('msg.needOwner'))}</p>`, 'err');
  if (!cfg.token) return setStatus(`<p>${escapeHtml(t('msg.needToken'))}</p>`, 'err');

  const prompt = $('prompt').value.trim();
  if (!prompt) return setStatus(`<p>${escapeHtml(t('msg.needPrompt'))}</p>`, 'err');

  const [width, height] = targetSize();
  if (!(width >= 16 && height >= 16)) return setStatus(`<p>${escapeHtml(t('msg.badSize'))}</p>`, 'err');

  const requestId = crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const startedAt = Date.now();

  const kind = currentKind();
  const sourceUrl = ($('sourceImage').value || '').trim();
  const useUpload = Boolean(pendingFirstFrame);
  const useSource = useUpload || sourceUrl.length > 0;
  if (useSource && !useUpload && !/^(https?:\/\/|mm_file:\/\/|data:image\/)/i.test(sourceUrl)) {
    return setStatus(`<p>${escapeHtml(t('msg.badFirstFrame'))}</p>`, 'err');
  }
  if (useSource && kind === 'image' && $('imageModel').value === 'image-01') {
    return setStatus(`<p>${escapeHtml(t('msg.sourceNeedsH3'))}</p>`, 'err');
  }
  // Image editing runs on the same workflow; only video-from-image has its own entry point.
  const workflow = useSource && kind === 'video' ? DEFAULTS.i2vWorkflow : cfg.workflow;

  saveSettings();
  polling = true;
  $('submitBtn').disabled = true;
  $('submitBtn').textContent = t('form.submitting');
  setStatus(`<p>${escapeHtml(t('msg.submitting'))}</p>`, 'busy');

  try {
    let firstFrame = sourceUrl;
    let inlineUsed = false;
    if (useUpload) {
      setStatus(`<p>${escapeHtml(t('msg.uploadingFirstFrame'))}</p>`, 'busy');
      try {
        firstFrame = await uploadFirstFrame(cfg, pendingFirstFrame);
      } catch (error) {
        if (!error.needsContents) throw error;
        // No Contents permission on the token: ship the frame inside the dispatch instead.
        firstFrame = await inlineFirstFrame(pendingFirstFrame);
        inlineUsed = true;
        setStatus(`<p>${escapeHtml(t('msg.firstFrameInline'))}</p>`, 'busy');
      }
    }
    let inputs;
    if (kind === 'video' && useSource) inputs = collectFirstFrameInputs(requestId, firstFrame);
    else if (kind === 'image' && useSource) inputs = collectImageEditInputs(requestId, firstFrame);
    else inputs = collectInputs(requestId);
    await dispatchWorkflow(cfg, inputs, workflow);
    await watch(cfg, startedAt, requestId, workflow, inlineUsed);
  } catch (error) {
    setStatus(`<p>${escapeHtml(t('msg.submitFailed', { error: error.message }))}</p>`, 'err');
  } finally {
    polling = false;
    $('submitBtn').disabled = false;
    $('submitBtn').textContent = t('form.submit');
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
  option.textContent = allowed ? '2K' : t('form.res2kOnly');
  // Only MiniMax-H3 supports 2K; downgrade the resolution instead of changing the user's model.
  if (!allowed && $('videoResolution').value === '2K') $('videoResolution').value = '768P';
}

function updateVideoHint() {
  const [width, height] = targetSize();
  const firstFrame = ($('sourceImage')?.value || '').trim();
  const hasFirstFrame = Boolean(firstFrame) || Boolean(pendingFirstFrame);
  $('videoHint').textContent = hasFirstFrame
    ? t('form.videoHintI2v', { res: $('videoResolution').value, w: width, h: height })
    : t('form.videoHint', {
      res: $('videoResolution').value,
      ratio: $('videoRatio').value,
      w: width,
      h: height,
    });
}

function syncKindUi() {
  const kind = currentKind();
  for (const group of document.querySelectorAll('.group[data-kind]')) {
    group.hidden = group.dataset.kind !== kind;
  }
  const limit = kind === 'image' && $('imageModel').value === 'image-01' ? 1500 : 7000;
  $('prompt').maxLength = limit;
  $('promptHint').textContent = t('form.prompt.hint', { limit });
  $('sourceLabel').textContent = kind === 'image' ? t('form.source.image') : t('form.source.video');
  $('sourceHint').textContent = kind === 'image'
    ? t('form.source.hint.image')
    : t('form.source.hint.video');
  $('sourceImage').placeholder = kind === 'image'
    ? t('form.source.ph.image')
    : t('form.firstFrame.ph');
}

function init() {
  loadSettings();
  const urlLang = new URLSearchParams(location.search).get('lang');
  const storedLang = localStorage.getItem(LANG_KEY);
  const initialLang = LANGS.includes(urlLang) ? urlLang : (LANGS.includes(storedLang) ? storedLang : 'ja');
  $('lang').value = initialLang;
  $('lang').addEventListener('change', (event) => applyLanguage(event.target.value));
  applyLanguage(initialLang, { refresh: false });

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
  $('sourceImage').addEventListener('input', () => {
    if ($('sourceImage').value.trim()) {
      pendingFirstFrame = null;
      showFirstFramePreview(null);
    }
    updateVideoHint();
  });
  $('sourceFile').addEventListener('change', async (event) => {
    const file = event.target.files && event.target.files[0];
    if (!file) return;
    try {
      pendingFirstFrame = await prepareFirstFrame(file);
      $('sourceImage').value = '';
      showFirstFramePreview(pendingFirstFrame);
      setStatus(`<p>${escapeHtml(t('msg.firstFrameReady', { name: pendingFirstFrame.name }))}</p>`, 'ok');
    } catch (error) {
      pendingFirstFrame = null;
      showFirstFramePreview(null);
      setStatus(`<p>${escapeHtml(error.message)}</p>`, 'err');
    }
    updateVideoHint();
  });
  $('clearSource').addEventListener('click', () => {
    pendingFirstFrame = null;
    $('sourceImage').value = '';
    $('sourceFile').value = '';
    showFirstFramePreview(null);
    updateVideoHint();
  });

  for (const id of ['owner', 'repo', 'branch', 'workflow', 'token']) {
    $(id).addEventListener('change', saveSettings);
  }
  $('clearToken').addEventListener('click', () => {
    localStorage.removeItem(KEYS.token);
    $('token').value = '';
    setStatus(`<p>${escapeHtml(t('msg.tokenCleared'))}</p>`);
  });
  $('presetBtn').addEventListener('click', () => {
    $('prompt').value = BASKETBALL_PROMPT;
  });
  $('form').addEventListener('submit', onSubmit);
  $('refreshBtn').addEventListener('click', () => refreshGallery());

  refreshGallery();
}

init();
