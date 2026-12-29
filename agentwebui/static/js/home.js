// New chat home (Home board): greeting, the big composer, starters and recent chats. A temporary chat starts here too.
import { html, useState, useEffect, store, useStore, greeting, ago, cx, navigate, local } from './lib.js';
import { Icon } from './icons.js';
import { Logo, targetLogo } from './logos.js';
import { BrandLogo } from './brand.js';
import { Composer } from './composer.js';
import { defaultTarget, describeTarget, openPalette } from './actions.js';

const STARTERS = [
  ['pencil', '写作', '帮我写'],
  ['workspace', '写代码', '帮我处理这段代码：'],
  ['file-text', '分析文件', null],
  ['sparkle', '头脑风暴', '帮我想想这方面的点子：'],
  ['list', '做计划', '帮我做一个分步计划：'],
];

export function Home() {
  const { config, chats, draftTarget, draftTemporary, draftProject, projects } = useStore((s) => ({ config: s.config, chats: s.chats,
    draftTarget: s.draftTarget, draftTemporary: s.draftTemporary, draftProject: s.draftProject, projects: s.projects }));
  const [target, setTarget] = useState(() => draftTarget || defaultTarget());
  const [project, setProject] = useState(draftProject || null);
  const [effort, setEffort] = useState(() => local.get('effort', ''));
  const [webSearch, setWebSearch] = useState(() => local.get('webSearch', false));
  const temporary = !!draftTemporary;
  useEffect(() => { if (draftTarget) setTarget(draftTarget); }, [draftTarget]);
  useEffect(() => { if (draftProject !== undefined) setProject(draftProject); }, [draftProject]);
  useEffect(() => { if (!target && config) setTarget(defaultTarget()); }, [config]);
  // A project brings its default model.
  const pickProject = (id) => {
    setProject(id);
    store.set({ draftProject: id });
    const p = projects.find((x) => x.id === id);
    if (p?.target && describeTarget(p.target, config) && !describeTarget(p.target, config).missing) setTarget(p.target);
  };
  const nothing = config && config.models.length === 0;
  const name = config?.user_name;
  const brand = config?.brand || {};
  const recent = chats.filter((c) => !c.archived).slice(0, 3);
  const starter = ([, , text]) => (text
    ? () => window.dispatchEvent(new CustomEvent('awl:prefill', { detail: text }))
    : () => window.dispatchEvent(new Event('awl:upload')));
  return html`<div class=${cx('home', temporary && 'temporary')}>
    <header class="home-header">
      <button class="ib phone-only" aria-label="打开菜单" onClick=${() => store.set({ drawer: true })}><${Icon} name="menu" /></button>
      <span style="flex: 1"></span>
      <button class=${cx('btn', temporary ? 'btn-p' : 'btn-g')} aria-pressed=${temporary} onClick=${() => store.set({ draftTemporary: !temporary })}
        title=${temporary ? '关闭临时对话' : '开始一个不会保存的对话'}><${Icon} name="temporary" size=${15} />临时对话</button>
      <button class="ib" aria-label="通知" onClick=${() => navigate('#/settings/notifications')}><${Icon} name="notification" /></button>
    </header>
    <div class="home-scroll">
      <div class="home-inner">
        <div class="hero">
          ${temporary
            ? html`<span class="ico" style="width: 40px; height: 40px; border-radius: 12px"><${Icon} name="temporary" size=${20} /></span>
              <h1>临时对话</h1><p>不会保存，不进历史记录，离开后就消失。</p>`
            : html`<${BrandLogo} size=${40} />
              <h1>${brand.greeting || `${greeting()}${name ? `, ${name}` : ''}`}</h1>
              <p>${nothing ? (config.models_error ? '模型暂时拿不到。' : '还没有可用模型。') : '随便问，或者上传文件一起看。'}</p>`}
        </div>
        ${nothing ? html`<${NoModels} error=${config.models_error} />` : html`
          <${Composer} big target=${target} onTarget=${(t) => { setTarget(t); store.set({ draftTarget: t }); }}
            project=${project} onProject=${pickProject} temporary=${temporary}
            effort=${effort} onEffort=${(v) => { setEffort(v); local.set('effort', v); }}
            webSearch=${webSearch} onWebSearch=${(v) => { setWebSearch(v); local.set('webSearch', v); }} />
          <div class="starters">${STARTERS.map((s) => html`<button class="chip big" key=${s[1]} onClick=${starter(s)}><${Icon} name=${s[0]} size=${15} />${s[1]}</button>`)}</div>`}
        ${recent.length > 0 && !temporary && html`<div class="recent">
          <div class="recent-head"><span>继续上次的对话</span><a href="#" onClick=${(e) => { e.preventDefault(); openPalette(); }}>全部对话</a></div>
          <div class="tiles">${recent.map((chat) => html`<a class="tile" key=${chat.id} href=${`#/c/${chat.id}`}>
            <span class="tile-kind"><${Logo} name=${targetLogo(`model:${chat.target}`, config)} size=${14} icon="chat" />
              ${describeTarget(`model:${chat.target}`, config)?.name || '对话'}</span>
            <span class="tile-title">${chat.title || '新对话'}</span>
            <span class="tile-sub">${chat.running ? '正在回复' : ago(chat.updated_at)}</span>
          </a>`)}</div>
        </div>`}
      </div>
    </div>
  </div>`;
}

function NoModels({ error }) {
  return html`<div class="no-models">
    <span class="ico" style="width: 44px; height: 44px; border-radius: 12px"><${Icon} name="model" size=${20} /></span>
    <div><div style="font-size: 16px; font-weight: 600">${error ? '模型暂时拿不到' : '还没有模型'}</div>
      <div style="font-size: 13.5px; color: var(--tx-3); max-width: 420px">${error
        ? '稍等一会儿刷新页面再试，还不行就联系管理员。' : '请联系管理员添加模型后再来。'}</div></div>
  </div>`;
}
