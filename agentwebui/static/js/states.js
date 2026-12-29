// App states (System states board): not found, page error, offline banner, loading, and sign in.
import { html, useState, store, useStore, api, copyText } from './lib.js';

const brandName = () => document.title || 'AgentWebUI';
import { Icon } from './icons.js';
import { BrandLogo } from './brand.js';
import { newChat, openPalette } from './actions.js';

export function SystemState({ kind, detail }) {
  if (kind === 'missing') {
    return html`<div class="state-center">
      <span class="mono" style="font-size: 13px; color: var(--tx-3)">404</span>
      <div class="big">这个对话不存在</div>
      <div class="sub">它可能已被删除，或链接有误。</div>
      <div style="display: flex; gap: 8px"><button class="btn btn-p" onClick=${() => newChat()}>新建对话</button><button class="btn" onClick=${openPalette}>搜索对话</button></div>
    </div>`;
  }
  return html`<div class="state-center">
    <span class="ico" style="width: 44px; height: 44px; border-radius: 12px; background: var(--bad-soft); color: var(--bad)"><${Icon} name="error" size=${20} /></span>
    <div class="big">页面出错了</div>
    <div class="sub">你的对话安然无恙，刷新页面重试。</div>
    <div style="display: flex; gap: 8px"><button class="btn btn-p" onClick=${() => location.reload()}>刷新</button>
      ${detail && html`<button class="btn" onClick=${() => copyText(String(detail))}>复制错误详情</button>`}</div>
  </div>`;
}

export function OfflineBanner() {
  const offline = useStore((s) => s.offline);
  if (!offline) return null;
  return html`<div role="status" class="banner warn"><${Icon} name="offline" /><span>你已离线，或服务器已停止。恢复响应后才能发送。</span></div>`;
}

export function Loading() {
  return html`<div class="boot" aria-busy="true"><div class="skeleton" style="max-width: 760px; width: 100%">
    <span style="align-self: flex-end; height: 36px; width: 46%; border-radius: 16px"></span>
    <span></span><span></span><span style="width: 60%"></span><span style="height: 80px; border-radius: 10px"></span>
  </div></div>`;
}

export function SignIn() {
  const emailRequired = useStore((s) => s.emailRequired);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api('/api/login', { method: 'POST', body: emailRequired ? { email, password } : { password } });
      store.set({ signedIn: true });
      window.dispatchEvent(new Event('awl:signed-in'));
    } catch (err) {
      setError(err.status !== 401 ? err.message
        : emailRequired ? '邮箱或密码不对，请使用控制台为这台服务器显示的邮箱和密码。'
          : '密码不对，它是服务器 .env 文件里设置的 PASSWORD。');
    } finally { setBusy(false); }
  };
  return html`<div class="signin">
    <main class="signin-main">
      <div class="signin-brand"><${BrandLogo} size=${26} /><span>${brandName()}</span></div>
      <div class="signin-center">
        <div class="signin-form">
          <div><h1>欢迎回来</h1><p>登录你的 ${brandName()} 服务器。</p></div>
          <form onSubmit=${submit} style="display: flex; flex-direction: column; gap: 14px">
            ${emailRequired && html`<div class="f"><label for="em">邮箱</label>
              <input id="em" class=${error ? 'inp err' : 'inp'} type="email" autocomplete="username" value=${email}
                onInput=${(e) => setEmail(e.target.value)} autofocus aria-invalid=${!!error} /></div>`}
            <div class="f"><label for="pw">密码</label>
              <input id="pw" class=${error ? 'inp err' : 'inp'} type="password" autocomplete="current-password" value=${password}
                onInput=${(e) => setPassword(e.target.value)} autofocus=${!emailRequired} aria-invalid=${!!error} aria-describedby=${error ? 'pw-err' : undefined} />
              ${error && html`<small id="pw-err" role="alert" style="color: var(--bad)">${error}</small>`}</div>
            <button class="btn btn-p btn-lg" type="submit" disabled=${busy || !password || (emailRequired && !email)} style="margin-top: 4px">${busy ? '登录中…' : '登录'}</button>
          </form>
          <p style="margin: 0; text-align: center; font-size: 13px; color: var(--tx-3)">${emailRequired
            ? '忘了？控制台会显示这台服务器的邮箱和密码。'
            : '忘了？服务器管理员可以在 .env 里修改 PASSWORD。'}</p>
        </div>
      </div>
      <div class="signin-foot"><span>${location.host}</span><span style="margin-left: auto">自托管 · 对话只保存在这台服务器上</span></div>
    </main>
    <aside class="brandside" aria-hidden="true">
      <div class="preview">
        <div class="pv-side"><div style="display: flex; align-items: center; gap: 6px"><${BrandLogo} size=${14} /><span class="ln" style="width: 60px"></span></div>
          <span class="ln" style="width: 80%; margin-top: 14px"></span><span style="height: 22px; border-radius: 6px; background: var(--bg-active)"></span>
          <span class="ln faint" style="width: 70%"></span><span class="ln faint" style="width: 85%"></span><span class="ln faint" style="width: 60%"></span></div>
        <div class="pv-main"><span style="align-self: flex-end; height: 30px; width: 46%; border-radius: 14px; background: var(--bg-active)"></span>
          <span class="ln" style="width: 82%; height: 8px"></span><span class="ln" style="width: 74%; height: 8px"></span><span class="ln" style="width: 60%; height: 8px"></span>
          <span style="height: 96px; width: 88%; border-radius: 10px; background: var(--bg-side); border: 1px solid var(--line)"></span>
          <span class="pv-comp"><span></span></span></div>
      </div>
      <div style="position: relative; max-width: 440px">
        <div style="font-size: 26px; font-weight: 600; letter-spacing: -0.03em; line-height: 1.2">你用的所有模型，都在你自己的地方。</div>
        <div class="brand-points">
          <span><${Icon} name="model" />云端与本地模型并排使用</span>
          <span><${Icon} name="agent" />Claude Code、Codex、Hermes 等智能体在同一个对话里</span>
          <span><${Icon} name="locked" />运行在你自己的机器上，一个 .env 文件即可配置</span>
        </div>
      </div>
    </aside>
  </div>`;
}
