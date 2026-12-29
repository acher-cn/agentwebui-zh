// The composer: Send turns into Stop while a reply runs.
import { html, useState, useRef, useEffect, useLayoutEffect, store, useStore, cx, basename, modelGradient, drafts, toast, api } from './lib.js';
import { Icon } from './icons.js';
import { Logo, targetLogo } from './logos.js';
import { Menu, MenuItem, MenuHead, MenuSep, useToggle } from './ui.js';
import { send, stop, describeTarget, openPicker, upload } from './actions.js';
import { Attachments } from './messages.js';
import { useDictation, canDictate } from './voice.js';

export function TargetButton({ value, onClick, big }) {
  const info = describeTarget(value);
  const mark = targetLogo(value, store.get().config);
  const gradient = !info ? 'var(--bg-active)' : modelGradient(info.name, info.model?.local);
  return html`<button class="target-btn" style=${big ? 'height: 32px' : ''} onClick=${onClick} aria-haspopup="dialog" title="切换模型">
    ${mark ? html`<${Logo} name=${mark} size=${16} />` : html`<span class="tdot" style=${`background: ${gradient}`}></span>`}
    <span class="tname">${info ? info.name : '选择模型'}</span>
    <${Icon} name="chevron-down" size=${14} style="color: var(--tx-3)" />
  </button>`;
}

export const EFFORTS = [['', '自动', '由模型决定'], ['low', '低', '回答更快'], ['medium', '中', '均衡'], ['high', '高', '想得更久']];
export const effortLabel = (v) => (EFFORTS.find(([id]) => id === (v || '')) || EFFORTS[0])[1];

// Phone width, after ChatGPT: the bar keeps only +, the model, the mic and
// send/voice; search, thinking effort and project move into the + menu so
// the model name never truncates.
const narrowQuery = matchMedia('(max-width: 640px)');
function useNarrow() {
  const [narrow, setNarrow] = useState(narrowQuery.matches);
  useEffect(() => {
    const on = (e) => setNarrow(e.matches);
    narrowQuery.addEventListener('change', on);
    return () => narrowQuery.removeEventListener('change', on);
  }, []);
  return narrow;
}

