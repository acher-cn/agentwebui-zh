// Settings (Settings · appearance, Settings · providers and Settings more boards). The server is configured in .env, so
// the provider and agent forms write the lines to paste there; what is yours (chat, voice, notifications) is kept
// in this browser.
import { html, useState, useEffect, store, useStore, cx, navigate, copyText, api, providerGradient, AGENT_GRADIENT, mod, toast, local } from './lib.js';
import { Icon } from './icons.js';
import { Logo, agentLogo, providerLogo } from './logos.js';
import { THEMES, SWATCHES, FONTS, CODES, SIZES, ACCENTS, setPrefs, customVars, setChatPrefs, resetEverything } from './prefs.js';
import { loadConfig, followChecks, targets, defaultTarget } from './actions.js';
import { canDictate, canSpeak, voices, speak } from './voice.js';
import { confirm } from './ui.js';

const NAV = [
  ['个人', [['chat', 'chat', '对话'], ['appearance', 'palette', '外观'], ['voice', 'mic', '语音'],
    ['notifications', 'notification', '通知'], ['keyboard', 'key', '键盘']]],
  ['连接', [['providers', 'plug', '服务商'], ['workspaces', 'workspace', '工作区与 Git']]],
];
const BUILT = new Set(NAV.flatMap(([, items]) => items.map(([id]) => id)));

