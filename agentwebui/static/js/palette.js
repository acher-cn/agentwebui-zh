// Command palette ⌘K (Command palette board): actions, chats (titles and message text), and settings.
import { html, useState, useEffect, useRef, store, useStore, api, navigate, dayGroup, mod } from './lib.js';
import { Icon } from './icons.js';
import { Dialog } from './ui.js';
import { newChat, openPicker, toggleSidebar, exportChat } from './actions.js';
import { setPrefs } from './prefs.js';

export function Palette({ onClose }) {
  const { chats, prefs, config } = useStore((s) => ({ chats: s.chats, prefs: s.prefs, config: s.config }));
  const [q, setQ] = useState('');
  const [found, setFound] = useState(null);
  const [hot, setHot] = useState(0);
  const list = useRef(null);
  useEffect(() => {
    const needle = q.trim();
    if (needle.length < 2) { setFound(null); return undefined; }
    const timer = setTimeout(() => api(`/api/search?q=${encodeURIComponent(needle)}`).then(setFound).catch(() => setFound(null)), 150);
    return () => clearTimeout(timer);
  }, [q]);
  const light = ['light', 'paper'].includes(prefs.theme);
  const n = q.trim().toLowerCase();
  const actions = [
    { label: '新建对话', keys: `${mod}N`, icon: 'plus', run: () => newChat() },
    ...(config?.agents || []).map((a) => ({ label: `用 ${a.name} 新建对话`, icon: 'agent', run: () => newChat(`agent:${a.id}`) })),
    { label: '新建临时对话', icon: 'temporary', run: () => newChat(undefined, { temporary: true }) },
    { label: '新建项目', icon: 'layers', run: () => store.set({ overlay: { type: 'project' } }) },
    ...(config?.roots?.length ? [{ label: '打开文件', icon: 'folder', run: () => navigate('#/files') }] : []),
    ...(store.get().chat && store.get().route.name === 'chat' ? [{ label: '将此对话导出为 Markdown', icon: 'export', run: () => exportChat(store.get().chat.id, 'md') }] : []),
    { label: '切换模型', keys: `${mod}M`, icon: 'sparkle', run: () => openPicker() },
    { label: '切换侧边栏', keys: `${mod}\\`, icon: 'panel', run: toggleSidebar },
    { label: light ? '切换到深色主题' : '切换到浅色主题', icon: light ? 'moon' : 'sun', run: () => setPrefs({ theme: light ? 'dark' : 'light' }) },
  ];
  const settings = [
    { label: '对话设置与默认值', icon: 'chat', run: () => navigate('#/settings/chat') },
    { label: '服务商与智能体', icon: 'plug', run: () => navigate('#/settings/providers') },
    { label: '语音', icon: 'mic', run: () => navigate('#/settings/voice') },
    { label: '通知', icon: 'notification', run: () => navigate('#/settings/notifications') },
    { label: '工作区与 Git', icon: 'workspace', run: () => navigate('#/settings/workspaces') },
    { label: '外观', icon: 'sun', run: () => navigate('#/settings/appearance') },
    { label: '键盘快捷键', keys: '?', icon: 'key', run: () => store.set({ overlay: { type: 'shortcuts' } }) },
  ];
  const match = (label) => !n || label.toLowerCase().includes(n);
  const chatItems = (found || chats.filter((c) => match(c.title || '新对话')).slice(0, n ? 20 : 6)).map((c) => ({
    label: c.title || '新对话', hint: c.snippet ? `  ·  ${c.snippet}` : `  ·  ${dayGroup(c.updated_at)}`, icon: c.kind === 'agent' ? 'agent' : 'chat',
    run: () => navigate(`#/c/${c.id}`),
  }));
  const sections = [
    { title: '操作', items: actions.filter((a) => match(a.label)) },
    { title: '对话', items: chatItems },
    { title: '设置', items: settings.filter((a) => match(a.label)) },
  ].filter((s) => s.items.length);
  const flat = sections.flatMap((s) => s.items);
  useEffect(() => setHot(0), [q, found]);
  useEffect(() => { list.current?.querySelector('[data-hot="1"]')?.scrollIntoView({ block: 'nearest' }); }, [hot]);
  const run = (item) => { onClose(); item.run(); };
  const onKey = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setHot((h) => Math.min(h + 1, flat.length - 1)); }
    if (e.key === 'ArrowUp') { e.preventDefault(); setHot((h) => Math.max(h - 1, 0)); }
    if (e.key === 'Enter') {
      e.preventDefault();
      if (flat[hot]) run(flat[hot]);
      else if (q.trim()) { onClose(); newChat(); setTimeout(() => window.dispatchEvent(new CustomEvent('awl:prefill', { detail: q.trim() })), 50); }
    }
  };
  let index = -1;
  return html`<${Dialog} onClose=${onClose} label="命令面板" width=${640} top=${120}>
    <div onKeyDown=${onKey}>
      <div class="pal-search">
        <${Icon} name="search" size=${18} style="color: var(--tx-3)" />
        <label for="cq" class="sr">搜索对话、操作和设置</label>
        <input id="cq" class="bare" value=${q} onInput=${(e) => setQ(e.target.value)} placeholder="搜索对话、操作和设置…" autocomplete="off" data-autofocus />
        <span class="kbd">Esc</span>
      </div>
      <div class="pal-list" ref=${list} role="listbox" aria-label="结果">
        ${sections.map((s) => html`<div key=${s.title}>
          <div class="pal-title">${s.title}</div>
          ${s.items.map((it) => { index += 1; const i = index; return html`<button key=${s.title + i} class="row pal-row" role="option" aria-selected=${i === hot}
            data-hot=${i === hot ? '1' : '0'} style=${i === hot ? 'background: var(--bg-active)' : ''} onMouseEnter=${() => setHot(i)} onClick=${() => run(it)}>
            <span class="pal-ico"><${Icon} name=${it.icon} size=${15} /></span>
            <span class="pal-label">${it.label}<span style="color: var(--tx-3)">${it.hint || ''}</span></span>
            ${it.keys && html`<span class="kbd">${it.keys}</span>`}
          </button>`; })}
        </div>`)}
        ${flat.length === 0 && html`<div class="pal-empty">没有匹配项。按 <span class="kbd">↵</span> 在新对话里询问“${q}”。</div>`}
      </div>
      <div class="pal-foot">
        <span><span class="kbd">↑↓</span>移动</span><span><span class="kbd">↵</span>打开</span>
        <span style="margin-left: auto"><span class="kbd">?</span>全部快捷键</span>
      </div>
    </div>
  <//>`;
}

export function Shortcuts({ onClose }) {
  const rows = [
    [`${mod}N`, '新建对话'], [`${mod}K`, '搜索对话、操作和设置'], [`${mod}M`, '切换模型'],
    [`${mod}\\`, '折叠或展开侧边栏'], ['↵', '发送'], ['⇧↵', '换行'],
    ['Esc', '停止回复，或关闭最上层'], ['?', '显示此列表'],
  ];
  return html`<${Dialog} onClose=${onClose} label="键盘快捷键" width=${460}>
    <div class="dh"><span class="ico"><${Icon} name="key" /></span><div><h3>键盘快捷键</h3><p>不用鼠标也能操作。</p></div></div>
    <div class="db" style="gap: 0">${rows.map(([k, d]) => html`<div class="pr" key=${k}><span class="kbd" style="min-width: 52px; text-align: center">${k}</span><span>${d}</span></div>`)}</div>
    <div class="df"><button class="btn btn-p" data-autofocus onClick=${onClose}>完成</button></div>
  <//>`;
}
