// Messages: user bubbles and model replies with their blocks.
import { html, useState, useMemo, useEffect, useRef, store, useStore, cx, copyText, secs, modelGradient,
  size, isImage, fileUrl, saveFile, navigate, api, toast } from './lib.js';
import { Icon } from './icons.js';
import { Logo, targetLogo } from './logos.js';
import { Menu, MenuItem, MenuSep, useToggle } from './ui.js';
import { parse, highlight } from './markdown.js';
import { Choices } from './choices.js';
import { ReadAloud, canSpeak } from './voice.js';
import { retry, describeTarget, openPicker, switchModel, send, showVersion } from './actions.js';

function Versions({ chat, message, disabled }) {
  const siblings = message.siblings || [];
  if (siblings.length < 2) return null;
  const at = siblings.indexOf(message.id);
  const go = (i) => showVersion(chat.id, siblings[i]);
  return html`<span class="versions" aria-label=${`第 ${at + 1} 个版本，共 ${siblings.length} 个`}>
    <button class="ib" aria-label="上一个版本" disabled=${disabled || at <= 0} onClick=${() => go(at - 1)}><${Icon} name="chevron-left" size=${14} /></button>
    <span class="meta">${at + 1} / ${siblings.length}</span>
    <button class="ib" aria-label="下一个版本" disabled=${disabled || at >= siblings.length - 1} onClick=${() => go(at + 1)}><${Icon} name="chevron-right" size=${14} /></button>
  </span>`;
}

export function Attachments({ files, onRemove, busy = [] }) {
  if (!files?.length && !busy.length) return null;
  return html`<div class="atts">
    ${files.map((f) => html`<span class="att" key=${f.id} title=${`${f.name} · ${size(f.size)}`}>
      ${isImage(f.mime) ? html`<img src=${fileUrl(f.id)} alt="" />` : html`<span class="att-ico"><${Icon} name="file-text" size=${15} /></span>`}
      <span class="att-t"><span>${f.name}</span><span class="meta">${size(f.size)}</span></span>
      ${onRemove ? html`<button class="ib" aria-label=${`移除 ${f.name}`} onClick=${() => onRemove(f.id)}><${Icon} name="close" size=${13} /></button>`
        : html`<a class="ib" href=${fileUrl(f.id, true)} aria-label=${`下载 ${f.name}`} download=${f.name}><${Icon} name="download" size=${14} /></a>`}
    </span>`)}
    ${busy.map((name) => html`<span class="att" key=${`busy-${name}`}><span class="att-ico"><span class="spinner"></span></span><span class="att-t"><span>${name}</span><span class="meta">上传中…</span></span></span>`)}
  </div>`;
}

export function UserMessage({ chat, message, running }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(message.content);
  const box = useRef(null);
  useEffect(() => {
    if (!editing || !box.current) return;
    box.current.focus();
    box.current.setSelectionRange(box.current.value.length, box.current.value.length);
  }, [editing]);
  const files = message.meta?.files || [];
  const canEdit = !running;
  if (editing) {
    const save = async () => {
      if (!text.trim()) return;
      setEditing(false);
      await send(text.trim(), { files, edit: message.id });
    };
    return html`<div class="msg-user"><div class="edit-box">
      <label class="sr" for=${`edit-${message.id}`}>编辑你的消息</label>
      <textarea id=${`edit-${message.id}`} class="bare" rows="3" value=${text} onInput=${(e) => setText(e.target.value)} ref=${box}
        onKeyDown=${(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); save(); } if (e.key === 'Escape') { e.stopPropagation(); setEditing(false); } }}></textarea>
      <div class="edit-foot"><span class="meta">下面的回复会保留为旧版本。</span><span style="flex: 1"></span>
        <button class="btn btn-g btn-sm" onClick=${() => setEditing(false)}>取消</button><button class="btn btn-p btn-sm" onClick=${save} disabled=${!text.trim()}>发送</button></div>
    </div></div>`;
  }
  return html`<div class="msg-user">
    ${files.length > 0 && html`<${Attachments} files=${files} />`}
    ${message.content && html`<div class="bubble">${message.content}</div>`}
    <div class="msg-user-actions">
      <${Versions} chat=${chat} message=${message} disabled=${running} />
      <button class="ib" aria-label="复制消息" title="复制" style="width: 28px; height: 28px" onClick=${() => copyText(message.content)}><${Icon} name="copy" size=${14} /></button>
      ${canEdit && html`<button class="ib" aria-label="编辑消息" title="编辑" style="width: 28px; height: 28px" onClick=${() => { setText(message.content); setEditing(true); }}><${Icon} name="edit" size=${14} /></button>`}
    </div>
  </div>`;
}

