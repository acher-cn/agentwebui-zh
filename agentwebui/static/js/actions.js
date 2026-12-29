// Everything the screens do: load, send, stream, stop, answer, retry, switch, and move between screens.
import { api, readEvents, store, local, drafts, navigate, toast, ApiError, readBase64, saveFile } from './lib.js';
import { logoUrl } from './brand.js';

export async function loadConfig() {
  const config = await api('/api/config');
  store.set({ config });
  followChecks(config);
  return config;
}

// Whether each model runs locally is checked in the background: read the config again until the check settles.
let following = 0;
export function followChecks(config, tries = 0) {
  clearTimeout(following);
  if (tries >= 20 || !config?.models_checking) return;
  following = setTimeout(async () => {
    try {
      const next = await api('/api/config');
      store.set({ config: next });
      followChecks(next, tries + 1);
    } catch { /* the next loadConfig() tries again */ }
  }, 1000);
}

export async function loadChats() {
  try {
    const chats = await api('/api/chats');
    const chat = store.get().chat;
    const fresh = chat && chats.find((c) => c.id === chat.id);
    const patch = fresh && (fresh.title !== chat.title || fresh.pinned !== chat.pinned || fresh.archived !== chat.archived || fresh.project_id !== chat.project_id)
      ? { chats, chat: { ...chat, title: fresh.title, pinned: fresh.pinned, archived: fresh.archived, project_id: fresh.project_id } } : { chats };
    store.set(patch);
  }
  catch (e) { if (e.status !== 401) store.set({ offline: e.status === 0 }); }
}

export async function loadProjects() {
  try { store.set({ projects: await api('/api/projects') }); }
  catch { /* the sidebar shows none */ }
}

export function targets(config = store.get().config) {
  if (!config) return [];
  return config.models.map((m) => ({ value: `model:${m.id}`, kind: 'model', name: m.model, model: m }));
}

export function describeTarget(value, config = store.get().config) {
  if (!value || !config) return null;
  const rest = value.slice(value.indexOf(':') + 1);
  const model = config.models.find((m) => m.id === rest);
  const name = model ? model.model : rest.slice(rest.indexOf('/') + 1);
  return { kind: 'model', value, name, model, missing: !model };
}

export const chatTarget = (chat) => (chat && chat.kind ? `${chat.kind}:${chat.target}` : null);

export function defaultTarget() {
  const all = targets();
  const saved = local.get('defaultTarget', null);
  if (saved && all.some((t) => t.value === saved)) return saved;
  return all[0]?.value || null;
}

