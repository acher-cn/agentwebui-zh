// Voice (Voice mode board, Settings › Voice, ChatMore dictation and read aloud): the browser's own speech
// recognition and speech synthesis. Nothing is sent to the server but the words; audio never leaves the browser.
import { html, useState, useEffect, useRef, store, useStore, cx, toast } from './lib.js';
import { Icon } from './icons.js';
import { stop as stopReply } from './actions.js';

const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
export const canDictate = !!Recognition;
export const canSpeak = 'speechSynthesis' in window;

const prefs = () => store.get().chatPrefs || {};
const language = () => prefs().voiceLang || navigator.language || 'zh-CN';

// Dictation into the message box: words appear as they are spoken; grey ones may still change.
export function useDictation(onText) {
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState('');
  const rec = useRef(null);
  const start = () => {
    if (!Recognition) return;
    const r = new Recognition();
    r.lang = language();
    r.continuous = true;
    r.interimResults = true;
    r.onresult = (e) => {
      let done = '', pending = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        if (e.results[i].isFinal) done += e.results[i][0].transcript;
        else pending += e.results[i][0].transcript;
      }
      if (done) onText(done.trim());
      setInterim(pending);
    };
    // Reset on error, not just on end: a blocked microphone may never fire onend,
    // which left the button stuck in its listening state with no way back.
    const reset = () => { if (rec.current === r) rec.current = null; setListening(false); setInterim(''); };
    r.onerror = (e) => {
      reset();
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') toast('麦克风已被阻止。请在浏览器地址栏允许使用后重试。');
      else if (e.error !== 'no-speech' && e.error !== 'aborted') toast(e.error === 'network' ? '听写已停止：网络连不上识别服务。' : '听写已停止，请再试一次。');
    };
    r.onend = reset;
    try { r.start(); rec.current = r; setListening(true); } catch { reset(); }
  };
  const stop = () => { const r = rec.current; rec.current = null; setListening(false); setInterim(''); r?.stop(); };
  useEffect(() => () => rec.current?.abort(), []);
  return { listening, interim, start, stop, toggle: () => (listening ? stop() : start()) };
}

