// Sidebar (Main, Home, Sidebar states and Organize chats boards), the 56px rail when collapsed, and the drawer on
// small screens.
import { html, useState, useRef, useEffect, store, useStore, cx, dayGroup, navigate, mod, api, toast, local } from './lib.js';
import { Icon } from './icons.js';
import { Logo, targetLogo } from './logos.js';
import { BrandLogo } from './brand.js';
import { Menu, MenuItem, MenuSep, confirm, useToggle } from './ui.js';
import { renameChat, deleteChat, openPalette, openPicker, toggleSidebar, newChat, pinChat, archiveChat, cloneChat, exportChat } from './actions.js';
import { startInProject } from './projects.js';

export function Sidebar({ drawer = false }) {
  const { chats, route, config, live, projects } = useStore((s) => ({ chats: s.chats, route: s.route, config: s.config, live: s.live, projects: s.projects }));
  const [showArchived, setShowArchived] = useState(false);
  const [open, setOpen] = useState(() => local.get('openProjects', {}));
  const close = () => store.set({ drawer: false });
  const go = (hash) => { close(); navigate(hash); };
  const active = chats.filter((c) => !c.archived);
  const archived = chats.filter((c) => c.archived);
  const pinned = active.filter((c) => c.pinned);
  const projectIds = new Set(projects.map((p) => p.id));
  const loose = active.filter((c) => !c.pinned && !projectIds.has(c.project_id));
  const groups = [];
  for (const chat of loose) {
    const name = dayGroup(chat.updated_at);
    let group = groups.find((g) => g.name === name);
    if (!group) groups.push(group = { name, chats: [] });
    group.chats.push(chat);
  }
  const current = route.name === 'chat' ? route.id : null;
  const agents = config?.agents || [];
  const brand = config?.brand || {};
  const toggleProject = (id) => { const next = { ...open, [id]: !open[id] }; setOpen(next); local.set('openProjects', next); };
  const row = (chat) => html`<${ChatRow} key=${chat.id} chat=${chat} on=${chat.id === current} live=${live[chat.id]} go=${() => go(`#/c/${chat.id}`)} />`;
  return html`<aside class=${cx('side', drawer && 'drawer')} aria-label=${drawer ? '菜单' : '侧边栏'}>
    <div class="side-head">
      <${BrandLogo} size=${22} />
      <span class="brand">${brand.name || 'AgentWebUI'}</span>
      ${drawer
        ? html`<button class="ib" aria-label="关闭菜单" onClick=${close}><${Icon} name="close" /></button>`
        : html`<button class="ib" aria-label="收起侧边栏" title=${`收起侧边栏  ${mod}\\`} onClick=${toggleSidebar}><${Icon} name="panel" /></button>`}
    </div>
    <div class="side-group" style="margin-top: 6px">
      <button class=${cx('nav', route.name === 'home' && 'on')} style="color: var(--tx)" aria-current=${route.name === 'home' ? 'page' : undefined}
        onClick=${() => { close(); newChat(undefined, { project: null }); }}><${Icon} name="new-chat" /><span class="t">新对话</span><span class="kbd">${mod}N</span></button>
      <button class="nav" onClick=${() => { close(); openPalette(); }}><${Icon} name="search" /><span class="t">搜索</span><span class="kbd">${mod}K</span></button>
    </div>
    <div class="side-group" style="margin-top: 10px">
      ${config?.roots?.length > 0 && html`<button class=${cx('nav', route.name === 'files' && 'on')} onClick=${() => go('#/files')}><${Icon} name="folder" /><span class="t">文件</span></button>`}
      <button class="nav" onClick=${() => { close(); openPicker({ tab: 'agents' }); }}><${Icon} name="agent" /><span class="t">智能体</span>${agents.length > 0 && html`<span class="count">${agents.length}</span>`}</button>
      <button class="nav" onClick=${() => { close(); store.set({ overlay: { type: 'project' } }); }}><${Icon} name="layers" /><span class="t">新建项目</span></button>
    </div>
    <div class="side-list">
      ${drawer && agents.length > 0 && html`<div class="lbl">智能体</div>
        ${agents.map((a) => html`<button class="nav" key=${a.id} onClick=${() => { close(); newChat(`agent:${a.id}`); }}>
          <span class="dot" style=${`animation: none; background: ${a.running ? 'var(--ok)' : 'var(--tx-3)'}`}></span>
          <span class="t">${a.name}</span><span class="count">${a.running ? '运行中' : '空闲'}</span></button>`)}`}
      ${showArchived ? html`
        <div class="lbl" style="display: flex; align-items: center"><span style="flex: 1">已归档</span>
          <button class="btn btn-g btn-sm" style="height: 22px; padding: 0 6px" onClick=${() => setShowArchived(false)}>完成</button></div>
        ${archived.length === 0 && html`<div class="side-empty"><${Icon} name="archive" size=${18} />没有已归档的对话。</div>`}
        ${archived.map(row)}` : html`
        ${projects.length > 0 && html`<div class="lbl">项目</div>
          ${projects.map((p) => {
            const inside = active.filter((c) => c.project_id === p.id && !c.pinned);
            return html`<div key=${p.id}>
              <${ProjectRow} project=${p} open=${!!open[p.id]} count=${inside.length} onToggle=${() => toggleProject(p.id)} onNew=${() => { close(); startInProject(p); }} />
              ${open[p.id] && html`<div class="side-nest">${inside.map(row)}${!inside.length && html`<div class="side-empty" style="padding: 6px 10px; align-items: flex-start">还没有对话。</div>`}</div>`}
            </div>`;
          })}`}
        ${pinned.length > 0 && html`<div class="lbl">已置顶</div>${pinned.map(row)}`}
        ${active.length === 0 && html`<div class="side-empty"><${Icon} name="chat" size=${18} />你的对话会显示在这里。</div>`}
        ${groups.map((g) => html`<div key=${g.name}><div class="lbl">${g.name}</div>${g.chats.map(row)}</div>`)}
        ${archived.length > 0 && html`<button class="nav" style="margin-top: 8px; color: var(--tx-3)" onClick=${() => setShowArchived(true)}><${Icon} name="archive" /><span class="t">已归档</span><span class="count">${archived.length}</span></button>`}`}
    </div>
    <${Account} />
  </aside>`;
}

