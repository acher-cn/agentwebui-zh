// Projects (Project board): a folder on the server, a default agent or model, and standing
// instructions. Chats are grouped under their project in the sidebar.
import { html, useState, store, useStore, cx, basename } from './lib.js';
import { Icon } from './icons.js';
import { Dialog, confirm } from './ui.js';
import { saveProject, deleteProject, moveToProject, targets, newChat } from './actions.js';

export function ProjectDialog({ project, moveChat, onClose }) {
  const config = useStore((s) => s.config);
  const [name, setName] = useState(project?.name || '');
  const [folder, setFolder] = useState(project?.folder || '');
  const [target, setTarget] = useState(project?.target || '');
  const [instructions, setInstructions] = useState(project?.instructions || '');
  const [busy, setBusy] = useState(false);
  const all = targets(config);
  const save = async () => {
    if (!name.trim()) return;
    setBusy(true);
    const saved = await saveProject(project?.id, { name: name.trim(), folder: folder.trim(), target, instructions });
    setBusy(false);
    if (!saved) return;
    onClose();
    if (moveChat) moveToProject(moveChat, saved.id);
    else if (!project) store.set({ draftProject: saved.id });
  };
  // The picker replaces this dialog; it comes back with what was typed, and the chosen folder when there is one.
  const draft = () => ({ type: 'project', project: { ...(project || {}), name, folder, target, instructions }, moveChat });
  const browse = () => store.set({ overlay: { type: 'files', mode: 'folder', start: folder, title: '项目文件夹', back: draft(),
    onPick: (path) => store.set({ overlay: { ...draft(), project: { ...draft().project, folder: path } } }) } });
  return html`<${Dialog} onClose=${onClose} label=${project?.id ? '编辑项目' : '新建项目'} width=${520}>
    <div class="dh"><span class="ico"><${Icon} name="layers" /></span><div><h3>${project?.id ? '编辑项目' : '新建项目'}</h3>
      <p>项目里的对话会在项目文件夹中开始，使用项目设定的智能体或模型和指令。</p></div></div>
    <div class="db">
      <div class="f"><label for="pj-name">名称</label><input id="pj-name" class="inp" value=${name} onInput=${(e) => setName(e.target.value)} data-autofocus placeholder="网站改版" /></div>
      ${!config?.lock_folder && html`<div class="f"><label for="pj-folder">服务器上的文件夹</label>
        <div style="display: flex; gap: 8px"><input id="pj-folder" class="inp mono" value=${folder} onInput=${(e) => setFolder(e.target.value)} placeholder="~/code/site" />
          ${config?.roots?.length > 0 && html`<button class="btn" onClick=${browse}>浏览…</button>`}</div>
        <small>智能体的工作目录。模型对话可不填。</small></div>`}
      <div class="f"><label for="pj-target">默认使用</label>
        <select id="pj-target" class="sel" value=${target} onChange=${(e) => setTarget(e.target.value)}>
          <option value="">跟随首页的选择</option>
          ${all.map((t) => html`<option value=${t.value}>${t.kind === 'agent' ? `智能体 · ${t.name}` : `${t.model.provider_name} · ${t.name}`}</option>`)}
        </select></div>
      <div class="f"><label for="pj-ins">指令</label>
        <textarea id="pj-ins" class="inp" rows="4" style="height: auto; padding: 8px 12px; resize: vertical" value=${instructions} onInput=${(e) => setInstructions(e.target.value)}
          placeholder="这个项目里的每个对话都应该知道什么。"></textarea><small>随每次模型回复发送；对智能体则在会话开始时发送。</small></div>
    </div>
    <div class="df">
      ${project?.id && html`<button class="btn btn-g" style="margin-right: auto; color: var(--bad)" onClick=${() => confirm({ title: `删除 ${project.name}？`, danger: true, action: '删除项目',
        body: '项目会被删除，其中的对话保留，不再属于任何项目。', onConfirm: () => { onClose(); deleteProject(project.id); } })}>删除</button>`}
      <button class="btn btn-g" onClick=${onClose}>取消</button>
      <button class="btn btn-p" disabled=${busy || !name.trim()} onClick=${save}>${project?.id ? '保存' : '创建项目'}</button>
    </div>
  <//>`;
}

export function MoveDialog({ chat, onClose }) {
  const projects = useStore((s) => s.projects);
  const pick = (id) => { onClose(); moveToProject(chat.id, id); };
  return html`<${Dialog} onClose=${onClose} label="移动到项目" width=${400}>
    <div class="dh"><span class="ico"><${Icon} name="layers" /></span><div style="min-width: 0"><h3>移动到项目</h3><p>${chat.title || '新对话'}</p></div></div>
    <div class="db" style="gap: 2px">
      <button class=${cx('fm-row', !chat.project_id && 'on')} onClick=${() => pick('')}><${Icon} name="close" size=${15} /><span class="t">不属于项目</span></button>
      ${projects.map((p) => html`<button key=${p.id} class=${cx('fm-row', chat.project_id === p.id && 'on')} onClick=${() => pick(p.id)}>
        <${Icon} name="layers" size=${15} /><span class="t">${p.name}</span><span class="meta">${p.folder ? basename(p.folder) : ''}</span></button>`)}
      ${!projects.length && html`<div class="side-empty" style="padding: 20px">还没有项目。</div>`}
    </div>
    <div class="df"><button class="btn btn-g" style="margin-right: auto" onClick=${() => store.set({ overlay: { type: 'project', moveChat: chat.id } })}><${Icon} name="plus" />新建项目</button>
      <button class="btn" onClick=${onClose}>取消</button></div>
  <//>`;
}

export function startInProject(project) {
  newChat(project.target || undefined, { project: project.id });
}
