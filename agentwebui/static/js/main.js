// Boot, layout and global keys. The page opens straight into chat; a password, when set in .env, comes first.
import { html, render, useEffect, store, useStore, local, cx, api } from './lib.js';
import { applyPrefs, loadPrefs, loadChatPrefs } from './prefs.js';
import { Sidebar, Rail } from './sidebar.js';
import { Home } from './home.js';
import { ChatScreen } from './chat.js';
import { Settings } from './settings.js';
import { ModelPicker } from './picker.js';
import { Palette, Shortcuts } from './palette.js';
import { Confirm, Toasts, Dialog, closeTopLayer } from './ui.js';
import { Icon } from './icons.js';
import { SignIn, SystemState, OfflineBanner, Loading } from './states.js';
import { FilesScreen, FilePicker } from './files.js';
import { ProjectDialog, MoveDialog } from './projects.js';
import { VoiceMode } from './voice.js';
import { loadConfig, loadChats, loadProjects, onRoute, newChat, openPalette, openPicker, toggleSidebar, stop, renameChat, chatTarget, switchModel } from './actions.js';

const prefs = loadPrefs();
store.set({ prefs, chatPrefs: loadChatPrefs(), sidebar: local.get('sidebar', 'open') });
applyPrefs(prefs);

function Overlay() {
  const overlay = useStore((s) => s.overlay);
  if (!overlay) return null;
  const close = () => store.set({ overlay: null });
  switch (overlay.type) {
    case 'picker': return html`<${ModelPicker} ...${overlay} onClose=${close} />`;
    case 'palette': return html`<${Palette} onClose=${close} />`;
    case 'shortcuts': return html`<${Shortcuts} onClose=${close} />`;
    case 'confirm': return html`<${Confirm} ...${overlay} onClose=${close} />`;
    case 'rename': return html`<${Rename} ...${overlay} onClose=${close} />`;
    case 'files': return html`<${FilePicker} ...${overlay} onClose=${() => store.set({ overlay: overlay.back || null })} />`;
    case 'save': return html`<${FilePicker} mode="save" start=${overlay.folder} name=${overlay.name} content=${overlay.content} onClose=${close} />`;
    case 'project': return html`<${ProjectDialog} project=${overlay.project} moveChat=${overlay.moveChat} onClose=${close} />`;
    case 'move': return html`<${MoveDialog} chat=${overlay.chat} onClose=${close} />`;
    case 'image': return html`<${Lightbox} ...${overlay} onClose=${close} />`;
    default: return null;
  }
}

function Lightbox({ src, alt, onClose }) {
  return html`<${Dialog} onClose=${onClose} label=${alt || '图片'} width=${1100} class="lightbox">
    <div class="lb-head"><span class="g">${alt || '图片'}</span>
      <a class="btn btn-g btn-sm" href=${src} download=${alt || 'image'}><${Icon} name="download" size=${14} />下载</a>
      <a class="btn btn-g btn-sm" href=${src} target="_blank" rel="noopener">打开</a>
      <button class="ib" aria-label="关闭" onClick=${onClose} data-autofocus><${Icon} name="close" /></button></div>
    <div class="lb-body"><img src=${src} alt=${alt || ''} /></div>
  <//>`;
}

function Voice() {
  const voice = useStore((s) => s.voice);
  if (!voice?.active) return null;
  return html`<${VoiceMode} target=${voice.target} onSend=${voice.send} onClose=${() => store.set({ voice: null })} />`;
}

function Rename({ id, title, onClose }) {
  let value = title;
  const save = () => { if (value.trim()) renameChat(id, value.trim()); onClose(); };
  return html`<${Dialog} onClose=${onClose} label="重命名对话" width=${420}>
    <div class="dh"><div><h3>重命名对话</h3></div></div>
    <div class="db"><div class="f"><label for="rename">标题</label>
      <input id="rename" class="inp" value=${title} data-autofocus onInput=${(e) => { value = e.target.value; }} onKeyDown=${(e) => e.key === 'Enter' && save()} /></div></div>
    <div class="df"><button class="btn btn-g" onClick=${onClose}>取消</button><button class="btn btn-p" onClick=${save}>重命名对话</button></div>
  <//>`;
}

function Shell() {
  const { route, sidebar, drawer } = useStore((s) => ({ route: s.route, sidebar: s.sidebar, drawer: s.drawer }));
  const screen = route.name === 'home' ? html`<${Home} />`
    : route.name === 'chat' ? html`<${ChatScreen} />`
    : route.name === 'settings' ? html`<${Settings} />`
    : route.name === 'files' ? html`<${FilesScreen} />`
    : html`<${SystemState} kind="missing" />`;
  if (route.name === 'settings') return html`<div class="shell">${screen}</div>`;
  return html`<div class=${cx('shell', sidebar === 'rail' && 'collapsed')}>
    <a class="skip" href="#composer" onClick=${(e) => { e.preventDefault(); document.getElementById('composer')?.focus(); }}>跳到输入框</a>
    <div class="side-slot">${sidebar === 'rail' ? html`<${Rail} />` : html`<${Sidebar} />`}</div>
    <div class="rail-slot"><${Rail} /></div>
    ${drawer && html`<div class="scrim drawer-scrim" onClick=${() => store.set({ drawer: false })}></div><${Sidebar} drawer=${true} />`}
    <main class="main" id="main">
      <${OfflineBanner} />
      ${screen}
    </main>
  </div>`;
}