function ProjectRow({ project, open, count, onToggle, onNew }) {
  const menu = useToggle();
  return html`<div class=${cx('row-wrap', menu.open && 'menu-open')}>
    <button class="nav" aria-expanded=${open} onClick=${onToggle} title=${project.folder || project.name}>
      <${Icon} name="chevron-right" size=${14} class="chev" style=${open ? 'transform: rotate(90deg)' : ''} />
      <${Icon} name="layers" size=${15} /><span class="t">${project.name}</span>${count > 0 && html`<span class="count">${count}</span>`}</button>
    <button class="row-more" ref=${menu.ref} aria-label=${`${project.name} 的操作`} aria-haspopup="menu" onClick=${menu.toggle}><${Icon} name="more" size=${14} /></button>
    ${menu.open && html`<${Menu} anchor=${menu.ref} onClose=${menu.close} label="项目操作" width=${210}>
      <${MenuItem} icon="new-chat" onClick=${onNew}>在项目中新建对话<//>
      ${project.folder && store.get().config?.roots?.length > 0 && html`<${MenuItem} icon="folder-open" onClick=${() => navigate(`#/files?path=${encodeURIComponent(project.folder)}`)}>打开项目文件夹<//>`}
      <${MenuItem} icon="edit" onClick=${() => store.set({ overlay: { type: 'project', project } })}>编辑项目…<//>
    <//>`}
  </div>`;
}

function ChatRow({ chat, on, live, go }) {
  const menu = useToggle();
  const [renaming, setRenaming] = useState(false);
  const [draft, setDraft] = useState(''); // kept here, so a redraw or a new title doesn't replace what you type
  const input = useRef(null);
  useEffect(() => { if (renaming) { input.current?.focus(); input.current?.select(); } }, [renaming]);
  const running = chat.running || live?.running;
  const waiting = chat.waiting || live?.waiting;
  const finish = async (save) => {
    const title = input.current?.value.trim();
    setRenaming(false);
    if (save && title && title !== chat.title) await renameChat(chat.id, title);
  };
  if (renaming) {
    return html`<div class="rename">
      <label class="sr" for=${`rn-${chat.id}`}>对话标题</label>
      <input id=${`rn-${chat.id}`} ref=${input} class="bare" value=${draft} onInput=${(e) => setDraft(e.target.value)}
        onKeyDown=${(e) => { if (e.key === 'Enter') finish(true); if (e.key === 'Escape') { e.stopPropagation(); finish(false); } }}
        onBlur=${() => finish(true)} />
    </div>`;
  }
  return html`<div class=${cx('row-wrap', menu.open && 'menu-open')}>
    <a class=${cx('nav', on && 'on')} href=${`#/c/${chat.id}`} aria-current=${on ? 'page' : undefined}
      onClick=${(e) => { e.preventDefault(); go(); }} title=${chat.title || '新对话'}>
      <span class="row-mark"><${Logo} name=${targetLogo(`${chat.kind}:${chat.target}`, store.get().config)} size=${14} icon=${chat.kind === 'agent' ? 'agent' : 'chat'} /></span>
      <span class="t">${chat.title || '新对话'}</span>
      ${waiting
        ? html`<span class="dot" title="等你回复" style="background: var(--warn)"></span>`
        : running && html`<span class="dot" title="正在回复" style="background: var(--ac-tx)"></span>`}
    </a>
    <button class="row-more" ref=${menu.ref} aria-label=${`${chat.title || '新对话'} 的操作`} aria-haspopup="menu"
      aria-expanded=${menu.open} onClick=${menu.toggle}><${Icon} name="more" size=${14} /></button>
    ${menu.open && html`<${Menu} anchor=${menu.ref} onClose=${menu.close} label="对话操作" width=${210}>
      <${MenuItem} icon="edit" onClick=${() => { setDraft(chat.title || ''); setRenaming(true); }}>重命名<//>
      <${MenuItem} icon="pin" onClick=${() => pinChat(chat.id, !chat.pinned)}>${chat.pinned ? '取消置顶' : '置顶'}<//>
      <${MenuItem} icon="layers" onClick=${() => store.set({ overlay: { type: 'move', chat } })}>移到项目…<//>
      <${MenuItem} icon="clone" onClick=${() => cloneChat(chat.id)}>克隆<//>
      <${MenuItem} icon="export" onClick=${() => exportChat(chat.id, 'md')}>导出为 Markdown<//>
      <${MenuItem} icon="archive" onClick=${() => archiveChat(chat.id, !chat.archived)}>${chat.archived ? '取消归档' : '归档'}<//>
      <${MenuSep} />
      <${MenuItem} icon="delete" danger onClick=${() => confirm({
        title: '删除这个对话？', danger: true, action: '删除对话',
        body: `“${chat.title || '新对话'}”及其消息将被永久删除。`,
        onConfirm: () => deleteChat(chat.id),
      })}>删除…<//>
    <//>`}
  </div>`;
}

function Account() {
  const { config, passwordRequired } = useStore((s) => ({ config: s.config, passwordRequired: s.passwordRequired }));
  const menu = useToggle();
  const name = config?.user_name || '你';
  const signOut = async () => {
    await api('/api/logout', { method: 'POST' }).catch(() => {});
    store.set({ signedIn: false });
    toast('已退出登录。');
  };
  const to = (hash) => { store.set({ drawer: false }); navigate(hash); };
  return html`<div class="side-foot">
    <button class="account" ref=${menu.ref} aria-haspopup="menu" aria-expanded=${menu.open} onClick=${menu.toggle}>
      <span class="avatar">${name.slice(0, 1).toUpperCase()}</span>
      <span class="who"><span class="n">${name}</span><span class="r">${passwordRequired ? '已登录' : '在这台电脑上'}</span></span>
      <${Icon} name="chevrons-v" style="color: var(--tx-3)" />
    </button>
    ${menu.open && html`<${Menu} anchor=${menu.ref} onClose=${menu.close} label="账户" width=${240} up=${true}>
      <${MenuItem} icon="settings" onClick=${() => to('#/settings/chat')}>设置<//>
      <${MenuItem} icon="palette" onClick=${() => to('#/settings/appearance')}>外观<//>
      <${MenuItem} icon="plug" onClick=${() => to('#/settings/providers')}>服务商与智能体<//>
      ${config?.roots?.length > 0 && html`<${MenuItem} icon="folder" onClick=${() => to('#/files')}>文件<//>`}
      <${MenuItem} icon="key" keys="?" onClick=${() => store.set({ overlay: { type: 'shortcuts' } })}>键盘快捷键<//>
      ${passwordRequired && html`<${MenuSep} /><${MenuItem} icon="signout" onClick=${signOut}>退出登录<//>`}
    <//>`}
  </div>`;
}

export function Rail() {
  const { route, config } = useStore((s) => ({ route: s.route, config: s.config }));
  return html`<nav class="rail" aria-label="侧边栏（已收起）">
    <${BrandLogo} size=${22} alt=${config?.brand?.name || 'AgentWebUI'} style="margin: 9px 0 10px" />
    <button class="ib" aria-label="展开侧边栏" title=${`展开侧边栏  ${mod}\\`} onClick=${toggleSidebar}><${Icon} name="panel" /></button>
    <button class=${cx('ib', route.name === 'home' && 'on')} aria-label="新对话" title=${`新对话  ${mod}N`} onClick=${() => newChat()}><${Icon} name="new-chat" /></button>
    <button class="ib" aria-label="搜索" title=${`搜索  ${mod}K`} onClick=${openPalette}><${Icon} name="search" /></button>
    ${config?.roots?.length > 0 && html`<button class=${cx('ib', route.name === 'files' && 'on')} aria-label="文件" title="文件" onClick=${() => navigate('#/files')}><${Icon} name="folder" /></button>`}
    <button class="ib" aria-label="智能体" title="智能体" onClick=${() => openPicker({ tab: 'agents' })}><${Icon} name="agent" /></button>
    <span style="flex: 1"></span>
    <button class="ib" aria-label="设置" title="设置" onClick=${() => navigate('#/settings/chat')}><${Icon} name="settings" /></button>
  </nav>`;
}