export function Composer({ chat, target, onTarget, project, onProject, temporary, big = false, live, effort, onEffort, webSearch, onWebSearch }) {
  const { config, prefs, projects } = useStore((s) => ({ config: s.config, prefs: s.chatPrefs, projects: s.projects }));
  const [text, setText] = useState(() => (chat ? drafts.get(chat.id).text : store.get().draftText || ''));
  const [files, setFiles] = useState(() => (chat ? drafts.get(chat.id).files : []));
  const [busy, setBusy] = useState([]);
  const [dragging, setDragging] = useState(false);
  const area = useRef(null);
  const picker = useRef(null);
  const photos = useRef(null);
  const plus = useToggle();
  const projectMenu = useToggle();
  const effortMenu = useToggle();
  const running = !!live?.running;
  const narrow = useNarrow();
  const info = describeTarget(target);
  const dictation = useDictation((words) => setText((t) => `${t}${t && !/\s$/.test(t) ? ' ' : ''}${words}`));

  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, big ? 280 : 220)}px`;
  }, [text]);
  useEffect(() => {
    const fill = (e) => { setText(e.detail); area.current?.focus(); };
    const browse = () => picker.current?.click();
    window.addEventListener('awl:prefill', fill);
    window.addEventListener('awl:upload', browse);
    return () => {
      window.removeEventListener('awl:prefill', fill);
      window.removeEventListener('awl:upload', browse);
    };
  }, []);
  useEffect(() => { if (!chat) store.set({ draftText: text }); }, [text]);
  // A layout effect, so the last change is kept even when the chat is left right after it.
  useLayoutEffect(() => { if (chat && !chat.temporary) drafts.set(chat.id, text, files); }, [text, files]);

  async function attachFiles(list) {
    for (const file of list) {
      setBusy((b) => [...b, file.name]);
      try { const saved = await upload(file); setFiles((f) => [...f, saved]); }
      catch (e) { toast(e.message); }
      finally { setBusy((b) => b.filter((n) => n !== file.name)); }
    }
  }
  const attachPaths = async (entries) => {
    for (const entry of entries) {
      setBusy((b) => [...b, entry.name]);
      try { const saved = await api('/api/files', { method: 'POST', body: { path: entry.path } }); setFiles((f) => [...f, saved]); }
      catch (e) { toast(e.message); }
      finally { setBusy((b) => b.filter((n) => n !== entry.name)); }
    }
  };

  const submit = async () => {
    const message = text.trim();
    if ((!message && !files.length) || running || !target || busy.length) return;
    dictation.stop();
    const sent = files;
    setText('');
    setFiles([]);
    if (!chat) store.set({ draftText: '' });
    const ok = await send(message, { target, files: sent, project, temporary, effort, webSearch });
    if (!ok) {
      // You may be in another chat by now, where this composer can't show the message again.
      if (chat && !chat.temporary && !area.current) drafts.set(chat.id, message, sent);
      setText(message);
      setFiles(sent);
    }
  };
  const onKey = (e) => {
    const enterSends = prefs?.enterToSend !== false;
    if (e.key === 'Enter' && !e.isComposing && (enterSends ? !e.shiftKey : (e.metaKey || e.ctrlKey))) { e.preventDefault(); submit(); }
    if (e.key === 'Escape' && running && chat) { e.preventDefault(); stop(chat.id); }
  };
  const onPaste = (e) => {
    const pasted = [...(e.clipboardData?.files || [])];
    if (pasted.length) { e.preventDefault(); attachFiles(pasted); }
  };
  const onDrop = (e) => {
    e.preventDefault();
    setDragging(false);
    if (e.dataTransfer?.files?.length) attachFiles([...e.dataTransfer.files]);
  };
  const name = info?.name || '模型';
  const placeholder = dictation.listening ? '正在聆听…'
    : big ? (temporary ? '随便问，这个对话不会保存。' : '有什么可以帮你？')
    : `回复 ${name}…`;
  const pickTarget = () => openPicker({ value: target, onPick: onTarget });
  const roots = config?.roots || [];
  const currentProject = projects.find((p) => p.id === (chat ? chat.project_id : project));
  const startVoice = () => store.set({ voice: { active: true, target: info?.name, send: (words) => send(words, { target, project, temporary, effort, webSearch }) } });

  return html`<div class=${cx('composer', big && 'big', dragging && 'dragging')}
    onDragOver=${(e) => { if ([...(e.dataTransfer?.types || [])].includes('Files')) { e.preventDefault(); setDragging(true); } }}
    onDragLeave=${(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setDragging(false); }} onDrop=${onDrop}>
    ${dragging && html`<div class="drop-hint"><${Icon} name="upload" size=${20} /><b>松开即可添加文件</b><span>每个最大 ${config?.upload_mb || 25} MB · 图片、PDF、文本和代码</span></div>`}
    ${(files.length > 0 || busy.length > 0) && html`<div style="padding: 10px 12px 0"><${Attachments} files=${files} busy=${busy} onRemove=${(id) => setFiles(files.filter((f) => f.id !== id))} /></div>`}
    <label for="composer" class="sr">消息</label>
    <textarea id="composer" ref=${area} rows=${big ? 3 : 2} class="bare" placeholder=${placeholder} value=${text}
      onInput=${(e) => setText(e.target.value)} onKeyDown=${onKey} onPaste=${onPaste}></textarea>
    ${dictation.interim && html`<div class="interim">${dictation.interim}</div>`}
    <div class="composer-bar">
      <button class=${cx('ib attach', plus.open && 'on', narrow && (webSearch || effort) && 'has-tool')} ref=${plus.ref} aria-label="添加文件等" title="添加文件等" aria-haspopup="menu" aria-expanded=${plus.open} onClick=${plus.toggle}><${Icon} name="plus" /></button>
      <input type="file" multiple hidden ref=${picker} onChange=${(e) => { attachFiles([...e.target.files]); e.target.value = ''; }} />
      <input type="file" accept="image/*" capture="environment" multiple hidden ref=${photos} onChange=${(e) => { attachFiles([...e.target.files]); e.target.value = ''; }} />
      ${big && !temporary && !narrow && html`<button class=${cx('chip', currentProject && 'on')} ref=${projectMenu.ref} aria-haspopup="menu" onClick=${projectMenu.toggle}>
        <${Icon} name="layers" size=${14} /><span class="proj-name">${currentProject ? currentProject.name : '无项目'}</span></button>`}
      ${temporary && html`<span class="chip on" title="不会保存，离开后消失"><${Icon} name="temporary" size=${14} />临时</span>`}
      <span style="flex: 1"></span>
      <${TargetButton} value=${target} big=${big} onClick=${pickTarget} />
      ${!narrow && config?.web_search && html`<button class=${cx('target-btn search-btn', webSearch && 'on')} aria-pressed=${!!webSearch}
        title=${webSearch ? '联网搜索已开启' : '开启联网搜索'} aria-label="联网搜索" onClick=${() => onWebSearch?.(!webSearch)}>
        <${Icon} name="globe" size=${15} /><span class="tname">联网搜索</span></button>`}
      ${!narrow && html`<button class=${cx('target-btn effort-btn', effort && 'on')} ref=${effortMenu.ref} aria-haspopup="menu" aria-expanded=${effortMenu.open}
        title="思考强度" aria-label=${`思考强度：${effortLabel(effort)}`} onClick=${effortMenu.toggle}>
        <${Icon} name="gauge" size=${15} /><span class="tname">${effortLabel(effort)}</span>
        <${Icon} name="chevron-down" size=${14} style="color: var(--tx-3)" /></button>`}
      ${canDictate && html`<button class=${cx('ib', dictation.listening && 'rec')} aria-label=${dictation.listening ? '停止语音输入' : '语音输入'} aria-pressed=${dictation.listening}
        title=${dictation.listening ? '停止语音输入' : '语音输入'} style="width: 30px; height: 30px" onClick=${dictation.toggle}><${Icon} name="mic" /></button>`}
      ${canDictate && !text.trim() && !files.length && !running && target && html`<button class="round-send voice-btn" aria-label="语音模式" title="语音模式" onClick=${startVoice}
        style=${big ? 'width: 34px; height: 34px' : ''}><${Icon} name="waveform" /></button>`}
      ${running
        ? html`<button class="round-send" aria-label="停止回复" title="停止  Esc" onClick=${() => stop(chat.id)}><span class="stop"></span></button>`
        : (text.trim() || files.length || !canDictate || !target) && html`<button class="round-send" aria-label="发送" title="发送  ↵" disabled=${(!text.trim() && !files.length) || !target || busy.length > 0} onClick=${submit}
            style=${big ? 'width: 34px; height: 34px' : ''}><${Icon} name="send" /></button>`}
    </div>
    ${plus.open && html`<${Menu} anchor=${plus.ref} onClose=${plus.close} label="添加" width=${narrow ? 260 : 230}>
      <${MenuItem} icon="upload" onClick=${() => picker.current?.click()}>上传文件<//>
      <${MenuItem} icon="camera" onClick=${() => photos.current?.click()}>添加照片<//>
      ${roots.length > 0 && html`<${MenuItem} icon="folder-open" onClick=${() => store.set({ overlay: { type: 'files', mode: 'files', start: '', onPick: attachPaths } })}>从文件中选择<//>`}
      ${narrow && config?.web_search && html`<${MenuSep} />
        <${MenuItem} icon="globe" toggle keepOpen checked=${!!webSearch} onClick=${() => onWebSearch?.(!webSearch)}>联网搜索<//>`}
      ${narrow && html`<${MenuSep} /><${MenuHead}>思考强度<//>
        ${EFFORTS.map(([id, label, desc]) => html`<${MenuItem} key=${id || 'auto'} radio keepOpen checked=${(effort || '') === id} desc=${desc}
          onClick=${() => onEffort?.(id)}>${label}<//>`)}`}
      ${narrow && big && !temporary && html`<${MenuSep} /><${MenuHead}>项目<//>
        <${MenuItem} radio keepOpen checked=${!currentProject} onClick=${() => onProject?.(null)}>无项目<//>
        ${projects.map((p) => html`<${MenuItem} key=${p.id} radio keepOpen checked=${currentProject?.id === p.id}
          desc=${p.folder ? basename(p.folder) : undefined} onClick=${() => onProject?.(p.id)}>${p.name}<//>`)}
        <${MenuItem} icon="plus" onClick=${() => store.set({ overlay: { type: 'project' } })}>新建项目…<//>`}
      ${canDictate && html`<${MenuSep} /><${MenuItem} icon="waveform" onClick=${startVoice}>语音模式<//>`}
    <//>`}
    ${effortMenu.open && html`<${Menu} anchor=${effortMenu.ref} onClose=${effortMenu.close} label="思考强度" width=${220} align="end">
      <${MenuHead}>思考强度<//>
      ${EFFORTS.map(([id, label, desc]) => html`<${MenuItem} key=${id || 'auto'} radio checked=${(effort || '') === id} desc=${desc}
        onClick=${() => onEffort?.(id)}>${label}<//>`)}
    <//>`}
    ${projectMenu.open && html`<${Menu} anchor=${projectMenu.ref} onClose=${projectMenu.close} label="项目" width=${260}>
      <${MenuHead}>项目<//>
      <${MenuItem} radio checked=${!currentProject} onClick=${() => onProject?.(null)}>无项目<//>
      ${projects.map((p) => html`<${MenuItem} key=${p.id} radio checked=${currentProject?.id === p.id} desc=${p.folder ? basename(p.folder) : undefined} onClick=${() => onProject?.(p.id)}>${p.name}<//>`)}
      <${MenuSep} />
      <${MenuItem} icon="plus" onClick=${() => store.set({ overlay: { type: 'project' } })}>新建项目…<//>
    <//>`}
  </div>`;
}