function App() {
  const { signedIn, config, bootError } = useStore((s) => ({ signedIn: s.signedIn, config: s.config, bootError: s.bootError }));
  useEffect(() => {
    const onHash = () => onRoute();
    window.addEventListener('hashchange', onHash);
    window.addEventListener('awl:signed-in', boot);
    boot();
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  useEffect(() => {
    const onKey = (e) => {
      const mod = e.metaKey || e.ctrlKey;
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable;
      if (e.key === 'Escape') {
        if (closeTopLayer()) { e.preventDefault(); return; }
        const { chat, live, drawer } = store.get();
        if (drawer) { store.set({ drawer: false }); return; }
        if (chat && live[chat.id]?.running && !typing) { stop(chat.id); return; }
      }
      if (!store.get().signedIn) return;
      if (mod && e.key.toLowerCase() === 'k') { e.preventDefault(); store.get().overlay?.type === 'palette' ? store.set({ overlay: null }) : openPalette(); }
      else if (mod && e.key.toLowerCase() === 'n' && !e.shiftKey) { e.preventDefault(); store.set({ overlay: null }); newChat(); }
      else if (mod && e.key.toLowerCase() === 'm') {
        e.preventDefault();
        const chat = store.get().chat;
        const route = store.get().route.name;
        openPicker(chat && route === 'chat' ? { value: chatTarget(chat), onPick: (t) => switchModel(chat.id, t) } : {});
      }
      else if (mod && e.key === '\\') { e.preventDefault(); toggleSidebar(); }
      else if (e.key === '?' && !typing && !mod) { e.preventDefault(); store.set({ overlay: { type: 'shortcuts' } }); }
    };
    window.addEventListener('keydown', onKey);
    const online = () => { store.set({ offline: false }); loadChats(); };
    const offline = () => store.set({ offline: true });
    window.addEventListener('online', online);
    window.addEventListener('offline', offline);
    const poll = setInterval(() => { if (store.get().signedIn && !document.hidden) loadChats(); }, 15000);
    return () => { window.removeEventListener('keydown', onKey); clearInterval(poll); };
  }, []);
  if (bootError) return html`<${SystemState} kind="error" detail=${bootError} />`;
  if (signedIn === false) return html`<${SignIn} /><${Toasts} />`;
  if (!config) return html`<${Loading} />`;
  return html`<${Shell} /><${Overlay} /><${Voice} /><${Toasts} />`;
}

async function boot() {
  try {
    const session = await api('/api/session');
    store.set({ passwordRequired: session.password_required, emailRequired: session.email_required, signedIn: session.signed_in });
    if (!session.signed_in) return;
    const config = await loadConfig();
    brandDefaults(config.brand);
    await Promise.all([loadChats(), loadProjects()]);
    const { chats, chatPrefs } = store.get();
    if (!location.hash.replace(/^#\/?/, '') && chatPrefs.startPage === 'last' && chats.find((c) => !c.archived)) {
      history.replaceState(null, '', `#/c/${chats.find((c) => !c.archived).id}`);
    }
    await onRoute();
  } catch (e) {
    if (e.status === 401) return;
    store.set(e.status === 0 ? { offline: true, bootError: e.message } : { bootError: e.message });
  }
}

// BRAND_THEME and BRAND_ACCENT in .env are where a browser starts; its own appearance choice wins once made.
function brandDefaults(brand) {
  if (!brand || local.get('appearance', null)) return;
  const next = { ...store.get().prefs };
  if (['dark', 'light', 'system', 'graphite', 'terminal', 'paper', 'hc'].includes(brand.theme)) next.theme = brand.theme;
  if (/^#[0-9a-f]{6}$/i.test(brand.accent || '')) Object.assign(next, { theme: 'custom', base: brand.theme === 'light' ? 'light' : 'dark', custom: brand.accent.toLowerCase() });
  store.set({ prefs: next });
  applyPrefs(next);
}

window.addEventListener('error', (e) => console.error(e.error || e.message));
// iOS Safari ignores user-scalable=no, so block pinch zoom at the event level
// too (gesturestart alone is not enough; multi-touch moves must be stopped).
for (const type of ['gesturestart', 'gesturechange']) {
  document.addEventListener(type, (e) => e.preventDefault(), { passive: false });
}
document.addEventListener('touchmove', (e) => { if (e.touches.length > 1) e.preventDefault(); }, { passive: false });
// Double-tap zoom: iOS Safari still zooms on a quick second tap in places
// touch-action does not reach, so swallow that second tap's default. Only
// non-interactive targets: buttons/links/inputs keep rapid taps and word
// selection, and long-press selection is untouched. Trade-off: double-tap
// word-select on plain message text no longer fires (long-press still does).
let lastTap = null;
document.addEventListener('touchend', (e) => {
  if (e.touches.length || e.changedTouches.length !== 1) { lastTap = null; return; }
  const t = e.changedTouches[0];
  const now = Date.now();
  const dbl = lastTap && now - lastTap.time < 350
    && Math.hypot(t.clientX - lastTap.x, t.clientY - lastTap.y) < 40;
  lastTap = dbl ? null : { time: now, x: t.clientX, y: t.clientY };
  if (dbl && !e.target.closest('button, a, input, textarea, select, label, [role="button"], [contenteditable]')) {
    e.preventDefault();
  }
}, { passive: false });
render(html`<${App} />`, document.getElementById('root'));
// 首帧渲染完才置挂载标记：入口里的看门狗靠它判断骨架已被真界面替换，
// 置早了（渲染前）加载失败时看门狗会误判已挂载、不再兜底刷新。
requestAnimationFrame(() => { window.__awMounted = true; });
export { Icon };
