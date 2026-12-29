// Files: browse the shared folders, view and edit a file, upload, search and go to file. Also the file and
// folder picker the composer and "Save to workspace" use.
import { html, useState, useEffect, useRef, store, useStore, cx, api, toast, navigate, basename, dirname, within, size, ago,
  readBase64, rawUrl, isImage } from './lib.js';
import { Icon } from './icons.js';
import { Dialog, Menu, MenuItem, MenuSep, confirm, useToggle } from './ui.js';
import { Markdown } from './messages.js';

const q = (path) => encodeURIComponent(path);
const isText = (e) => !/\.(png|jpe?g|gif|webp|avif|bmp|ico|pdf|zip|gz|tar|tgz|7z|rar|mp3|wav|ogg|mp4|mov|webm|woff2?|ttf|otf|exe|bin|so|dylib|class|jar|sqlite|db)$/i.test(e);
const ICONS = { md: 'file-text', txt: 'file-text', py: 'workspace', js: 'workspace', ts: 'workspace', tsx: 'workspace', jsx: 'workspace', json: 'workspace',
  css: 'workspace', html: 'workspace', sh: 'terminal', png: 'image', jpg: 'image', jpeg: 'image', gif: 'image', svg: 'image', webp: 'image' };
const iconFor = (entry) => (entry.dir ? 'folder' : ICONS[entry.name.split('.').pop().toLowerCase()] || 'file');