export function Settings() {
  const route = useStore((s) => s.route);
  const section = BUILT.has(route.section) ? route.section : 'chat';
  return html`<div class="settings">
    <aside class="snav" aria-label="设置">
      <a href="#/" class="sn back" onClick=${(e) => { e.preventDefault(); navigate('#/'); }}><${Icon} name="chevron-left" />返回对话</a>
      <nav>${NAV.map(([group, items]) => html`<div key=${group}><div class="sg">${group}</div>
        ${items.map(([id, icon, label]) => html`<a key=${id} href=${`#/settings/${id}`} class=${cx('sn', id === section && 'on')} aria-current=${id === section ? 'page' : undefined}><${Icon} name=${icon} />${label}</a>`)}</div>`)}</nav>
    </aside>
    <main class="settings-main">
      <div class="settings-phone-head phone-only"><button class="ib" aria-label="返回对话" onClick=${() => navigate('#/')}><${Icon} name="chevron-left" /></button>
        <select class="sel" value=${section} onChange=${(e) => navigate(`#/settings/${e.target.value}`)} aria-label="设置分区">
          ${[...BUILT].map((id) => html`<option value=${id}>${NAV.flatMap(([, i]) => i).find((x) => x[0] === id)[2]}</option>`)}</select></div>
      ${section === 'chat' && html`<${ChatSettings} />`}
      ${section === 'voice' && html`<${Voice} />`}
      ${section === 'workspaces' && html`<${Workspaces} />`}
      ${section === 'appearance' && html`<${Appearance} />`}
      ${section === 'providers' && html`<${Providers} />`}
      ${section === 'notifications' && html`<${Notifications} />`}
      ${section === 'keyboard' && html`<${Keyboard} />`}
    </main>
  </div>`;
}

function Page({ title, sub, action, children }) {
  return html`<div class="settings-page">
    <div style="display: flex; align-items: flex-end; gap: 16px; flex-wrap: wrap">
      <div style="flex: 1; min-width: 240px"><h1>${title}</h1><p class="lead">${sub}</p></div>${action}
    </div>
    ${children}
  </div>`;
}

const Seg = ({ items, value, onPick, label }) => html`<div class="seg" role="radiogroup" aria-label=${label}>
  ${items.map(([id, text]) => html`<button key=${id} role="radio" aria-checked=${value === id} class=${value === id ? 'on' : ''} onClick=${() => onPick(id)}>${text}</button>`)}</div>`;

function Appearance() {
  const p = useStore((s) => s.prefs);
  const custom = p.theme === 'custom';
  const [hexDraft, setHexDraft] = useState(p.custom);
  const check = custom ? customVars(p) : null;
  const font = FONTS.find((f) => f.id === p.font) || FONTS[0];
  const code = CODES.find((f) => f.id === p.code) || CODES[0];
  const px = (SIZES.find((s) => s[0] === p.size) || SIZES[1])[2];
  return html`<${Page} title="外观" sub="立即生效，并保存在这个浏览器里。">
    <section aria-labelledby="h-theme" class="ssec">
      <h2 id="h-theme" class="h2">主题</h2>
      <div role="radiogroup" aria-labelledby="h-theme" class="theme-grid">
        ${THEMES.map((t) => {
          const isC = t.id === 'custom';
          const bg = isC ? (p.base === 'light' ? '#ffffff' : '#111114') : t.bg;
          const side = isC ? (p.base === 'light' ? '#f4f4f5' : '#0c0c0f') : t.side;
          const bar = isC ? (p.base === 'light' ? 'rgba(0,0,0,.12)' : 'rgba(255,255,255,.14)') : t.bar;
          const ac = isC ? p.custom : t.ac;
          const on = p.theme === t.id;
          return html`<button key=${t.id} class="th" role="radio" aria-checked=${on} onClick=${() => setPrefs({ theme: t.id })}
            style=${on ? 'border-color: var(--tx-2); box-shadow: 0 0 0 1px var(--tx-2)' : ''}>
            <span class="th-prev" style=${`background: ${bg}`}><span style=${`width: 28%; background: ${side}`}></span>
              <span class="th-lines"><span style=${`width: 70%; background: ${bar}`}></span><span style=${`width: 45%; background: ${bar}`}></span>
              <span class="th-bubble" style=${`background: ${ac}`}></span></span></span>
            <span class="th-text"><span class="th-name">${t.label}${on && html`<span class="th-check"><${Icon} name="check" size=${12} style="stroke-width: 2.6" /></span>`}</span>
              <span class="th-desc">${t.desc}</span></span>
          </button>`;
        })}
      </div>
      ${['dark', 'light', 'system'].includes(p.theme) && html`<div class="srow" style="border-top: 0; padding-top: 4px">
        <div class="lab"><div class="t">强调色</div><div class="sub">用于按钮、选中和焦点。</div></div>
        <div style="display: flex; gap: 8px">${ACCENTS.map(([id, label, color]) => html`<button key=${id} class="swatch" aria-label=${label} title=${label} aria-pressed=${p.accent === id}
          onClick=${() => setPrefs({ accent: id })} style=${`background: ${color}; ${p.accent === id ? `box-shadow: 0 0 0 2px var(--bg), 0 0 0 4px ${color}` : ''}`}></button>`)}</div>
      </div>`}
      ${custom && html`<div class="card custom-card">
        <div style="display: flex; align-items: flex-start; gap: 12px"><div style="flex: 1"><div style="font-size: 15px; font-weight: 600">自定义主题</div>
          <div class="sub">选几个颜色，其余会自动推导并检查可读性。</div></div>
          <button class="btn btn-g" style="color: var(--bad)" onClick=${() => setPrefs({ theme: 'dark' })}>删除</button></div>
        <div class="custom-grid">
          <span class="cl">基底</span><${Seg} label="基底" items=${[['dark', '深色'], ['light', '浅色']]} value=${p.base} onPick=${(v) => setPrefs({ base: v })} />
          <span class="cl">强调色</span>
          <div style="display: flex; align-items: center; gap: 8px; flex-wrap: wrap">
            ${SWATCHES.map(([name, c]) => html`<button key=${name} class="swatch" aria-label=${name} title=${name} onClick=${() => { setHexDraft(c); setPrefs({ custom: c }); }}
              style=${`background: ${c}; ${p.custom === c ? `box-shadow: 0 0 0 2px var(--bg), 0 0 0 4px ${c}` : ''}`}></button>`)}
            <span class="vsep" style="height: 22px"></span>
            <label for="hex" class="sr">强调色</label>
            <input id="hex" class="inp mono" style="width: 96px; height: 32px" value=${hexDraft}
              onInput=${(e) => { const v = e.target.value; setHexDraft(v); if (/^#[0-9a-fA-F]{6}$/.test(v)) setPrefs({ custom: v.toLowerCase() }); }} />
            <button class="btn" title="从屏幕任意位置取色" onClick=${async () => {
              if (!window.EyeDropper) { toast('这个浏览器无法从屏幕取色，请直接输入十六进制色值。'); return; }
              try { const { sRGBHex } = await new window.EyeDropper().open(); setHexDraft(sRGBHex); setPrefs({ custom: sRGBHex }); } catch { /* cancelled */ }
            }}><${Icon} name="eye" />从屏幕取色</button>
          </div>
          <span class="cl">背景</span><${Seg} label="背景色调" items=${[['neutral', '中性'], ['accent', '跟随强调色']]} value=${p.tint} onPick=${(v) => setPrefs({ tint: v })} />
          <span class="cl">对比度</span><${Seg} label="对比度" items=${[['soft', '柔和'], ['standard', '标准'], ['high', '高']]} value=${p.contrast} onPick=${(v) => setPrefs({ contrast: v })} />
        </div>
        <div class="check ok"><${Icon} name="check" /><span>所有文字均满足 WCAG AA · 最低对比度 ${check.low.toFixed(1)}:1。需要白色文字处按钮已加深。</span></div>
      </div>`}
    </section>
    <section aria-labelledby="h-font" class="ssec">
      <div><h2 id="h-font" class="h2">界面字体</h2><p class="sub">除代码外所有文字都用它。Geist 为内置字体，其余在选中时从 Google Fonts 加载。</p></div>
      <div role="radiogroup" aria-labelledby="h-font" class="font-grid">${FONTS.map((f) => html`<button key=${f.id} class="ft" role="radio" aria-checked=${p.font === f.id}
        style=${p.font === f.id ? 'border-color: var(--tx-2); box-shadow: 0 0 0 1px var(--tx-2)' : ''} onClick=${() => setPrefs({ font: f.id })}>
        <span style=${`font-family: ${f.fam}; font-size: 26px; line-height: 1.1; margin-bottom: 6px`}>Aa</span>
        <span style="font-size: 13px; font-weight: 500; font-family: 'Geist', sans-serif">${f.label}</span><span style="font-size: 12px; color: var(--tx-3); font-family: 'Geist', sans-serif">${f.note}</span></button>`)}</div>
    </section>
    <section aria-labelledby="h-code" class="ssec">
      <div><h2 id="h-code" class="h2">代码字体</h2><p class="sub">用于代码块、命令和文件名。</p></div>
      <div role="radiogroup" aria-labelledby="h-code" class="code-grid">${CODES.map((f) => html`<button key=${f.id} class="ft" role="radio" aria-checked=${p.code === f.id}
        style=${p.code === f.id ? 'border-color: var(--tx-2); box-shadow: 0 0 0 1px var(--tx-2)' : ''} onClick=${() => setPrefs({ code: f.id })}>
        <span style=${`font-family: ${f.fam}; font-size: 16px; margin-bottom: 8px`}>fn → 0x1F</span>
        <span style="font-size: 13px; font-weight: 500">${f.label}</span><span style="font-size: 12px; color: var(--tx-3)">${f.note}</span></button>`)}</div>
    </section>
    <section class="ssec" style="gap: 0">
      <div class="srow" style="border-top: 0; padding-top: 0">
        <div class="lab"><div class="t">字号</div><div class="sub">缩放文字及其周围间距。</div></div>
        <${Seg} label="字号" items=${SIZES.map((s) => [s[0], s[1]])} value=${p.size} onPick=${(v) => setPrefs({ size: v })} />
      </div>
      <div class="srow">
        <div class="lab"><div class="t">密度</div><div class="sub">紧凑模式一屏能显示更多对话。</div></div>
        <${Seg} label="密度" items=${[['comfortable', '舒适'], ['compact', '紧凑']]} value=${p.density} onPick=${(v) => setPrefs({ density: v })} />
      </div>
    </section>
    <section aria-label="预览" class="preview-box">
      <div class="pv-head">预览</div>
      <div style=${`display: flex; flex-direction: column; gap: ${p.density === 'compact' ? 8 : 14}px; padding: 20px; font-family: ${font.fam}; font-size: ${px}px; line-height: 1.55; background: var(--bg); color: var(--tx)`}>
        <div style="align-self: flex-end; max-width: 70%; padding: 8px 14px; border-radius: 16px; background: var(--bg-active)">能总结一下发布说明吗？</div>
        <div style="max-width: 90%">有三处变化最突出：可折叠的侧边栏、可搜索的模型选择器，以及同一对话里的智能体。 <span style="text-decoration: underline; text-decoration-color: var(--line-2); text-underline-offset: 3px">阅读完整说明</span>。</div>
        <div style=${`font-family: ${code.fam}; font-size: .86em; padding: 10px 12px; border-radius: 8px; background: var(--bg-side); border: 1px solid var(--line); color: var(--tx-2)`}>const reply = await model.generate({ prompt });</div>
        <div style="display: flex; gap: 8px"><span style="padding: 5px 12px; border-radius: 8px; background: var(--ac); color: var(--on-ac); font-size: .9em; font-weight: 500">保存更改</span><span style="padding: 5px 12px; border-radius: 8px; border: 1px solid var(--line-2); font-size: .9em">取消</span></div>
      </div>
    </section>
  <//>`;
}

const PROVIDER_TYPES = [
  { id: 'openai', label: 'OpenAI 兼容', sub: '任何提供 OpenAI API 的服务器', name: 'OpenAI', url: 'https://api.openai.com/v1', key: 'OPENAI_API_KEY', hint: '在 platform.openai.com/api-keys 创建。' },
  { id: 'openrouter', label: 'OpenRouter', sub: '数百个模型，一个密钥', name: 'OpenRouter', url: 'https://openrouter.ai/api/v1', key: 'OPENROUTER_API_KEY', hint: '在 openrouter.ai/keys 创建。' },
  { id: 'anthropic', label: 'Anthropic', sub: '通过其 OpenAI 兼容 API 使用 Claude', name: 'Anthropic', url: 'https://api.anthropic.com/v1', key: 'ANTHROPIC_API_KEY', hint: '在 MODELS 里列出你想用的模型。', models: 'claude-sonnet-5-5,claude-haiku-5-5' },
  { id: 'ollama', label: 'Ollama', sub: '运行在你自己机器上的模型', name: 'Ollama', url: 'http://127.0.0.1:11434/v1', key: '', hint: '用 ollama serve 启动，无需密钥。' },
];
const AGENT_TYPES = [
  { id: 'claude', name: 'Claude Code', command: 'npx -y @agentclientprotocol/claude-agent-acp', sub: '使用你的 claude 登录或 ANTHROPIC_API_KEY' },
  { id: 'codex', name: 'Codex', command: 'npx -y @agentclientprotocol/codex-acp', sub: '使用你的 codex 登录或 OPENAI_API_KEY' },
  { id: 'hermes', name: 'Hermes', command: 'hermes acp', sub: '安装带 ACP 扩展的 Hermes' },
  { id: 'pi', name: 'Pi', command: 'npx -y pi-acp', sub: '需要 pi 在 PATH 中' },
  { id: 'gemini', name: 'Gemini CLI', command: 'gemini --experimental-acp', sub: '用 gemini --help 查看 ACP 参数' },
  { id: 'opencode', name: 'OpenCode', command: 'opencode acp', sub: '使用 OpenCode 里配置的模型' },
];

function Providers() {
  const config = useStore((s) => s.config);
  const hiddenModels = useStore((s) => s.chatPrefs?.hiddenModels || {});
  const [testing, setTesting] = useState(false);
  const [showModels, setShowModels] = useState(null);
  const test = async () => {
    setTesting(true);
    try { const fresh = await api('/api/config?refresh=1'); store.set({ config: fresh }); followChecks(fresh); toast('已重新检查所有服务商。'); }
    catch (e) { toast(e.message); }
    finally { setTesting(false); }
  };
  const providers = config?.providers || [];
  const agents = config?.agents || [];
  return html`<${Page} title="服务商与智能体" sub="这台服务器能连接的对象。这里的内容都来自它的 .env 文件，在那里修改后重启即可。"
    action=${html`<button class="btn" style="height: 36px" onClick=${test} disabled=${testing}><${Icon} name="refresh" />${testing ? '检查中…' : '全部测试'}</button>`}>
    <section aria-labelledby="h-conn" class="ssec" style="gap: 10px">
      <h2 id="h-conn" class="h3">模型服务商</h2>
      ${providers.length === 0 ? html`<div class="card empty-card">还没有模型服务商，在下方添加一个。</div>` : html`<div class="card">
        ${providers.map((p, i) => html`<div key=${p.id}>
          ${i > 0 && html`<div class="hr"></div>`}
          <div class="prov-row">
            <${Logo} name=${providerLogo(p)} tile size=${40} radius=${10} fallback=${providerGradient(p.id, p.local)} />
            <div style="flex: 1; min-width: 0">
              <div class="prov-name"><span>${p.name}</span>
                ${p.error ? html`<span class="pill warn"><${Icon} name="unverified" />无响应</span>`
                  : html`<span class="pill ok"><span style="width: 6px; height: 6px; border-radius: 50%; background: currentColor"></span>已连接</span>`}
                <span class="pill" style="color: var(--tx-3)">来自 .env</span></div>
              <div class="prov-sub">OpenAI 兼容 · <span class="mono">${p.host}</span> · ${p.has_key ? '已设置密钥' : '无密钥'} · ${p.models} 个模型${p.listed ? '（在 .env 中列出）' : ''}</div>
              <div class="prov-sub">${p.why}</div>
            </div>
            <button class="btn btn-g" onClick=${test}>测试</button>
            <button class="btn btn-g" onClick=${() => setShowModels(showModels === p.id ? null : p.id)} aria-expanded=${showModels === p.id}>模型</button>
          </div>
          ${p.error && html`<div class="prov-note">${p.error}。在它恢复响应前，其模型不会出现在选择器里。${p.endpoint === 'machine' || p.endpoint === 'network' ? html` 如果它运行在这台机器上，先启动它（Ollama 用 <code class="mono">ollama serve</code>），再重新测试。` : ''}</div>`}
          ${showModels === p.id && html`<div class="prov-models" role="group" aria-label=${`${p.name} 的模型`}>
            <span class="meta" style="width: 100%">显示在模型选择器里。点一个即可在这个浏览器里隐藏它。</span>
            ${(config.models.filter((m) => m.provider === p.id)).map((m) => {
              const hidden = !!hiddenModels[`model:${m.id}`];
              return html`<button key=${m.id} class=${cx('chip', !hidden && 'on')} aria-pressed=${!hidden}
                onClick=${() => setChatPrefs({ hiddenModels: { ...hiddenModels, [`model:${m.id}`]: !hidden } })}>${!hidden && html`<${Icon} name="check" size=${13} />`}${m.model}</button>`;
            })}
            ${p.models === 0 && html`<span style="color: var(--tx-3)">没有模型。</span>`}</div>`}
        </div>`)}
      </div>`}
    </section>
    <section aria-labelledby="h-default" class="ssec" style="gap: 0">
      <div class="srow" style="border-top: 0; padding-top: 0">
        <div class="lab"><div class="t" id="h-default">新对话默认</div><div class="sub">从 .env 里任选模型或智能体。在模型选择器里按 ${mod}↵ 效果相同。</div></div>
        <${DefaultTarget} />
      </div>
    </section>
    <section aria-labelledby="h-agents" class="ssec" style="gap: 10px">
      <h2 id="h-agents" class="h3">智能体</h2>
      ${agents.length === 0 ? html`<div class="card empty-card">还没有连接智能体。在下方添加 Claude Code、Codex、Hermes 或任何支持 ACP 的智能体。</div>` : html`<div class="card">
        ${agents.map((a, i) => html`<div key=${a.id}>
          ${i > 0 && html`<div class="hr"></div>`}
          <div class="prov-row">
            <${Logo} name=${agentLogo(a)} tile size=${40} radius=${10} fallback=${AGENT_GRADIENT} icon="agent" iconSize=${20} />
            <div style="flex: 1; min-width: 0">
              <div class="prov-name"><span>${a.name}</span>
                <span class=${cx('pill', a.running && 'ok')}>${a.running ? '运行中' : '按需启动'}</span><span class="pill" style="color: var(--tx-3)">来自 .env</span></div>
              <div class="prov-sub"><span class="mono">${a.command}</span> · 工作于 <span class="mono">${a.cwd}</span>${a.model ? html` · 默认模型 <span class="mono">${a.model}</span>` : ''}</div>
              ${a.options && html`<div class="prov-sub">${a.options.filter((o) => o.category === 'model').flatMap((o) => (o.options || []).flatMap((x) => x.options || [x])).map((c) => c.name).join(' · ') || '无可选模型'}</div>`}
            </div>
          </div>
        </div>`)}
      </div>`}
    </section>
    <${AddProvider} />
    <${AddAgent} />
  <//>`;
}

function EnvSnippet({ lines }) {
  const text = lines.join('\n');
  return html`<div class="env-snippet"><pre class="mono">${text}</pre>
    <button class="btn btn-sm" onClick=${() => copyText(text)}><${Icon} name="copy" size=${14} />复制</button></div>`;
}

const envId = (name) => (name || 'provider').toUpperCase().replace(/[^A-Z0-9]+/g, '').slice(0, 20) || 'PROVIDER';

function AddProvider() {
  const [type, setType] = useState(PROVIDER_TYPES[1]);
  const [name, setName] = useState(type.name);
  const [url, setUrl] = useState(type.url);
  const pick = (t) => { setType(t); setName(t.name); setUrl(t.url); };
  const id = envId(name);
  const lines = [`PROVIDER_${id}_URL=${url}`, ...(type.key ? [`PROVIDER_${id}_KEY=\${${type.key}}`] : []), `PROVIDER_${id}_NAME=${name}`,
    ...(type.models ? [`PROVIDER_${id}_MODELS=${type.models}`] : [])];
  return html`<section aria-labelledby="h-add" class="card add-card">
    <div><h2 id="h-add" class="h2">添加服务商</h2><p class="sub">选好类型，把下面几行粘贴到 .env 并重启服务器。${type.key ? `密钥放在 shell 的 ${type.key} 里，.env 只引用它的名字。` : ''}</p></div>
    <div class="opt-grid">${PROVIDER_TYPES.map((t) => html`<button key=${t.id} class=${cx('opt', t.id === type.id && 'on')} aria-pressed=${t.id === type.id} onClick=${() => pick(t)}>
      <span style="display: flex; align-items: center; justify-content: space-between; font-size: 13.5px; font-weight: 500">${t.label}${t.id === type.id && html`<${Icon} name="check" style="color: var(--ac-tx)" />`}</span>
      <span style="font-size: 12px; color: var(--tx-3)">${t.sub}</span></button>`)}</div>
    <div class="two-col">
      <div class="f"><label for="pn">名称</label><input id="pn" class="inp" value=${name} onInput=${(e) => setName(e.target.value)} /><small>显示在模型选择器里。</small></div>
      <div class="f"><label for="pu">接口地址</label><input id="pu" class="inp mono" value=${url} onInput=${(e) => setUrl(e.target.value)} /><small>${type.hint}</small></div>
    </div>
    <${EnvSnippet} lines=${lines} />
  </section>`;
}

function AddAgent() {
  const [type, setType] = useState(AGENT_TYPES[0]);
  const lines = [`AGENT_${type.id.toUpperCase()}_COMMAND=${type.command}`, `AGENT_${type.id.toUpperCase()}_NAME=${type.name}`, `# AGENT_${type.id.toUpperCase()}_CWD=~/code`];
  return html`<section aria-labelledby="h-add-agent" class="card add-card">
    <div><h2 id="h-add-agent" class="h2">添加智能体</h2><p class="sub">任何支持 Agent Client Protocol 的智能体。它以你的身份运行，使用自己的登录状态，所以先在终端里登录一次。</p></div>
    <div class="opt-grid three">${AGENT_TYPES.map((t) => html`<button key=${t.id} class=${cx('opt', t.id === type.id && 'on')} aria-pressed=${t.id === type.id} onClick=${() => setType(t)}>
      <span style="display: flex; align-items: center; justify-content: space-between; font-size: 13.5px; font-weight: 500">${t.name}${t.id === type.id && html`<${Icon} name="check" style="color: var(--ac-tx)" />`}</span>
      <span style="font-size: 12px; color: var(--tx-3)">${t.sub}</span></button>`)}</div>
    <${EnvSnippet} lines=${lines} />
  </section>`;
}

const Switch = ({ on, label, onChange }) => html`<button class=${cx('sw', on && 'on')} role="switch" aria-checked=${on} aria-label=${label} onClick=${() => onChange(!on)}><span></span></button>`;

function Notifications() {
  const prefs = useStore((s) => s.chatPrefs);
  const webhook = useStore((s) => s.config?.webhook);
  const supported = 'Notification' in window;
  const [state, setState] = useState(supported ? Notification.permission : 'unsupported');
  const ask = async () => setState(await Notification.requestPermission());
  const rows = [['notifyWaiting', '智能体在等你', '权限请求或提问'], ['notifyFinish', '回复完成', '在你没看着的对话里'],
    ['notifyFail', '出现失败', '回复因错误停止']];
  return html`<${Page} title="通知" sub="当回复需要你、完成或失败，而你正看着别处时提醒你。">
    <section class="ssec" style="gap: 14px">
      <div class="notify-banner"><${Icon} name="notification" style="color: var(--tx-2)" /><div style="flex: 1"><div class="t">${state === 'granted' ? '浏览器通知已开启' : '浏览器通知已关闭'}</div>
        <div class="sub">${state === 'granted' ? '标签页在后台时，这个浏览器会显示通知。' : state === 'denied' ? '已被阻止。请在浏览器设置里允许这个站点的通知。' : state === 'unsupported' ? '这个浏览器无法显示通知。' : '允许后，你在其他标签页时也能收到回复提醒。'}</div></div>
        ${state === 'default' && html`<button class="btn" onClick=${ask}>允许</button>`}</div>
      <div role="table" aria-label="通知内容" class="notify-table">
        <div role="row" class="nrow head"><span role="columnheader">何时通知我</span><span role="columnheader">应用内</span><span role="columnheader">浏览器</span></div>
        ${rows.map(([key, title, sub]) => html`<div role="row" class="nrow" key=${key}>
          <span role="cell"><span class="t" style="display: block; font-size: 13.5px; font-weight: 500">${title}</span><span class="sub">${sub}</span></span>
          <span role="cell"><button class=${cx('cb', prefs[key] && prefs.inApp && 'on')} role="checkbox" aria-checked=${!!(prefs[key] && prefs.inApp)} aria-label=${`${title}：应用内`}
            onClick=${() => setChatPrefs(prefs[key] && prefs.inApp ? { inApp: false } : { [key]: true, inApp: true })}>${prefs[key] && prefs.inApp && html`<${Icon} name="check" />`}</button></span>
          <span role="cell"><button class=${cx('cb', prefs[key] && state === 'granted' && 'on')} role="checkbox" aria-checked=${!!(prefs[key] && state === 'granted')} aria-label=${`${title}：浏览器`}
            disabled=${state !== 'granted'} style=${state !== 'granted' ? 'opacity: .4' : ''} onClick=${() => setChatPrefs({ [key]: !prefs[key] })}>${prefs[key] && state === 'granted' && html`<${Icon} name="check" />`}</button></span>
        </div>`)}
      </div>
      <div class="srow"><div class="lab"><div class="t">发送到 Webhook</div><div class="sub">${webhook ? '已开启。回复完成、失败或等你时，服务器会推送到 NOTIFY_WEBHOOK，即使所有标签页都关了。' : '推送到 Slack、Teams、ntfy 或任意 URL，即使所有标签页都关了。在服务器的 .env 里设置 NOTIFY_WEBHOOK。'}</div></div>
        <span class=${cx('pill', webhook && 'ok')}>${webhook ? '开启' : '关闭'}</span></div>
    </section>
  <//>`;
}

function DefaultTarget() {
  const config = useStore((s) => s.config);
  const [value, setValue] = useState(defaultTarget());
  const all = targets(config);
  return html`<select class="sel" style="width: 280px" aria-label="新对话默认" value=${value} onChange=${(e) => { setValue(e.target.value); local.set('defaultTarget', e.target.value); store.set({ draftTarget: e.target.value }); toast('新对话将默认使用它。'); }}>
    ${all.map((t) => html`<option value=${t.value}>${t.kind === 'agent' ? `智能体 · ${t.name}` : `${t.model.provider_name} · ${t.name}`}</option>`)}</select>`;
}

const LENGTHS = [['', '自动'], ['512', '512 tokens'], ['1024', '1,024 tokens'], ['2048', '2,048 tokens'], ['4096', '4,096 tokens'], ['8192', '8,192 tokens'], ['16384', '16,384 tokens']];

function ChatSettings() {
  const prefs = useStore((s) => s.chatPrefs);
  const [draft, setDraft] = useState(prefs.instructions);
  return html`<${Page} title="对话" sub="这个浏览器里新对话的起始设置。每个对话都可以在自己的控制项里修改。">
    <section class="ssec" style="gap: 0">
      <div class="srow" style="border-top: 0; padding-top: 0"><div class="lab"><div class="t">新对话默认</div><div class="sub">首页默认使用的模型或智能体。</div></div><${DefaultTarget} /></div>
      <div class="srow" style="flex-direction: column; align-items: stretch; gap: 10px">
        <div><label for="di" class="t" style="font-size: 15px; font-weight: 600">默认指令</label><div class="sub">随每个新的模型对话发送。已有对话保留各自的指令，智能体有自己的指令。</div></div>
        <textarea id="di" class="inp" rows="4" style="height: auto; padding: 10px 12px; resize: vertical; line-height: 1.55" value=${draft} maxlength="4000"
          placeholder="用简体中文回答。除非我要求详细，否则回复简短些。" onInput=${(e) => setDraft(e.target.value)} onBlur=${() => setChatPrefs({ instructions: draft.trim() })}></textarea>
        <span class="meta" style="align-self: flex-end">${draft.length.toLocaleString('zh-CN')} / 4,000</span>
      </div>
      <div class="srow"><div class="lab"><div class="t">温度</div><div class="sub">越低越稳定可预测。</div></div>
        <select class="sel" style="width: 200px" aria-label="温度" value=${prefs.temperature == null ? '' : String(prefs.temperature)} onChange=${(e) => setChatPrefs({ temperature: e.target.value === '' ? null : +e.target.value })}>
          <option value="">模型默认</option>${['0', '0.3', '0.7', '1', '1.3'].map((t) => html`<option value=${t}>${t}</option>`)}</select></div>
      <div class="srow"><div class="lab"><div class="t">回复最大长度</div><div class="sub">除非回复被截断，否则保持自动。</div></div>
        <select class="sel" style="width: 200px" aria-label="回复最大长度" value=${prefs.maxTokens ? String(prefs.maxTokens) : ''} onChange=${(e) => setChatPrefs({ maxTokens: e.target.value ? +e.target.value : null })}>
          ${LENGTHS.map(([v, l]) => html`<option value=${v}>${l}</option>`)}</select></div>
      <div class="srow"><div class="lab"><div class="t">用 Enter 发送</div><div class="sub">${prefs.enterToSend ? 'Shift + Enter 换行。' : `${mod}Enter 发送，Enter 换行。`}</div></div>
        <${Switch} on=${prefs.enterToSend} label="用 Enter 发送" onChange=${(v) => setChatPrefs({ enterToSend: v })} /></div>
      <div class="srow"><div class="lab"><div class="t">启动页面</div><div class="sub">打开应用时显示什么。</div></div>
        <div class="seg" role="radiogroup" aria-label="启动页面">${[['new', '新对话'], ['last', '上次的对话']].map(([id, label]) => html`<button key=${id} role="radio"
          aria-checked=${prefs.startPage === id} class=${prefs.startPage === id ? 'on' : ''} onClick=${() => setChatPrefs({ startPage: id })}>${label}</button>`)}</div></div>
    </section>
    <section class="card add-card" aria-labelledby="h-reset">
      <div><h2 id="h-reset" class="h2">恢复默认</h2><p class="sub">清除这个浏览器记住的一切：外观、这些对话设置、语音、每个智能体上次用的模型、收藏和默认模型。你的对话和项目仍保存在服务器上。</p></div>
      <div><button class="btn btn-dq" onClick=${() => confirm({ title: '重置这个浏览器？', danger: true, action: '重置全部',
        body: '这个浏览器里的所有偏好都会恢复默认。对话和项目会保留。', onConfirm: () => { resetEverything(); setDraft(''); toast('已恢复默认。'); } })}>
        <${Icon} name="refresh" />恢复默认设置</button></div>
    </section>
  <//>`;
}

const LANGUAGES = [['', '跟随浏览器'], ['zh-CN', '中文（简体）'], ['en-US', '英语（美国）'], ['en-GB', '英语（英国）'], ['bn-BD', '孟加拉语'], ['hi-IN', '印地语'], ['es-ES', '西班牙语'],
  ['fr-FR', '法语'], ['de-DE', '德语'], ['it-IT', '意大利语'], ['pt-BR', '葡萄牙语（巴西）'], ['ar-SA', '阿拉伯语'], ['ja-JP', '日语'], ['fi-FI', '芬兰语']];

function Voice() {
  const prefs = useStore((s) => s.chatPrefs);
  const [list, setList] = useState(voices());
  useEffect(() => {
    if (!canSpeak) return undefined;
    const update = () => setList(voices());
    speechSynthesis.addEventListener?.('voiceschanged', update);
    return () => speechSynthesis.removeEventListener?.('voiceschanged', update);
  }, []);
  return html`<${Page} title="语音" sub="用说的代替打字、听回复，或在语音模式里免手交谈。全部在你的浏览器里运行，音频不会传到服务器。">
    <section class="ssec" style="gap: 0">
      <div class="srow" style="border-top: 0; padding-top: 0"><div class="lab"><div class="t">听写与语音模式</div><div class="sub">你说的话会先出现在输入框里。</div></div>
        <span class=${cx('pill', canDictate ? 'ok' : 'warn')}>${canDictate ? '浏览器支持' : '此浏览器不支持'}</span></div>
      <div class="srow"><div class="lab"><div class="t">语言</div><div class="sub">你说话用的语言。</div></div>
        <select class="sel" style="width: 220px" aria-label="语言" value=${prefs.voiceLang} onChange=${(e) => setChatPrefs({ voiceLang: e.target.value })}>
          ${LANGUAGES.map(([v, l]) => html`<option value=${v}>${l}</option>`)}</select></div>
      <div class="srow"><div class="lab"><div class="t">朗读回复</div><div class="sub">你正在看的对话里回复完成后自动朗读。</div></div>
        <${Switch} on=${prefs.autoRead} label="朗读回复" onChange=${(v) => setChatPrefs({ autoRead: v })} /></div>
      <div class="srow"><div class="lab"><div class="t">声音</div><div class="sub">${canSpeak ? '用于朗读和语音模式。' : '这个浏览器无法朗读。'}</div></div>
        <div style="display: flex; gap: 8px">
          <select class="sel" style="width: 240px" aria-label="声音" value=${prefs.voiceName} disabled=${!canSpeak} onChange=${(e) => setChatPrefs({ voiceName: e.target.value })}>
            <option value="">默认</option>${list.map((v) => html`<option value=${v.name}>${v.name} · ${v.lang}</option>`)}</select>
          <button class="btn" aria-label="试听" disabled=${!canSpeak} onClick=${() => speak('你好，回复朗读出来就是这个声音。')}><${Icon} name="play" size=${14} />试听</button>
        </div></div>
      <div class="srow"><div class="lab"><div class="t">语速</div><div class="sub">${prefs.rate.toFixed(1)}×</div></div>
        <input type="range" min="0.6" max="1.8" step="0.1" value=${prefs.rate} aria-label="朗读语速" style="width: 240px; accent-color: var(--ac)" onInput=${(e) => setChatPrefs({ rate: +e.target.value })} /></div>
    </section>
  <//>`;
}

function Workspaces() {
  const config = useStore((s) => s.config);
  const roots = config?.roots || [];
  return html`<${Page} title="工作区与 Git" sub="这台服务器共享给你和智能体的文件夹，来自 .env 里的 FILES_ROOTS。"
    action=${roots.length > 0 && html`<button class="btn" style="height: 36px" onClick=${() => navigate('#/files')}><${Icon} name="folder-open" />打开文件</button>`}>
    <section class="ssec" style="gap: 10px">
      <h2 class="h3">共享文件夹</h2>
      ${roots.length === 0 ? html`<div class="card empty-card">没有共享文件夹。在 .env 里设置 FILES_ROOTS（逗号分隔的路径）后重启。</div>`
        : html`<div class="card">${roots.map((r, i) => html`<div key=${r.path}>${i > 0 && html`<div class="hr"></div>`}<div class="prov-row">
          <span class="prov-logo" style="display: grid; place-items: center; background: var(--bg-active); color: var(--tx-2)"><${Icon} name="folder" /></span>
          <div style="flex: 1; min-width: 0"><div class="prov-name">${r.name}<span class=${cx('pill', r.exists ? 'ok' : 'warn')}>${r.exists ? '可用' : '缺失'}</span><span class="pill" style="color: var(--tx-3)">来自 .env</span></div>
            <div class="prov-sub mono">${r.path}</div></div>
          <button class="btn btn-g" disabled=${!r.exists} onClick=${() => navigate(`#/files?path=${encodeURIComponent(r.path)}`)}>浏览</button></div></div>`)}</div>`}
    </section>
    <section class="ssec" style="gap: 0">
      <div class="srow" style="border-top: 0"><div class="lab"><div class="t">智能体不超出这些文件夹</div><div class="sub">智能体对话只能在这些文件夹之一里打开，其文件请求也只在自己的文件夹内。</div></div><span class="pill ok">开启</span></div>
      <div class="srow"><div class="lab"><div class="t">Git 登录</div><div class="sub">推送、拉取和克隆使用服务器自己的 Git 登录。为每个仓库配置部署密钥，或在凭据助手中放一个机器人账号的令牌。</div></div>
        <span class="pill">服务器</span></div>
    </section>
    <${EnvSnippet} lines=${['FILES_ROOTS=~/code,~/notes']} />
  <//>`;
}

function Keyboard() {
  const rows = [[`${mod}N`, '新建对话'], [`${mod}K`, '搜索对话、操作和设置'], [`${mod}M`, '切换模型'], [`${mod}\\`, '折叠或展开侧边栏'],
    ['↵', '发送'], ['⇧↵', '换行'], ['Esc', '停止回复，或关闭最上层'], ['?', '显示快捷键']];
  return html`<${Page} title="键盘" sub="应用里全部的快捷键。">
    <section class="card" style="padding: 4px 16px">${rows.map(([k, d], i) => html`<div class="pr" key=${k} style=${i === 0 ? 'border-top: 0' : ''}>
      <span class="kbd" style="min-width: 52px; text-align: center">${k}</span><span>${d}</span></div>`)}</section>
  <//>`;
}

export async function refreshConfig() { await loadConfig(); }