export function NoteLine({ text }) {
  return html`<div class="note-line" role="status"><span></span>${text}<span></span></div>`;
}

export function Avatar({ chat }) {
  const info = describeTarget(`model:${chat.target}`);
  const mark = targetLogo(`model:${chat.target}`, store.get().config);
  if (mark) return html`<span class="avatar-ai" style="background: none"><${Logo} name=${mark} tile size=${28} radius=${8} /></span>`;
  return html`<span class="avatar-ai" style=${`background: ${modelGradient(info?.name || chat.target, info?.model?.local)}`}>
    <${Icon} name="sparkle" size=${15} style="stroke-width: 2" /></span>`;
}

// One assistant reply: saved (message) or streaming (live).
export function Reply({ chat, message, live, last }) {
  const parts = live ? live.parts : (message.parts.length ? message.parts : [{ type: 'text', text: message.content }]);
  const meta = message?.meta || {};
  const running = !!live?.running;
  const citations = useMemo(() => parts.flatMap((part) => part.type === 'search' && part.sources ? part.sources : []), [parts]);
  const error = live ? live.error : meta.error;
  const stopped = !live && meta.stop_reason === 'cancelled';
  const cutOff = !live && meta.finish === 'length';
  return html`<div class="msg-ai">
    <${Avatar} chat=${chat} />
    <div class="msg-body">
      ${groupSteps(parts).map((item) => {
        const render = ({ part, i }) => html`<${Part} key=${`${part.type}-${part.id || i}`} part=${part} chat=${chat} live=${running} last=${last && !live}
          lastPart=${i === parts.length - 1} citations=${citations} />`;
        return item.steps ? html`<${Steps} key=${`steps-${item.steps[0].i}`} steps=${item.steps} render=${render} />` : render(item);
      })}
      ${running && html`<${Working} parts=${parts} chat=${chat} live=${live} />`}
      ${error && html`<${Failure} chat=${chat} error=${error} last=${last} />`}
      ${stopped && html`<div class="stopped"><span class="stopped-pill"><span></span>已停止</span>
        ${last && html`<button class="btn" onClick=${() => send('继续。')}>继续</button>
        <button class="btn btn-g" onClick=${() => retry(chat.id)}>重新生成</button>`}</div>`}
      ${cutOff && last && html`<div class="stopped"><span class="stopped-pill"><span></span>因长度上限被截断</span>
        <button class="btn" onClick=${() => send('从刚才停下的地方接着写。')}>继续</button></div>`}
      ${!running && message && !error && html`<${Actions} chat=${chat} message=${message} last=${last} />`}
    </div>
  </div>`;
}

// Runs of thoughts fold into one block; text stays in view.
function groupSteps(parts) {
  const items = [];
  parts.forEach((part, i) => {
    const prev = items[items.length - 1];
    if (part.type !== 'thought') items.push({ part, i });
    else if (prev?.steps) prev.steps.push({ part, i });
    else items.push({ steps: [{ part, i }] });
  });
  return items;
}

function Steps({ steps, render }) {
  const [open, setOpen] = useState(false);
  const label = '思考';
  return html`<div class="blk">
    <button class="bh" aria-expanded=${open} onClick=${() => setOpen(!open)}>
      <${Icon} name="chevron-right" class="chev" /><span class="g">${label}</span>
    </button>
    ${open && html`<div class="steps-body">${steps.map(render)}</div>`}
  </div>`;
}

function Part({ part, chat, live, last, lastPart, citations }) {
  switch (part.type) {
    case 'text': return html`<${Markdown} text=${part.text} streaming=${live && lastPart} chat=${chat} open=${last && lastPart} citations=${citations} />`;
    case 'thought': return html`<${Reasoning} part=${part} live=${live && lastPart} />`;
    case 'search': return html`<${SearchPart} part=${part} />`;
    case 'notice': return html`<div class="nt info"><${Icon} name="info" /><div><b>${part.text}</b></div></div>`;
    case 'file': return html`<${FileCard} name=${part.name} mime=${part.mime} size=${part.size}
      url=${part.url || fileUrl(part.id)} download=${part.url || fileUrl(part.id, true)} chat=${chat} />`;
    default: return null;
  }
}

