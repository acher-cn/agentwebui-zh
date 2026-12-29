// New chat home (Home board): greeting, the big composer, starters and recent chats. A temporary chat starts here too.
import { html, useState, useEffect, store, useStore, greeting, ago, navigate, basename, cx, local } from './lib.js';
import { Icon } from './icons.js';
import { Logo, targetLogo } from './logos.js';
import { BrandLogo } from './brand.js';
import { Composer, startingConfig } from './composer.js';
import { defaultTarget, describeTarget, openPalette } from './actions.js';

const STARTERS = [
  ['pencil', '写作', '帮我写'],
  ['workspace', '写代码', '帮我处理这段代码：'],
  ['file-text', '分析文件', null],
  ['sparkle', '头脑风暴', '帮我想想这方面的点子：'],
  ['list', '做计划', '帮我做一个分步计划：'],
];

export function Home() {
  const { config, chats, draftTarget, draftTemporary, draftProject, draftCwd, projects } = useStore((s) => ({ config: s.config, chats: s.chats,
    draftTarget: s.draftTarget, draftTemporary: s.draftTemporary, draftProject: s.draftProject, draftCwd: s.draftCwd, projects: s.projects }));
  const [target, setTarget] = useState(() => draftTarget || defaultTarget());
  const info = describeTarget(target, config);
  const [cwd, setCwd] = useState(draftCwd || info?.agent?.cwd || config?.workspace || '');
  const [agentConfig, setAgentConfig] = useState(() => (info?.agent ? startingConfig(info.agent.id) : null));
  const [project, setProject] = useState(draftProject || null);
  const temporary = !!draftTemporary;
  const chosen = projects.find((p) => p.id === project);
  const providerKey = info?.agent?.provider?.current || '';
  useEffect(() => { if (draftTarget) setTarget(draftTarget); }, [draftTarget]);
  useEffect(() => { if (draftProject !== undefined) setProject(draftProject); }, [draftProject]);
  useEffect(() => {
    if (!info?.agent) return;
    setCwd(store.get().draftCwd || chosen?.folder || info.agent.cwd);
    setAgentConfig(startingConfig(info.agent.id));
    store.set({ draftCwd: null });
  }, [target]);
  useEffect(() => { if (info?.agent) setAgentConfig(startingConfig(info.agent.id)); }, [providerKey]);
  useEffect(() => { if (!target && config) setTarget(defaultTarget()); }, [config]);
  // A project brings its folder and its default agent or model.
  const pickProject = (id) => {
    setProject(id);
    store.set({ draftProject: id });
    const p = projects.find((x) => x.id === id);
    if (p?.target && describeTarget(p.target, config) && !describeTarget(p.target, config).missing) setTarget(p.target);
    if (p?.folder) setCwd(p.folder);
  };
  const setDraft = (next) => { setAgentConfig(next); if (info?.agent) local.set(`agentConfig:${info.agent.id}`, next); };
  const nothing = config && config.models.length === 0 && config.agents.length === 0;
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
              <h1>临时对话</h1><p>不会保存，不进历史记录，离开后就消失。智能体仍可修改它有权修改的文件。</p>`
            : html`<${BrandLogo} size=${40} />
              <h1>${brand.greeting || `${greeting()}${name ? `, ${name}` : ''}`}</h1>
              <p>${nothing ? '在 .env 里接入一个模型或智能体后就能开始。' : '随便问，或者把任务交给智能体。'}</p>`}
        </div>
        ${nothing ? html`<${NoModels} />` : html`
          <${Composer} big target=${target} onTarget=${(t) => { setTarget(t); store.set({ draftTarget: t }); }} cwd=${cwd} onCwd=${setCwd}
            agentConfig=${agentConfig} onAgentConfig=${setDraft} project=${project} onProject=${pickProject} temporary=${temporary} />
          <div class="starters">${STARTERS.map((s) => html`<button class="chip big" key=${s[1]} onClick=${starter(s)}><${Icon} name=${s[0]} size=${15} />${s[1]}</button>`)}</div>`}
        ${recent.length > 0 && !temporary && html`<div class="recent">
          <div class="recent-head"><span>继续上次的对话</span><a href="#" onClick=${(e) => { e.preventDefault(); openPalette(); }}>全部对话</a></div>
          <div class="tiles">${recent.map((chat) => html`<a class="tile" key=${chat.id} href=${`#/c/${chat.id}`}>
            <span class="tile-kind"><${Logo} name=${targetLogo(`${chat.kind}:${chat.target}`, config)} size=${14} icon=${chat.kind === 'agent' ? 'agent' : 'chat'} />
              ${chat.kind === 'agent' ? `${describeTarget(`agent:${chat.target}`, config)?.name || '智能体'} · ${basename(chat.cwd)}` : describeTarget(`model:${chat.target}`, config)?.name || '对话'}</span>
            <span class="tile-title">${chat.title || '新对话'}</span>
            <span class="tile-sub">${chat.waiting ? '等你回复' : chat.running ? '正在回复' : ago(chat.updated_at)}</span>
          </a>`)}</div>
        </div>`}
      </div>
    </div>
  </div>`;
}

function NoModels() {
  return html`<div class="no-models">
    <span class="ico" style="width: 44px; height: 44px; border-radius: 12px"><${Icon} name="model" size=${20} /></span>
    <div><div style="font-size: 16px; font-weight: 600">还没有模型或智能体</div>
      <div style="font-size: 13.5px; color: var(--tx-3); max-width: 420px">在服务器的 .env 文件里添加模型服务商（PROVIDER_*）或智能体（AGENT_*），然后重启服务。</div></div>
    <div style="display: flex; gap: 8px"><button class="btn btn-p" onClick=${() => navigate('#/settings/providers')}>查看接入方法</button></div>
  </div>`;
}