// Markdown read as plain sentences: code is skipped, links read as their words.
export function speakable(text) {
  return String(text || '')
    .replace(/```[\s\S]*?```/g, '（代码省略）')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^#+\s*/gm, '')
    .replace(/[*_~>|]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function voices() {
  return canSpeak ? speechSynthesis.getVoices() : [];
}

let speaking = null;
export function speak(text, { onEnd, onWord } = {}) {
  if (!canSpeak) return;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(speakable(text));
  const chosen = voices().find((v) => v.name === prefs().voiceName);
  if (chosen) u.voice = chosen;
  u.lang = chosen?.lang || language();
  u.rate = prefs().rate || 1;
  u.onend = () => { if (speaking === u) speaking = null; onEnd?.(); };
  u.onerror = () => { if (speaking === u) speaking = null; onEnd?.(); };
  u.onboundary = (e) => onWord?.(e.charIndex);
  speaking = u;
  speechSynthesis.speak(u);
}
export function stopSpeaking() { if (canSpeak) speechSynthesis.cancel(); speaking = null; }
export const isSpeaking = () => !!speaking;

// Read aloud for one reply, with a progress line (ChatMore board, "Read aloud").
export function ReadAloud({ text, onClose }) {
  const [at, setAt] = useState(0);
  const plain = speakable(text);
  useEffect(() => { speak(text, { onEnd: onClose, onWord: setAt }); return () => stopSpeaking(); }, []);
  const pct = plain.length ? Math.min(100, (at / plain.length) * 100) : 0;
  return html`<div class="read-aloud" role="status">
    <button class="ib" aria-label="停止朗读" onClick=${() => { stopSpeaking(); onClose(); }}><span class="stop-sq"></span></button>
    <div class="ra-track"><span style=${`width: ${pct}%`}></span></div>
    <span class="meta">正在朗读</span>
  </div>`;
}

// Hands-free voice mode: listen → send → read the reply → listen.
export function VoiceMode({ onSend, target, onClose }) {
  const chat = useStore((s) => s.chat);
  const live = useStore((s) => (s.chat ? s.live[s.chat.id] : null));
  const [phase, setPhase] = useState('listening'); // listening | thinking | speaking | muted | blocked
  const [heard, setHeard] = useState('');
  const [said, setSaid] = useState('');
  const [captions, setCaptions] = useState(true);
  const rec = useRef(null);
  const lastSpoken = useRef(null);
  const phaseRef = useRef(phase);
  phaseRef.current = phase;

  const listen = () => {
    if (!Recognition) { setPhase('unsupported'); return; }
    rec.current?.abort();
    const r = new Recognition();
    r.lang = language();
    r.interimResults = true;
    r.continuous = false;
    let final = '';
    r.onresult = (e) => {
      let text = '';
      for (let i = 0; i < e.results.length; i++) {
        text += e.results[i][0].transcript;
        if (e.results[i].isFinal) final = text;
      }
      setHeard(text);
    };
    r.onerror = (e) => { if (e.error === 'not-allowed' || e.error === 'service-not-allowed') setPhase('blocked'); };
    r.onend = () => {
      rec.current = null;
      const text = final.trim();
      if (phaseRef.current !== 'listening') return;
      if (!text) { setTimeout(() => phaseRef.current === 'listening' && listen(), 250); return; }
      setPhase('thinking');
      setSaid('');
      onSend(text);
    };
    try { r.start(); rec.current = r; setHeard(''); } catch { /* already listening */ }
  };
  useEffect(() => {
    listen();
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); end(); } };
    window.addEventListener('keydown', onKey, true);
    return () => { window.removeEventListener('keydown', onKey, true); rec.current?.abort(); stopSpeaking(); };
  }, []);
  const end = () => { phaseRef.current = 'ended'; rec.current?.abort(); stopSpeaking(); onClose(); };
  // When a reply finishes, read it, then listen again.
  useEffect(() => {
    const reply = live?.lastReply;
    if (!reply || live.running || lastSpoken.current === reply.id) return;
    lastSpoken.current = reply.id;
    setSaid(reply.content || '');
    if (!reply.content) { setPhase('listening'); listen(); return; }
    setPhase('speaking');
    speak(reply.content, { onEnd: () => { if (phaseRef.current === 'speaking') { setPhase('listening'); listen(); } } });
  }, [live?.lastReply?.id, live?.running]);

  const interrupt = () => {
    stopSpeaking();
    if (live?.running && chat) stopReply(chat.id);
    setPhase('listening');
    listen();
  };
  const mute = () => {
    if (phase === 'muted') { setPhase('listening'); listen(); }
    else { rec.current?.abort(); stopSpeaking(); setPhase('muted'); }
  };
  const label = phase === 'listening' ? '正在聆听' : phase === 'thinking' ? '正在思考' : phase === 'speaking' ? '正在说话' : phase === 'muted' ? '麦克风已关' : phase === 'blocked' ? '麦克风被阻止' : '语音不可用';
  const hint = phase === 'listening' ? '正常说话，说完停顿一下。'
    : phase === 'thinking' ? '开口说话即可打断。'
    : phase === 'speaking' ? '点暂停按钮或开始说话即可打断。'
    : phase === 'muted' ? '点麦克风按钮继续说话。'
    : phase === 'blocked' ? '请在浏览器地址栏允许使用麦克风后重试。'
    : '这个浏览器无法识别语音，Chrome、Edge 和 Safari 可以。';
  return html`<div class="voice" role="dialog" aria-modal="true" aria-label="语音模式">
    <div class="voice-top">
      <span class="pill">${target || '语音'}</span>
      <span style="flex: 1"></span>
      <span class="voice-note hide-sm">音频不会保存 · 文字记录会存入这个对话</span>
    </div>
    <div class="voice-center">
      <div class=${cx('orb', phase === 'thinking' && 'dim', phase === 'speaking' && 'talk', (phase === 'muted' || phase === 'blocked') && 'off')} aria-hidden="true"></div>
      <div class="voice-state" aria-live="polite"><span>${label}</span><span class="sub">${hint}</span></div>
      ${phase === 'blocked' && html`<button class="btn" onClick=${() => { setPhase('listening'); listen(); }}>重试</button>`}
    </div>
    ${captions && html`<div class="voice-captions">
      ${said && html`<div class="said"><b>回复</b> — ${speakable(said).slice(0, 280)}${speakable(said).length > 280 ? '…' : ''}</div>`}
      ${heard && html`<div class="heard"><b>你</b> — ${heard}</div>`}
    </div>`}
    <div class="voice-controls">
      <button class=${cx('vb', phase === 'muted' && 'on')} aria-label=${phase === 'muted' ? '打开麦克风' : '静音麦克风'} onClick=${mute}><${Icon} name="mic" /></button>
      <button class=${cx('vb', captions && 'inv')} aria-label=${captions ? '隐藏字幕' : '显示字幕'} aria-pressed=${captions} onClick=${() => setCaptions(!captions)}><${Icon} name="file-text" /></button>
      <button class="vb" aria-label="打断" onClick=${interrupt}><${Icon} name="pause" /></button>
      <button class="vb end" aria-label="结束语音模式" onClick=${end}><${Icon} name="close" size=${20} /></button>
    </div>
  </div>`;
}