export function Markdown({ text, streaming, chat, open, citations = [] }) {
  const blocks = useMemo(() => parse(text, citations), [text, chat?.id, citations]);
  const onClick = (e) => {
    const img = e.target.closest('img[data-zoom]');
    if (img) store.set({ overlay: { type: 'image', src: img.src, alt: img.alt } });
  };
  return html`<div class=${cx('prose', streaming && 'streaming')} onClick=${onClick}>
    ${blocks.map((b, i) => (b.type === 'code'
      ? html`<${CodeBlock} key=${i} block=${b} chat=${chat} streaming=${streaming && i === blocks.length - 1} open=${open} />`
      : html`<div key=${i} class="md" dangerouslySetInnerHTML=${{ __html: b.html }}></div>`))}
  </div>`;
}

const fileName = (info) => (info.match(/(?:name|filename|title)\s*=\s*"([^"]+)"|(?:name|filename)\s*=\s*(\S+)/) || [])[1] || (info.match(/(?:name|filename)\s*=\s*(\S+)/) || [])[1] || '';

function CodeBlock({ block, chat, streaming, open }) {
  const { lang, code, info } = block;
  const roots = useStore((s) => s.config?.roots || []);
  const l = lang.toLowerCase();
  if (l === 'choices' && !streaming && !block.open) {
    return html`<${Choices} source=${code} answered=${!open} disabled=${!!store.get().live[chat?.id]?.running}
      onAnswer=${(text) => send(text)} />`;
  }
  if (l === 'file' && !block.open) {
    const name = fileName(info) || 'file.txt';
    const type = name.endsWith('.json') ? 'application/json' : name.endsWith('.csv') ? 'text/csv' : name.endsWith('.html') ? 'text/html' : name.endsWith('.svg') ? 'image/svg+xml' : 'text/plain';
    return html`<${FileCard} name=${name} mime=${type} size=${new Blob([code]).size} text=${code} chat=${chat} />`;
  }
  return html`<${Code} lang=${lang} code=${code} canSave=${roots.length > 0} chat=${chat} name=${fileName(info)} />`;
}

function Code({ lang, code, canSave, chat, name }) {
  const highlighted = useMemo(() => highlight(code, lang), [code, lang]);
  const previewable = /^(html|svg|xml)$/i.test(lang) && /<(svg|html|body|div|!doctype)/i.test(code);
  const [preview, setPreview] = useState(false);
  return html`<div class="codeblock">
    <div class="ch"><span><span class="lang">${name || lang || 'text'}</span></span>
      <span style="display: flex; gap: 2px">
        ${previewable && html`<button class="btn" aria-pressed=${preview} onClick=${() => setPreview(!preview)}><${Icon} name=${preview ? 'workspace' : 'eye'} />${preview ? '代码' : '预览'}</button>`}
        ${canSave && html`<button class="btn hide-sm" onClick=${() => store.set({ overlay: { type: 'save', content: code, name: name || `snippet.${extFor(lang)}`, folder: '' } })}><${Icon} name="save" />保存到工作区</button>`}
        <button class="btn" onClick=${() => saveFile(name || `snippet.${extFor(lang)}`, code)} aria-label="下载"><${Icon} name="download" /></button>
        <button class="btn" onClick=${() => copyText(code)}><${Icon} name="copy" />复制</button>
      </span></div>
    ${preview ? html`<iframe class="code-preview" sandbox="allow-scripts" title="预览" srcdoc=${code}></iframe>`
      : html`<pre><code dangerouslySetInnerHTML=${{ __html: highlighted }}></code></pre>`}
  </div>`;
}

const EXT = { python: 'py', py: 'py', javascript: 'js', js: 'js', typescript: 'ts', ts: 'ts', tsx: 'tsx', jsx: 'jsx', html: 'html', css: 'css', json: 'json',
  bash: 'sh', sh: 'sh', shell: 'sh', yaml: 'yml', yml: 'yml', markdown: 'md', md: 'md', sql: 'sql', go: 'go', rust: 'rs', java: 'java', svg: 'svg', csv: 'csv', toml: 'toml' };
const extFor = (lang) => EXT[(lang || '').toLowerCase()] || 'txt';