export function FilesScreen() {
  const route = useStore((s) => s.route);
  const config = useStore((s) => s.config);
  const roots = config?.roots || [];
  const [listing, setListing] = useState(null);
  const [error, setError] = useState('');
  const [file, setFile] = useState(null); // { path, text, saved, info }
  const [panel, setPanel] = useState(null); // search | null
  const [finder, setFinder] = useState(false);
  const upload = useRef(null);
  const folder = route.path || (route.file ? dirname(route.file) : '');

  const load = async (path = folder) => {
    if (!path) { setListing(null); return; }
    try { setListing(await api(`/api/fs/list?path=${q(path)}`)); setError(''); }
    catch (e) { setError(e.message); setListing(null); }
  };
  const open = async (path) => {
    if (file && file.text != null && file.text !== file.saved && !window.confirm('放弃未保存的更改？')) return;
    try { const info = await api(`/api/fs/read?path=${q(path)}`); setFile({ path, info, text: info.text, saved: info.text }); }
    catch (e) { toast(e.message); }
  };
  useEffect(() => { load(); }, [folder]);
  useEffect(() => { if (route.file) open(route.file); else setFile(null); }, [route.file]);
  useEffect(() => {
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'p' && folder) { e.preventDefault(); setFinder(true); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [folder]);

  const go = (path) => navigate(`#/files?path=${q(path)}`);
  const view = (path) => navigate(`#/files?path=${q(dirname(path))}&file=${q(path)}`);
  const refresh = () => { load(); };
  const save = async () => {
    if (!file || file.text == null) return;
    try { await api('/api/fs/write', { method: 'POST', body: { path: file.path, content: file.text } }); setFile({ ...file, saved: file.text }); toast('已保存。'); }
    catch (e) { toast(e.message); }
  };
  const create = async (dir) => {
    const name = window.prompt(dir ? '新文件夹名称' : '新文件名称');
    if (!name || !listing) return;
    const path = `${listing.path}/${name}`;
    try {
      if (dir) await api('/api/fs/mkdir', { method: 'POST', body: { path } });
      else { await api('/api/fs/write', { method: 'POST', body: { path, content: '', create: true } }); view(path); }
      refresh();
    } catch (e) { toast(e.message); }
  };
  const onUpload = async (files) => {
    for (const f of files) {
      try { await api('/api/fs/upload', { method: 'POST', body: { folder: listing.path, name: f.name, data: await readBase64(f) } }); }
      catch (e) { toast(`${f.name}: ${e.message}`); }
    }
    toast(files.length === 1 ? `已上传 ${files[0].name}。` : `已上传 ${files.length} 个文件。`);
    refresh();
  };
  if (!roots.length) return html`<${FilesFrame}><div class="state-center"><span class="ico" style="width: 44px; height: 44px; border-radius: 12px"><${Icon} name="folder" size=${20} /></span>
    <div class="big">没有共享文件夹</div><div class="sub">管理员还没有共享任何文件夹。</div></div><//>`;
  if (!folder) return html`<${FilesFrame}><${Roots} roots=${roots} onOpen=${go} /><//>`;

  const crumbs = [];
  const root = roots.filter((r) => within(folder, r.path)).sort((a, b) => b.path.length - a.path.length)[0];
  if (root) {
    crumbs.push([root.name, root.path]);
    let at = root.path.replace(/\/+$/, '');
    for (const part of folder.slice(root.path.length).split('/').filter(Boolean)) { at = `${at}/${part}`; crumbs.push([part, at]); }
  }
  const dirty = file && file.text != null && file.text !== file.saved;
  return html`<${FilesFrame}>
    <div class="fm-bar">
      <nav class="fm-crumbs" aria-label="文件夹">
        <a href="#/files" class="crumb-root" onClick=${(e) => { e.preventDefault(); navigate('#/files'); }}><${Icon} name="layers" size=${14} />文件夹</a>
        ${crumbs.map(([name, path], i) => html`<span class="crumb-sep">/</span><a key=${path} href=${`#/files?path=${q(path)}`} class=${cx('crumb-root', i === crumbs.length - 1 && 'here')}
          onClick=${(e) => { e.preventDefault(); go(path); }}>${name}</a>`)}
      </nav>
      <span style="flex: 1"></span>
      <button class="btn btn-g hide-sm" onClick=${() => setFinder(true)} title="转到文件  ⌘P"><${Icon} name="search" />转到文件</button>
      <${FolderMenu} onNewFile=${() => create(false)} onNewFolder=${() => create(true)} onUpload=${() => upload.current?.click()} onRefresh=${refresh} />
      <button class=${cx('ib', panel === 'search' && 'on')} aria-label="在文件中搜索" title="在文件中搜索" onClick=${() => setPanel(panel === 'search' ? null : 'search')}><${Icon} name="list" /></button>
      <input type="file" multiple hidden ref=${upload} onChange=${(e) => { onUpload([...e.target.files]); e.target.value = ''; }} />
    </div>
    <div class="fm-body">
      <div class=${cx('fm-list', file && 'has-file')}>
        ${error && html`<div class="nt err" style="margin: 12px"><${Icon} name="error" /><div><b>${error}</b></div></div>`}
        ${listing && listing.parent && html`<button class="fm-row" onClick=${() => go(listing.parent)}><${Icon} name="chevron-left" size=${15} /><span class="t">..</span></button>`}
        ${listing && listing.entries.length === 0 && html`<div class="side-empty"><${Icon} name="folder" size=${18} />这个文件夹是空的。</div>`}
        ${listing && listing.entries.map((entry) => html`<${EntryRow} key=${entry.path} entry=${entry} on=${file?.path === entry.path}
          onOpen=${() => (entry.dir ? go(entry.path) : view(entry.path))} onChange=${refresh} />`)}
      </div>
      ${file && html`<div class="fm-view">
        <div class="fm-view-head">
          <button class="ib phone-only" aria-label="返回文件夹" onClick=${() => go(folder)}><${Icon} name="chevron-left" /></button>
          <${Icon} name="file" style="color: var(--tx-3)" /><span class="mono g" title=${file.path}>${basename(file.path)}${dirty ? ' •' : ''}</span>
          <span style="flex: 1"></span>
          ${file.text != null && html`<button class="btn btn-sm" disabled=${!dirty} onClick=${save}><${Icon} name="save" size=${14} />保存</button>`}
          <a class="btn btn-g btn-sm" href=${rawUrl(file.path, true)} download=${basename(file.path)} aria-label="下载"><${Icon} name="download" size=${14} /></a>
          <button class="ib" aria-label="关闭文件" onClick=${() => (dirty && !window.confirm('放弃未保存的更改？') ? null : go(folder))}><${Icon} name="close" /></button>
        </div>
        <${FileView} file=${file} onEdit=${(text) => setFile({ ...file, text })} onSave=${save} />
      </div>`}
      ${panel === 'search' && html`<${SearchPanel} folder=${listing?.path || folder} onOpen=${view} onClose=${() => setPanel(null)} />`}
    </div>
    ${finder && html`<${GoToFile} folder=${listing?.path || folder} onOpen=${(p) => { setFinder(false); view(p); }} onClose=${() => setFinder(false)} />`}
  <//>`;
}

function FilesFrame({ children }) {
  return html`<div class="files">
    <header class="chat-header">
      <button class="ib phone-only" aria-label="打开菜单" onClick=${() => store.set({ drawer: true })}><${Icon} name="menu" /></button>
      <div class="crumbs"><span class="crumb-title" style="cursor: default"><${Icon} name="folder" size=${15} style="color: var(--tx-3)" /><span>文件</span></span></div>
      <div class="phone-title phone-only"><span class="pt">文件</span></div>
    </header>
    ${children}
  </div>`;
}

function Roots({ roots, onOpen }) {
  return html`<div class="settings-page" style="max-width: 760px">
    <div><h1>文件</h1><p class="lead">共享给你的文件夹。</p></div>
    <div class="card">${roots.map((r, i) => html`<div key=${r.path}>${i > 0 && html`<div class="hr"></div>`}
      <div class="prov-row">
        <span class="prov-logo" style="display: grid; place-items: center; background: var(--bg-active); color: var(--tx-2)"><${Icon} name="folder" /></span>
        <div style="flex: 1; min-width: 0"><div class="prov-name">${r.name}${!r.exists && html`<span class="pill warn">不可用</span>`}</div></div>
        <button class="btn" onClick=${() => onOpen(r.path)} disabled=${!r.exists}>打开</button>
      </div></div>`)}</div>
  </div>`;
}

function FolderMenu({ onNewFile, onNewFolder, onUpload, onRefresh }) {
  const menu = useToggle();
  return html`<button class="btn" ref=${menu.ref} aria-haspopup="menu" aria-expanded=${menu.open} onClick=${menu.toggle}><${Icon} name="plus" />新建</button>
    ${menu.open && html`<${Menu} anchor=${menu.ref} onClose=${menu.close} label="新建" width=${230} align="end">
      <${MenuItem} icon="file-plus" onClick=${onNewFile}>新建文件<//>
      <${MenuItem} icon="folder-plus" onClick=${onNewFolder}>新建文件夹<//>
      <${MenuItem} icon="upload" onClick=${onUpload}>上传文件<//>
      <${MenuSep} />
      <${MenuItem} icon="refresh" onClick=${onRefresh}>刷新<//>
    <//>`}`;
}

function EntryRow({ entry, on, onOpen, onChange }) {
  const menu = useToggle();
  const rename = async () => {
    const name = window.prompt('新名称', entry.name);
    if (!name || name === entry.name) return;
    try { await api('/api/fs/rename', { method: 'POST', body: { path: entry.path, to: `${dirname(entry.path)}/${name}` } }); onChange(); }
    catch (e) { toast(e.message); }
  };
  const remove = () => confirm({ title: `删除 ${entry.name}？`, danger: true, action: '删除',
    body: entry.dir ? '这个文件夹及其中的一切都会被永久删除。' : '这个文件会被永久删除。',
    onConfirm: async () => { try { await api('/api/fs/delete', { method: 'POST', body: { path: entry.path } }); onChange(); } catch (e) { toast(e.message); } } });
  return html`<div class=${cx('row-wrap', menu.open && 'menu-open')}>
    <button class=${cx('fm-row', on && 'on')} onClick=${onOpen} title=${entry.path}>
      <${Icon} name=${iconFor(entry)} size=${15} style=${entry.dir ? 'color: var(--ac-tx)' : 'color: var(--tx-3)'} />
      <span class="t">${entry.name}</span>
      <span class="meta hide-sm">${entry.dir ? '' : size(entry.size)}</span>
      <span class="meta hide-sm" style="width: 84px; text-align: right">${entry.mtime ? ago(entry.mtime) : ''}</span>
    </button>
    <button class="row-more" ref=${menu.ref} aria-label=${`${entry.name} 的操作`} aria-haspopup="menu" onClick=${menu.toggle}><${Icon} name="more" size=${14} /></button>
    ${menu.open && html`<${Menu} anchor=${menu.ref} onClose=${menu.close} label="文件操作" width=${220} align="end">
      ${entry.dir ? html`<${MenuItem} icon="folder-open" onClick=${onOpen}>打开<//>`
        : html`<a class="mi" role="menuitem" data-close="1" href=${rawUrl(entry.path, true)} download=${entry.name}><${Icon} name="download" />下载</a>`}
      <${MenuItem} icon="edit" onClick=${rename}>重命名…<//>
      <${MenuSep} />
      <${MenuItem} icon="delete" danger onClick=${remove}>删除…<//>
    <//>`}
  </div>`;
}

function FileView({ file, onEdit, onSave }) {
  const [mode, setMode] = useState('edit');
  const area = useRef(null);
  const { info } = file;
  if (isImage(info.mime)) return html`<div class="fm-scroll fm-center"><img src=${rawUrl(file.path)} alt=${basename(file.path)} style="max-width: 100%; max-height: 100%; border-radius: 8px" /></div>`;
  if (info.mime === 'application/pdf') return html`<iframe class="fm-pdf" src=${rawUrl(file.path)} title=${basename(file.path)}></iframe>`;
  if (file.text == null) {
    return html`<div class="fm-scroll fm-center"><div class="state-center" style="height: auto"><span class="ico"><${Icon} name="file" /></span>
      <div class="big">${info.reason === 'too_big' ? '文件太大，无法显示' : '不是文本文件'}</div><div class="sub">${size(info.size)} · ${info.mime}</div>
      <a class="btn" href=${rawUrl(file.path, true)} download=${basename(file.path)}><${Icon} name="download" />下载</a></div></div>`;
  }
  const markdown = /\.(md|markdown)$/i.test(file.path);
  const lines = file.text.split('\n').length;
  const onKey = (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') { e.preventDefault(); onSave(); }
    if (e.key === 'Tab' && !e.shiftKey) {
      e.preventDefault();
      const el = e.target, at = el.selectionStart;
      onEdit(`${file.text.slice(0, at)}  ${file.text.slice(el.selectionEnd)}`);
      requestAnimationFrame(() => { el.selectionStart = el.selectionEnd = at + 2; });
    }
  };
  return html`<div class="fm-edit">
    ${markdown && html`<div class="fm-tabs"><div class="seg" role="tablist">${[['edit', '编辑'], ['preview', '预览']].map(([id, label]) => html`<button key=${id} role="tab"
      aria-selected=${mode === id} class=${mode === id ? 'on' : ''} onClick=${() => setMode(id)}>${label}</button>`)}</div></div>`}
    ${markdown && mode === 'preview' ? html`<div class="fm-scroll" style="padding: 20px 24px"><${Markdown} text=${file.text} /></div>`
      : html`<div class="fm-code"><div class="fm-gutter" aria-hidden="true">${Array.from({ length: Math.min(lines, 20000) }, (_, i) => i + 1).join('\n')}</div>
        <label class="sr" for="fm-text">${basename(file.path)} 的内容</label>
        <textarea id="fm-text" ref=${area} class="bare mono" spellcheck="false" value=${file.text} onInput=${(e) => onEdit(e.target.value)} onKeyDown=${onKey}
          onScroll=${(e) => { const g = e.target.previousElementSibling?.previousElementSibling; if (g) g.scrollTop = e.target.scrollTop; }}></textarea></div>`}
    <div class="fm-status"><span>${lines} 行</span><span style="margin-left: auto">${file.text !== file.saved ? '未保存 · ⌘S 保存' : '已保存'}</span></div>
  </div>`;
}

function SearchPanel({ folder, onOpen, onClose }) {
  const [query, setQuery] = useState('');
  const [opts, setOpts] = useState({ regex: false, case: false, include: '' });
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const run = async () => {
    if (!query.trim()) return;
    setBusy(true);
    try { setResult(await api(`/api/fs/grep?path=${q(folder)}&q=${q(query)}${opts.regex ? '&regex=1' : ''}${opts.case ? '&case=1' : ''}${opts.include ? `&include=${q(opts.include)}` : ''}`)); }
    catch (e) { toast(e.message); }
    finally { setBusy(false); }
  };
  return html`<aside class="inspector fm-panel" aria-label="在文件中搜索">
    <div class="insp-head"><span class="h2">搜索</span><span style="flex: 1"></span><button class="ib" aria-label="关闭" onClick=${onClose}><${Icon} name="close" /></button></div>
    <div class="insp-body" style="gap: 10px">
      <div class="fm-search"><label class="sr" for="grep-q">在文件中搜索</label>
        <input id="grep-q" class="bare" value=${query} onInput=${(e) => setQuery(e.target.value)} onKeyDown=${(e) => e.key === 'Enter' && run()} placeholder="在文件中搜索" data-autofocus />
        <button class=${cx('btn btn-sm', opts.case && 'on')} aria-pressed=${opts.case} title="区分大小写" onClick=${() => setOpts({ ...opts, case: !opts.case })}>Aa</button>
        <button class=${cx('btn btn-sm', opts.regex && 'on')} aria-pressed=${opts.regex} title="正则表达式" onClick=${() => setOpts({ ...opts, regex: !opts.regex })}>.*</button></div>
      <label class="sr" for="grep-inc">包含的文件</label>
      <input id="grep-inc" class="inp mono" style="height: 30px; font-size: 12.5px" value=${opts.include} placeholder="包含的文件，如 src/**" onInput=${(e) => setOpts({ ...opts, include: e.target.value })} />
      ${busy && html`<div class="spinner"></div>`}
      ${result && html`<div class="meta">${result.files.length} 个文件中共 ${result.total} 处匹配${result.truncated ? '（仅显示前面的）' : ''}</div>`}
      ${result && result.files.map((f) => html`<div key=${f.path}>
        <button class="fm-row" onClick=${() => onOpen(f.path)}><${Icon} name="file" size=${14} /><span class="t">${basename(f.path)}</span><span class="meta">${dirname(f.rel) === '/' ? '' : dirname(f.rel)}</span><span class="pill">${f.hits.length}</span></button>
        ${f.hits.slice(0, 20).map((h) => html`<button key=${h.line} class="fm-hit" onClick=${() => onOpen(f.path)}><span class="n">${h.line}</span><span>${h.text.trim()}</span></button>`)}
      </div>`)}
    </div>
  </aside>`;
}

function GoToFile({ folder, onOpen, onClose }) {
  const [query, setQuery] = useState('');
  const [found, setFound] = useState([]);
  const [hot, setHot] = useState(0);
  useEffect(() => {
    const t = setTimeout(() => api(`/api/fs/find?path=${q(folder)}&q=${q(query)}`).then((r) => { setFound(r); setHot(0); }).catch(() => setFound([])), 120);
    return () => clearTimeout(t);
  }, [query]);
  const onKey = (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setHot(Math.min(hot + 1, found.length - 1)); }
    if (e.key === 'ArrowUp') { e.preventDefault(); setHot(Math.max(hot - 1, 0)); }
    if (e.key === 'Enter' && found[hot]) { e.preventDefault(); onOpen(found[hot].path); }
  };
  return html`<${Dialog} onClose=${onClose} label="转到文件" width=${560} top=${96}>
    <div onKeyDown=${onKey}>
      <div class="pal-search"><${Icon} name="file-text" size=${18} style="color: var(--tx-3)" /><label for="gf" class="sr">文件名</label>
        <input id="gf" class="bare" value=${query} onInput=${(e) => setQuery(e.target.value)} placeholder="文件名" autocomplete="off" data-autofocus /><span class="kbd">Esc</span></div>
      <div class="pal-list">${found.map((f, i) => html`<button key=${f.path} class="row pal-row" style=${i === hot ? 'background: var(--bg-active)' : ''} onMouseEnter=${() => setHot(i)} onClick=${() => onOpen(f.path)}>
        <${Icon} name=${iconFor({ name: f.name })} size=${15} style="color: var(--tx-3)" /><span class="pal-label">${f.name}</span><span class="mono meta">${dirname(f.rel) === '/' ? '' : dirname(f.rel)}</span></button>`)}
        ${found.length === 0 && html`<div class="pal-empty">${query ? '没有匹配的文件。' : '输入文件名的一部分。'}</div>`}</div>
    </div>
  <//>`;
}

// The file and folder picker. mode: 'files' (pick several to attach), 'folder' (pick a folder),
// 'save' (a name in a folder for "Save to workspace").
export function FilePicker({ mode = 'files', start, title, onPick, onClose, name: initialName = '', content }) {
  const config = useStore((s) => s.config);
  const roots = config?.roots || [];
  const startAt = start && roots.some((r) => within(start, r.path)) ? start : '';
  const [at, setAt] = useState(startAt);
  const [listing, setListing] = useState(null);
  const [picked, setPicked] = useState([]);
  const [name, setName] = useState(initialName);
  const [typed, setTyped] = useState('');
  useEffect(() => {
    if (!at) { setListing(null); return; }
    api(`/api/fs/list?path=${q(at)}`).then(setListing).catch((e) => { toast(e.message); setAt(''); });
  }, [at]);
  const toggle = (entry) => setPicked((p) => (p.some((x) => x.path === entry.path) ? p.filter((x) => x.path !== entry.path) : [...p, entry]));
  // Close first: a caller may open another layer from onPick (the project form comes back with the folder).
  const done = async () => {
    if (mode === 'files') { onClose(); onPick(picked); return; }
    if (mode === 'folder') { onClose(); onPick(typed.trim() || at); return; }
    if (!name.trim() || !at) return;
    const path = `${at}/${name.trim()}`;
    try {
      const exists = listing?.entries.some((e) => e.name === name.trim());
      if (exists && !window.confirm(`${name.trim()} 已存在，替换它？`)) return;
      await api('/api/fs/write', { method: 'POST', body: { path, content } });
      toast(`已保存 ${name.trim()}。`, { action: '打开', onAction: () => navigate(`#/files?path=${q(at)}&file=${q(path)}`) });
      onClose();
      onPick?.(path);
    } catch (e) { toast(e.message); }
  };
  const makeFolder = async () => {
    const folderName = window.prompt('新文件夹名称');
    if (!folderName?.trim() || !at) return;
    try {
      const made = await api('/api/fs/mkdir', { method: 'POST', body: { path: `${at}/${folderName.trim()}` } });
      setAt(made.path);
    } catch (e) { toast(e.message); }
  };
  const label = title || (mode === 'folder' ? '选择文件夹' : mode === 'save' ? '保存到工作区' : '从文件添加附件');
  return html`<${Dialog} onClose=${onClose} label=${label} width=${560}>
    <div class="dh"><span class="ico"><${Icon} name=${mode === 'save' ? 'save' : 'folder'} /></span><div style="flex: 1; min-width: 0"><h3>${label}</h3>
      <p>${at ? basename(at) : '共享文件夹'}</p></div></div>
    <div class="db" style="padding-top: 12px">
      <div class="picker-files">
        ${!at && roots.map((r) => html`<button key=${r.path} class="fm-row" onClick=${() => setAt(r.path)} disabled=${!r.exists}><${Icon} name="folder" size=${15} style="color: var(--ac-tx)" /><span class="t">${r.name}</span></button>`)}
        ${at && html`<button class="fm-row" onClick=${() => setAt(listing?.parent || '')}><${Icon} name="chevron-left" size=${15} /><span class="t">${listing?.parent ? '..' : '共享文件夹'}</span></button>`}
        ${listing && listing.entries.filter((e) => e.dir || mode !== 'folder').map((entry) => {
          const on = picked.some((p) => p.path === entry.path);
          return html`<button key=${entry.path} class=${cx('fm-row', on && 'on')} role=${!entry.dir && mode === 'files' ? 'checkbox' : undefined} aria-checked=${!entry.dir && mode === 'files' ? on : undefined}
            onClick=${() => (entry.dir ? setAt(entry.path) : mode === 'files' ? toggle(entry) : mode === 'save' ? setName(entry.name) : null)}>
            ${!entry.dir && mode === 'files' ? html`<span class=${cx('cb', on && 'on')}>${on && html`<${Icon} name="check" />`}</span>` : html`<${Icon} name=${iconFor(entry)} size=${15} style=${entry.dir ? 'color: var(--ac-tx)' : 'color: var(--tx-3)'} />`}
            <span class="t">${entry.name}</span><span class="meta">${entry.dir ? '' : size(entry.size)}</span>
            ${entry.dir && html`<${Icon} name="chevron-right" size=${14} style="color: var(--tx-3)" />`}</button>`;
        })}
        ${listing && !listing.entries.length && html`<div class="side-empty" style="padding: 24px">空文件夹。</div>`}
      </div>
      ${mode === 'save' && html`<div class="f"><label for="save-name">文件名</label><input id="save-name" class="inp mono" value=${name} onInput=${(e) => setName(e.target.value)} onKeyDown=${(e) => e.key === 'Enter' && done()} /></div>`}
      ${mode === 'folder' && !roots.length && html`<div class="f"><label for="typed-folder">文件夹路径</label>
        <input id="typed-folder" class="inp mono" value=${typed} onInput=${(e) => setTyped(e.target.value)} data-autofocus />
        <small>填写一个已经存在的文件夹路径。</small></div>`}
    </div>
    <div class="df">
      ${mode === 'files' && html`<span class="meta" style="margin-right: auto">${picked.length ? `已选 ${picked.length} 个` : '选择一个或多个文件'}</span>`}
      ${mode !== 'files' && at && html`<button class="btn btn-g" style="margin-right: auto" onClick=${makeFolder}><${Icon} name="folder-plus" />新建文件夹</button>`}
      <button class="btn btn-g" onClick=${onClose}>取消</button>
      <button class="btn btn-p" onClick=${done} disabled=${mode === 'files' ? !picked.length : mode === 'folder' ? !(at || typed.trim()) : !(at && name.trim())}>
        ${mode === 'files' ? '添加附件' : mode === 'folder' ? (at ? `使用 ${basename(at)}` : typed.trim() ? '使用这个文件夹' : '先打开一个文件夹') : '保存'}</button>
    </div>
  <//>`;
}
