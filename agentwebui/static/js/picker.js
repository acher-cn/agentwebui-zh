// Model picker: a search box and the model list. Only model names are shown.
import { html, useState, useMemo, useRef, useEffect, useStore, local, modelGradient } from './lib.js';
import { Icon } from './icons.js';
import { Logo, modelLogo } from './logos.js';
import { Dialog } from './ui.js';
import { newChat } from './actions.js';

function entries(config) {
  return config.models.map((m) => ({
    value: `model:${m.id}`, name: m.model, local: m.local,
    badge: m.local ? '本地' : '', logo: modelGradient(m.model, m.local), mark: modelLogo(m.model),
  }));
}

export function ModelPicker({ value, onPick, onClose }) {
  const config = useStore((s) => s.config);
  const [q, setQ] = useState('');
  const [favs, setFavs] = useState(() => local.get('favorites', {}));
  const items = useMemo(() => entries(config), [config]);
  const needle = q.trim().toLowerCase();
  const visible = items.filter((m) => !needle || `${m.name} ${m.badge}`.toLowerCase().includes(needle));
  const [hot, setHot] = useState(value);
  const hotItem = visible.find((m) => m.value === hot) || visible[0];
  const list = useRef(null);
  useEffect(() => { list.current?.querySelector('[data-hot="1"]')?.scrollIntoView({ block: 'nearest' }); }, [hotItem?.value]);

  const use = (item, asDefault) => {
    if (!item) return;
    if (asDefault) local.set('defaultTarget', item.value);
    onClose();
    if (onPick) onPick(item.value);
    else newChat(item.value);
  };
  const toggleFav = (item) => { const next = { ...favs, [item.value]: !favs[item.value] }; setFavs(next); local.set('favorites', next); };
  const onKey = (e) => {
    const i = visible.indexOf(hotItem);
    if (e.key === 'ArrowDown') { e.preventDefault(); setHot(visible[Math.min(i + 1, visible.length - 1)]?.value); }
    if (e.key === 'ArrowUp') { e.preventDefault(); setHot(visible[Math.max(i - 1, 0)]?.value); }
    if (e.key === 'Enter') { e.preventDefault(); use(hotItem, e.metaKey || e.ctrlKey); }
  };
  return html`<${Dialog} onClose=${onClose} label="选择模型" width=${720} top=${96} class="picker">
    <div class="picker-list" onKeyDown=${onKey}>
      <div class="picker-search">
        <${Icon} name="search" style="color: var(--tx-3)" />
        <label for="mq" class="sr">搜索模型</label>
        <input id="mq" class="bare" value=${q} onInput=${(e) => setQ(e.target.value)} placeholder="搜索模型" autocomplete="off" data-autofocus />
        <span class="kbd">Esc</span>
      </div>
      <div class="picker-rows" ref=${list} role="listbox" aria-label="模型">
        ${visible.map((m) => html`<button key=${m.value} class="row" role="option" aria-selected=${m.value === value} data-hot=${m.value === hotItem?.value ? '1' : '0'}
          style=${m.value === hotItem?.value ? 'background: var(--bg-active)' : ''} onClick=${() => use(m)} onMouseEnter=${() => setHot(m.value)}>
          <${Logo} name=${m.mark} tile size=${22} radius=${6} fallback=${m.logo} />
          <span class="row-name"><span>${m.name}</span>${m.badge && html`<span class="badge">${m.badge}</span>`}${favs[m.value] && html`<${Icon} name="star" size=${12} style="fill: var(--warn); color: var(--warn)" />`}</span>
          <span class="row-check">${m.value === value && html`<${Icon} name="check" />`}</span>
        </button>`)}
        ${visible.length === 0 && html`<div class="picker-empty">${needle ? html`没有模型匹配“${q}”。`
          : config.models_error ? '模型暂时拿不到，稍后再试。' : '还没有模型。'}</div>`}
      </div>
      <div class="picker-foot">
        <span><span class="kbd">↑↓</span>移动</span><span><span class="kbd">↵</span>使用</span><span class="hide-sm"><span class="kbd">⌘↵</span>设为新对话默认</span>
      </div>
    </div>
    ${hotItem && html`<div class="picker-detail">
      <div style="display: flex; flex-direction: column; gap: 10px">
        <${Logo} name=${hotItem.mark} tile size=${40} radius=${11} fallback=${hotItem.logo} />
        <div style="font-size: 16px; font-weight: 600; letter-spacing: -0.01em; overflow-wrap: anywhere">${hotItem.name}</div>
        <p style="margin: 0; font-size: 13px; line-height: 1.55; color: var(--tx-2)">对话、读取图片和文件。</p>
      </div>
      <div class="kv-list small">
        <div><span>能力</span><span>对话、读取图片和文件</span></div>
        ${hotItem.local && html`<div><span>运行于</span><span>本地</span></div>`}
      </div>
      <div style="margin-top: auto; display: flex; flex-direction: column; gap: 8px">
        <button class="btn btn-p" style="height: 36px" onClick=${() => use(hotItem)}>使用 ${hotItem.name}</button>
        <button class="btn" style="height: 36px" onClick=${() => toggleFav(hotItem)}>
          <${Icon} name="star" style=${favs[hotItem.value] ? 'fill: var(--warn); color: var(--warn)' : ''} />${favs[hotItem.value] ? '取消收藏' : '加入收藏'}</button>
      </div>
    </div>`}
  <//>`;
}