// An image, recording or file a model wrote out in a ```file block.
export function FileCard({ name, mime, size: bytes, url, download, text, chat }) {
  const [blobUrl, setBlobUrl] = useState(null);
  useEffect(() => {
    if (text == null) return undefined;
    const made = URL.createObjectURL(new Blob([text], { type: mime || 'text/plain' }));
    setBlobUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [text]);
  const href = url || blobUrl;
  const kind = isImage(mime) || /\.(png|jpe?g|gif|webp|svg|avif)$/i.test(name) ? 'image' : /^audio\//.test(mime || '') ? 'audio' : /^video\//.test(mime || '') ? 'video' : 'file';
  const save = () => (text != null ? saveFile(name, text, mime) : null);
  return html`<div class="filecard">
    ${kind === 'image' && href && html`<button class="fc-image" onClick=${() => store.set({ overlay: { type: 'image', src: href, alt: name } })} aria-label=${`打开 ${name}`}>
      <img src=${href} alt=${name} loading="lazy" /></button>`}
    ${kind === 'audio' && href && html`<audio controls src=${href} style="width: 100%"></audio>`}
    ${kind === 'video' && href && html`<video controls src=${href} style="width: 100%; border-radius: 8px"></video>`}
    <div class="fc-row">
      <span class="ico"><${Icon} name=${kind === 'image' ? 'image' : kind === 'file' ? 'file-text' : 'play'} /></span>
      <span class="fc-t"><span>${name}</span><span class="meta">${[mime && mime.split(';')[0], bytes != null && size(bytes)].filter(Boolean).join(' · ')}</span></span>
      ${href && kind === 'file' && text == null && html`<a class="btn btn-g btn-sm" href=${href} target="_blank" rel="noopener">打开</a>`}
      ${text != null ? html`<button class="btn btn-sm" onClick=${save}><${Icon} name="download" size=${14} />下载</button>`
        : html`<a class="btn btn-sm" href=${download || href} download=${name}><${Icon} name="download" size=${14} />下载</a>`}
    </div>
  </div>`;
}

function Reasoning({ part, live }) {
  const [open, setOpen] = useState(false);
  const label = live ? '思考中…' : part.seconds != null ? `思考了 ${secs(part.seconds)}` : '思考过程';
  const summary = (part.text.split('\n').find((l) => l.trim()) || '').slice(0, 120);
  return html`<div class="blk">
    <button class="bh" aria-expanded=${open} onClick=${() => setOpen(!open)}>
      <${Icon} name="chevron-right" class="chev" /><${Icon} name="sparkle" style="color: var(--tx-3)" />
      <span class=${cx('g', live && 'shim')}>${label}${!live && summary ? html`<span style="color: var(--tx-3)"> · ${summary}</span>` : ''}</span>
    </button>
    ${open && html`<div class="bb sans">${part.text}</div>`}
  </div>`;
}

function Working({ parts, chat, live }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const last = parts[parts.length - 1];
  if (!parts.length) {
    return html`<div class="typing" aria-label="正在写回复"><span class="dot"></span><span class="dot" style="animation-delay: .2s"></span><span class="dot" style="animation-delay: .4s"></span></div>`;
  }
  if (last && last.type === 'text') return null;
  const label = last?.type === 'thought' ? '思考中…' : last?.type === 'search' && last.sources === null ? '正在搜索…' : '工作中…';
  const elapsed = live.sentAt ? Math.round((now - live.sentAt) / 1000) : null;
  return html`<div class="blk status-line"><div class="bh">
    <span class="st run" aria-hidden="true"></span><span class="g shim">${label}</span>
    ${elapsed != null && html`<span class="meta">${elapsed} s</span>`}
    <button class="btn btn-g btn-sm" onClick=${() => api(`/api/chats/${chat.id}/cancel`, { method: 'POST' }).catch((e) => toast(e.message))}>停止<span class="kbd">Esc</span></button>
  </div></div>`;
}

function Failure({ chat, error, last }) {
  const name = describeTarget(`model:${chat.target}`)?.name;
  const [details, setDetails] = useState(false);
  const short = error.length > 160 ? `${error.slice(0, 160)}…` : error;
  return html`<div role="alert" class="failure">
    <${Icon} name="error" style="color: var(--bad); margin-top: 2px" />
    <div style="flex: 1; min-width: 0; font-size: 13.5px; line-height: 1.5">
      <div style="font-weight: 500">${name || '模型'} 停止了回复</div>
      <div style="color: var(--tx-2); overflow-wrap: anywhere">${details ? error : short} 已生成的内容已保留。</div>
      ${last && html`<div style="display: flex; gap: 8px; margin-top: 10px; flex-wrap: wrap">
        <button class="btn" onClick=${() => retry(chat.id)}>重试</button>
        <button class="btn btn-g" onClick=${() => openPicker({ value: `model:${chat.target}`, onPick: async (t) => { await switchModel(chat.id, t); retry(chat.id); } })}>换个模型试试</button>
        ${error.length > 160 && html`<button class="btn btn-g" onClick=${() => setDetails(!details)}>${details ? '收起' : '详情'}</button>`}
      </div>`}
    </div>
  </div>`;
}

async function branchFrom(chat, message) {
  try {
    const copy = await api(`/api/chats/${chat.id}/clone`, { method: 'POST', body: { upto: message.id } });
    navigate(`#/c/${copy.id}`);
    toast('已分支到新对话，原对话不变。');
  } catch (e) { toast(e.message); }
}

function Actions({ chat, message, last }) {
  const [vote, setVote] = useState(null);
  const [reading, setReading] = useState(false);
  const regen = useToggle();
  const more = useToggle();
  const meta = message.meta || {};
  const tokens = meta.usage && (meta.usage.completion_tokens ?? meta.usage.outputTokens ?? meta.usage.output_tokens);
  const who = describeTarget(`model:${meta.model || chat.target}`)?.name;
  const info = [who, tokens != null && `${tokens} tokens`, meta.seconds != null && secs(meta.seconds)].filter(Boolean).join(' · ');
  return html`<div class="msg-actions">
    <${Versions} chat=${chat} message=${message} />
    <button class="ib" aria-label="复制" title="复制" onClick=${() => copyText(message.content)}><${Icon} name="copy" /></button>
    ${canSpeak && html`<button class=${cx('ib', reading && 'on')} aria-label="朗读" title="朗读" aria-pressed=${reading} onClick=${() => setReading(!reading)}><${Icon} name="volume" /></button>`}
    <button class=${cx('ib', vote === 'up' && 'on')} aria-label="回复不错" title="回复不错" aria-pressed=${vote === 'up'} onClick=${() => setVote(vote === 'up' ? null : 'up')}><${Icon} name="thumb-up" /></button>
    <button class=${cx('ib', vote === 'down' && 'on')} aria-label="回复不好" title="回复不好" aria-pressed=${vote === 'down'} onClick=${() => setVote(vote === 'down' ? null : 'down')}><${Icon} name="thumb-up" style="transform: rotate(180deg)" /></button>
    ${last && html`<button class="btn regen" ref=${regen.ref} title="重新生成，或换个模型" aria-haspopup="menu" onClick=${regen.toggle}>
      <${Icon} name="regenerate" /><${Icon} name="chevron-down" size=${13} /></button>`}
    ${!chat.temporary && html`<button class="ib" aria-label="在新对话中分支" title="在新对话中分支" onClick=${() => branchFrom(chat, message)}><${Icon} name="branch" /></button>`}
    <button class="ib" aria-label="更多" ref=${more.ref} aria-haspopup="menu" onClick=${more.toggle}><${Icon} name="more" /></button>
    <span class="msg-meta">${info}</span>
    ${reading && html`<${ReadAloud} text=${message.content} onClose=${() => setReading(false)} />`}
    ${regen.open && html`<${Menu} anchor=${regen.ref} onClose=${regen.close} label="重新生成" width=${240}>
      <${MenuItem} icon="regenerate" onClick=${() => retry(chat.id)}>再试一次<//>
      <${MenuItem} icon="model" onClick=${() => openPicker({ value: `model:${chat.target}`, onPick: async (t) => { await switchModel(chat.id, t); retry(chat.id); } })}>换个模型试试…<//>
    <//>`}
    ${more.open && html`<${Menu} anchor=${more.ref} onClose=${more.close} label="更多" width=${230}>
      <${MenuItem} icon="copy" onClick=${() => copyText(message.content)}>复制为 Markdown<//>
      <${MenuItem} icon="download" onClick=${() => saveFile('reply.md', message.content, 'text/markdown')}>下载为 Markdown<//>
      <${MenuSep} />
      <${MenuItem} icon="info" onClick=${() => copyText(JSON.stringify(message.meta, null, 2))}>复制回复详情<//>
    <//>`}
  </div>`;
}


function SearchPart({ part }) {
  if (part.sources === null) {
    return html`<div class="searching" role="status"><${Icon} name="globe" size=${15} />
      <span class="shim">正在搜索「${part.query}」…</span></div>`;
  }
  if (!part.sources.length) {
    return html`<div class="searching done"><${Icon} name="globe" size=${15} /><span>搜索「${part.query}」没有结果</span></div>`;
  }
  return html`<div class="sources">
    <div class="sources-head"><${Icon} name="globe" size=${14} />来源</div>
    <div class="source-cards">
      ${part.sources.map((source) => html`<a class="source-card" key=${source.n} data-source-n=${source.n} href=${source.url} target="_blank" rel="noopener noreferrer"
        title=${source.title}>
        <span class="source-top"><span class="source-site">${source.site}</span><span class="source-n">${source.n}</span></span>
        <span class="source-title">${source.title}</span>
        ${source.date && html`<span class="source-date">${source.date.slice(0, 10)}</span>`}
      </a>`)}
    </div>
  </div>`;
}