// --- routing ---
export function parseRoute(hash = location.hash) {
  const path = hash.replace(/^#\/?/, '');
  const [head, query = ''] = path.split('?');
  const [first, second] = head.split('/');
  const params = new URLSearchParams(query);
  if (first === 'c' && second) return { name: 'chat', id: second };
  if (first === 'settings') return { name: 'settings', section: second || 'appearance' };
  if (first === 'files') return { name: 'files', path: params.get('path') || '', file: params.get('file') || '' };
  if (!first) return { name: 'home' };
  return { name: 'missing' };
}

export async function onRoute() {
  const route = parseRoute();
  const previous = store.get().chat;
  store.set({ route, drawer: false });
  // A temporary chat disappears once you leave it.
  if (previous?.temporary && !(route.name === 'chat' && route.id === previous.id)) forgetTemporary(previous.id);
  if (route.name === 'chat') await openChat(route.id);
  else store.set({ chat: null });
}

function forgetTemporary(id) {
  if (store.get().live[id]?.running) return;
  api(`/api/chats/${id}`, { method: 'DELETE' }).catch(() => {});
}

export function newChat(target, { temporary = false, project = null } = {}) {
  const patch = { draftTemporary: temporary };
  if (target) patch.draftTarget = target;
  if (project !== undefined) patch.draftProject = project;
  store.set(patch);
  navigate('#/');
  requestAnimationFrame(() => document.getElementById('composer')?.focus());
}

export async function openChat(id) {
  if (store.get().chat?.id !== id) store.set({ chat: { id, loading: true, messages: [] } });
  try {
    const chat = await api(`/api/chats/${id}`);
    if (store.get().route.id !== id) return;
    store.set({ chat });
    if (chat.running && !store.get().live[id]?.following) {
      setLive(id, { running: true, parts: [], following: true });
      const response = await api(`/api/chats/${id}/events`, { raw: true });
      follow(id, response);
    }
  } catch (e) {
    if (e.status === 404) store.set({ chat: { id, missing: true, messages: [] } });
    else if (e.status !== 401) store.set({ chat: { id, error: e.message, messages: [] } });
  }
}

// --- live replies ---
function setLive(id, patch) {
  store.set((s) => ({ live: { ...s.live, [id]: { ...(s.live[id] || { parts: [] }), ...patch } } }));
}

function upsert(parts, part) {
  const i = parts.findIndex((p) => p.type === part.type && p.id === part.id);
  if (i < 0) return [...parts, part];
  const next = parts.slice();
  next[i] = part;
  return next;
}

function fold(live, event) {
  const parts = live.parts || [];
  switch (event.type) {
    case 'delta':
    case 'thought': {
      const kind = event.type === 'delta' ? 'text' : 'thought';
      const last = parts[parts.length - 1];
      if (last && last.type === kind) return { ...live, parts: [...parts.slice(0, -1), { ...last, text: last.text + event.text }] };
      return { ...live, parts: [...parts, { type: kind, text: event.text, started: Date.now() }] };
    }
    case 'notice':
      return { ...live, parts: [...parts, { type: 'notice', text: event.text }] };
    case 'search':
      return { ...live, parts: [...parts, { type: 'search', query: event.query, sources: null }] };
    case 'sources': {
      const next = parts.slice();
      for (let i = next.length - 1; i >= 0; i--) {
        if (next[i].type === 'search' && next[i].sources === null) { next[i] = { ...next[i], sources: event.sources }; break; }
      }
      return { ...live, parts: next };
    }
    case 'error':
      return { ...live, error: event.message };
    default:
      return live;
  }
}

async function follow(id, response) {
  let queue = [];
  let scheduled = false;
  const flush = () => {
    scheduled = false;
    const events = queue;
    queue = [];
    let live = store.get().live[id] || { parts: [] };
    for (const event of events) {
      if (event.type === 'user') {
        const chat = store.get().chat;
        if (chat?.id === id && !chat.messages.some((m) => m.id === event.message.id)) {
          store.set({ chat: { ...chat, messages: [...chat.messages, event.message] } });
        }
      } else if (event.type === 'message') {
        const chat = store.get().chat;
        if (chat?.id === id) store.set({ chat: { ...chat, messages: [...chat.messages, event.message] } });
        live = { ...live, parts: [], error: null, done: true, lastReply: event.message };
      } else if (event.type === 'end') {
        live = { ...live, running: false, following: false };
      } else {
        live = fold(live, event);
      }
    }
    setLive(id, live);
    if (events.some((e) => e.type === 'end')) {
      loadChats();
      notifyDone(id, live);
    }
  };
  try {
    await readEvents(response, (event) => {
      queue.push(event);
      if (!scheduled) { scheduled = true; requestAnimationFrame(flush); }
    });
  } catch {
    // The connection dropped; the reply keeps running on the server and the chat picks it up again on open.
  }
  if (queue.length) flush();
  const live = store.get().live[id];
  if (live?.running) {
    setLive(id, { running: false, following: false });
    if (store.get().chat?.id === id) setTimeout(() => openChat(id), 800);
  }
}

// Send a message. A new chat is created first from the home screen's choices (model, project, temporary).
// `edit` sends a new version of an earlier message.
export async function send(text, { target, files = [], project, temporary, edit, effort, webSearch } = {}) {
  const state = store.get();
  let chat = state.chat;
  try {
    if (!chat || state.route.name !== 'chat') {
      const prefs = state.chatPrefs || {};
      const modelConfig = {
        ...(prefs.instructions ? { instructions: prefs.instructions } : {}),
        ...(prefs.temperature != null ? { temperature: prefs.temperature } : {}),
        ...(prefs.maxTokens ? { max_tokens: prefs.maxTokens } : {}),
        ...(effort ? { reasoning_effort: effort } : {}),
        ...(webSearch ? { web_search: true } : {}),
      };
      chat = await api('/api/chats', { method: 'POST', body: { target, config: modelConfig, project_id: project || undefined, temporary: !!temporary } });
      const title = (text || files[0]?.name || '').split('\n')[0].slice(0, 60);
      chat = { ...chat, title };
      store.set({ chat: { ...chat, messages: [], running: true }, draftTarget: null, draftTemporary: false });
      if (!chat.temporary) store.set((s) => ({ chats: [{ ...chat, running: true }, ...s.chats] }));
      history.pushState(null, '', `#/c/${chat.id}`);
      store.set({ route: { name: 'chat', id: chat.id } });
    }
    if (edit != null) {
      const at = chat.messages.findIndex((m) => m.id === edit);
      if (at >= 0) store.set({ chat: { ...chat, messages: chat.messages.slice(0, at) } });
    }
    setLive(chat.id, { running: true, parts: [], error: null, following: true, sentAt: Date.now(), voice: state.voice?.active });
    const response = await api(`/api/chats/${chat.id}/messages`, { method: 'POST', body: { text, files: files.map((f) => f.id), edit: edit ?? undefined }, raw: true });
    if (!chat.temporary) loadChats();
    await follow(chat.id, response);
    return true;
  } catch (e) {
    if (chat?.id) setLive(chat.id, { running: false, following: false });
    toast(e instanceof ApiError ? e.message : '消息发送失败。');
    if (edit != null && chat?.id) openChat(chat.id);
    return false;
  }
}

export async function upload(file) {
  const limit = (store.get().config?.upload_mb || 25) * 1024 * 1024;
  if (file.size > limit) throw new ApiError(413, `${file.name} 超过 ${store.get().config?.upload_mb || 25} MB 上限。`);
  const data = await readBase64(file);
  return api('/api/files', { method: 'POST', body: { name: file.name || '粘贴的图片.png', type: file.type || '', data } });
}

export async function retry(chatId) {
  const chat = store.get().chat;
  if (chat?.id === chatId) {
    const messages = chat.messages.slice();
    if (messages.length && messages[messages.length - 1].role === 'assistant') messages.pop();
    store.set({ chat: { ...chat, messages } });
  }
  setLive(chatId, { running: true, parts: [], error: null, following: true, sentAt: Date.now() });
  try {
    const response = await api(`/api/chats/${chatId}/retry`, { method: 'POST', raw: true });
    await follow(chatId, response);
  } catch (e) {
    setLive(chatId, { running: false, following: false });
    toast(e.message);
    openChat(chatId);
  }
}

export async function showVersion(chatId, messageId) {
  try {
    const { messages } = await api(`/api/chats/${chatId}/version`, { method: 'POST', body: { message: messageId } });
    const chat = store.get().chat;
    if (chat?.id === chatId) store.set({ chat: { ...chat, messages } });
  } catch (e) { toast(e.message); }
}

export async function stop(chatId) {
  try { await api(`/api/chats/${chatId}/cancel`, { method: 'POST' }); }
  catch (e) { toast(e.message); }
}

export async function switchModel(chatId, target) {
  try {
    const updated = await api(`/api/chats/${chatId}`, { method: 'PATCH', body: { target } });
    const chat = store.get().chat;
    if (chat?.id === chatId) store.set({ chat: { ...chat, ...updated } });
    loadChats();
  } catch (e) { toast(e.message); }
}

// Optimistic: the UI (effort radio, web-search switch, …) moves on the tap,
// the PATCH runs behind it. Waiting for the server first left the old check
// sitting there for ~1s on a slow link. A failed save rolls back; a newer
// tap supersedes an older in-flight one so responses can't revert it.
const updateSeq = new Map();
export async function updateChat(id, patch, done) {
  const seq = (updateSeq.get(id) || 0) + 1;
  updateSeq.set(id, seq);
  const before = store.get().chat;
  const snapshot = before?.id === id ? Object.fromEntries(Object.keys(patch).map((k) => [k, before[k]])) : null;
  if (snapshot) store.set({ chat: { ...before, ...patch } });
  try {
    const updated = await api(`/api/chats/${id}`, { method: 'PATCH', body: patch });
    if (updateSeq.get(id) !== seq) return updated;
    const chat = store.get().chat;
    if (chat?.id === id) store.set({ chat: { ...chat, ...updated } });
    loadChats();
    if (done) toast(done);
    return updated;
  } catch (e) {
    if (snapshot && updateSeq.get(id) === seq) {
      const chat = store.get().chat;
      if (chat?.id === id) store.set({ chat: { ...chat, ...snapshot } });
    }
    toast(e.message);
    return null;
  }
}

export const renameChat = (id, title) => updateChat(id, { title });
export const pinChat = (id, pinned) => updateChat(id, { pinned }, pinned ? '已置顶。' : '已取消置顶。');
export const archiveChat = (id, archived) => updateChat(id, { archived }, archived ? '已归档，可在侧边栏的“已归档”里找到。' : '已移回对话列表。');
export const moveToProject = (id, projectId) => updateChat(id, { project_id: projectId || '' }, projectId ? '已移动到项目。' : '已移出项目。');

export async function cloneChat(id) {
  try {
    const copy = await api(`/api/chats/${id}/clone`, { method: 'POST' });
    await loadChats();
    navigate(`#/c/${copy.id}`);
    toast('已复制。');
  } catch (e) { toast(e.message); }
}

export async function deleteChat(id) {
  try {
    await api(`/api/chats/${id}`, { method: 'DELETE' });
    drafts.set(id, '');
    if (store.get().route.id === id) navigate('#/');
    await loadChats();
    toast('对话已删除。');
  } catch (e) { toast(e.message); }
}

// Markdown or JSON of the thread on screen, downloaded by the browser.
export async function exportChat(id, format) {
  try {
    const chat = store.get().chat?.id === id ? store.get().chat : await api(`/api/chats/${id}`);
    const name = (chat.title || '对话').replace(/[^\w\- \u4e00-\u9fff]+/g, '').trim().slice(0, 60) || '对话';
    if (format === 'json') {
      saveFile(`${name}.json`, JSON.stringify({ title: chat.title, kind: chat.kind, target: chat.target, created_at: chat.created_at,
        messages: chat.messages.filter((m) => m.role !== 'note').map(({ role, content, parts, meta, created_at }) => ({ role, content, parts, meta, created_at })) }, null, 2), 'application/json');
      return;
    }
    const who = describeTarget(chatTarget(chat))?.name || chat.target;
    const lines = [`# ${chat.title || '对话'}`, '', `_${who} · ${new Date(chat.created_at * 1000).toLocaleString('zh-CN')}_`, ''];
    for (const m of chat.messages) {
      if (m.role === 'note') continue;
      lines.push(m.role === 'user' ? '## 你' : `## ${who}`, '');
      for (const f of m.meta?.files || []) lines.push(`- 附件：${f.name}`);
      lines.push(m.content || '', '');
    }
    saveFile(`${name}.md`, lines.join('\n'), 'text/markdown');
  } catch (e) { toast(e.message); }
}

// --- projects ---
export async function saveProject(id, fields) {
  try {
    const project = await api(id ? `/api/projects/${id}` : '/api/projects', { method: id ? 'PATCH' : 'POST', body: fields });
    await loadProjects();
    toast(id ? '项目已保存。' : `已创建 ${project.name}。`);
    return project;
  } catch (e) { toast(e.message); return null; }
}

export async function deleteProject(id) {
  try {
    await api(`/api/projects/${id}`, { method: 'DELETE' });
    await Promise.all([loadProjects(), loadChats()]);
    toast('项目已删除，其中的对话已保留。');
  } catch (e) { toast(e.message); }
}

// --- overlays and layout ---
export const openPalette = () => store.set({ overlay: { type: 'palette' } });
export const openPicker = (options = {}) => store.set({ overlay: { type: 'picker', ...options } });
export function toggleSidebar() {
  if (innerWidth <= 1024) { store.set((s) => ({ drawer: !s.drawer })); return; }
  const next = store.get().sidebar === 'open' ? 'rail' : 'open';
  local.set('sidebar', next);
  store.set({ sidebar: next });
}
export function toggleInspector(tab) {
  store.set((s) => ({ inspector: s.inspector === tab ? null : tab }));
}

// --- telling you when a reply finishes or fails while you look elsewhere ---
function notify(title, body, id) {
  if (!document.hidden || !('Notification' in window) || Notification.permission !== 'granted') return;
  try {
    const n = new Notification(title, { body, tag: id, icon: logoUrl(store.get().prefs) });
    n.onclick = () => { window.focus(); navigate(`#/c/${id}`); n.close(); };
  } catch { /* not shown */ }
}
function chatTitle(id) { return store.get().chats.find((c) => c.id === id)?.title || '一个对话'; }
function elsewhere(id) { return document.hidden || store.get().chat?.id !== id; }
function notifyDone(id, live) {
  const prefs = store.get().chatPrefs || {};
  const failed = !!live.error;
  if (failed ? !prefs.notifyFail : !prefs.notifyFinish) return;
  notify(failed ? '回复失败' : '回复已完成', chatTitle(id), id);
  if (prefs.inApp && !document.hidden && elsewhere(id)) toast(failed ? `${chatTitle(id)} 的回复失败了。` : `${chatTitle(id)} 有新回复。`, { action: '打开', onAction: () => navigate(`#/c/${id}`) });
}
