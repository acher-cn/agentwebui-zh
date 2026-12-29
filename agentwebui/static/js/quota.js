// Account quota reported by an ACP agent: the compact agent-bar summary and its full breakdown in Context.
import { html, cx } from './lib.js';
import { Icon } from './icons.js';

const WINDOW_NAMES = { PT1H: '1 小时', PT5H: '5 小时', P1D: '24 小时', P7D: '7 天', P30D: '30 天' };

const metersOf = (quota) => (quota?.pools || []).flatMap((pool) =>
  (pool.meters || []).filter((meter) => Number.isFinite(meter.usedPercent)).map((meter) => ({ ...meter, pool })));

function amount(value) {
  if (!Number.isFinite(value)) return '';
  return Number.isInteger(value) ? String(value) : value.toFixed(1).replace(/\.0$/, '');
}

function leftPercent(meter) {
  return Math.max(0, Math.min(100, Math.round(100 - meter.usedPercent)));
}

function meterName(meter, short = false) {
  const raw = meter.label || WINDOW_NAMES[meter.window] || meter.meterId;
  return short ? raw.replace(/\s+limit$/i, '') : raw;
}

function detailName(pool, meter) {
  if (meter.label) return meter.label;
  if (meter.meterId === 'balance' && pool.label) return pool.label;
  return WINDOW_NAMES[meter.window] || pool.label || meter.meterId;
}

function resetTime(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('zh-CN', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

// A last-known meter whose window has reset since: its old numbers no longer say anything.
function hasReset(meter, stale) {
  return stale && !!meter.resetsAt && new Date(meter.resetsAt).getTime() <= Date.now();
}

function meterTone(meter) {
  if (meter.status === 'exceeded' || (Number.isFinite(meter.usedPercent) && meter.usedPercent >= 100)) return 'bad';
  if (meter.status === 'warning' || (Number.isFinite(meter.usedPercent) && meter.usedPercent >= 80)) return 'warn';
  return '';
}

function quotaTone(quota) {
  let tone = '';
  for (const meter of metersOf(quota)) {
    const next = meterTone(meter);
    if (next === 'bad') return next;
    if (next === 'warn') tone = next;
  }
  return tone;
}

function meterValue(meter, stale = false) {
  if (hasReset(meter, stale)) return '上次报告后已重置';
  if (Number.isFinite(meter.usedPercent)) {
    const reset = resetTime(meter.resetsAt);
    return `剩余 ${leftPercent(meter)}%${reset ? ` · ${reset} 重置` : ''}`;
  }
  if (Number.isFinite(meter.remaining)) {
    const value = `${amount(meter.remaining)}${meter.unit ? ` ${meter.unit}` : ''}`;
    return meter.status && meter.status !== 'ok' ? `${value} · ${meter.status}` : `剩余 ${value}`;
  }
  if (Number.isFinite(meter.used) && Number.isFinite(meter.limit)) {
    return `${amount(meter.used)} / ${amount(meter.limit)}${meter.unit ? ` ${meter.unit}` : ''}`;
  }
  return meter.status || '';
}

export function quotaSummary(quota, stale = false) {
  const meters = metersOf(quota);
  if (!meters.length) return '';
  const parts = meters.slice(0, 2).map((meter) => (
    `${meterName(meter, true)} ${hasReset(meter, stale) ? '已重置' : `剩余 ${leftPercent(meter)}%`}`));
  if (meters.length > 2) parts.push(`+${meters.length - 2}`);
  return `${stale ? '上次已知 · ' : ''}${parts.join(' · ')}`;
}

export function quotaTitle(quota, stale = false) {
  const parts = [];
  for (const pool of quota?.pools || []) {
    for (const meter of pool.meters || []) {
      if (hasReset(meter, stale)) { parts.push(`${detailName(pool, meter)}：上次报告后已重置`); continue; }
      const bits = [];
      if (Number.isFinite(meter.usedPercent)) {
        bits.push(`已用 ${Math.round(meter.usedPercent)}%`, `剩余 ${leftPercent(meter)}%`);
      } else if (Number.isFinite(meter.remaining)) {
        bits.push(`剩余 ${amount(meter.remaining)}${meter.unit ? ` ${meter.unit}` : ''}`);
      } else if (Number.isFinite(meter.used) && Number.isFinite(meter.limit)) {
        bits.push(`已用 ${amount(meter.used)} / ${amount(meter.limit)}${meter.unit ? ` ${meter.unit}` : ''}`);
      }
      const reset = resetTime(meter.resetsAt);
      if (reset) bits.push(`${reset} 重置`);
      if (meter.status && meter.status !== 'ok') bits.push(meter.status);
      if (bits.length) parts.push(`${detailName(pool, meter)}：${bits.join(' · ')}`);
    }
  }
  return parts.join(' · ');
}

export function QuotaSummary({ quota, stale = false }) {
  const summary = quotaSummary(quota, stale);
  if (!summary) return null;
  const title = quotaTitle(quota, stale);
  const tone = stale ? '' : quotaTone(quota);
  const label = stale ? '上次已知的账户额度' : '账户额度';
  return html`<span class=${cx('quota-summary', tone)} title=${`${label}：${title}`} aria-label=${`${label}：${title}`}>
    <${Icon} name="gauge" size=${13} />${summary}
  </span>`;
}

export function QuotaDetails({ quota, stale = false }) {
  const pools = (quota?.pools || []).filter((pool) => (pool.meters || []).some((meter) => meterValue(meter)));
  if (!pools.length) return null;
  return html`<div class="hr"></div>
    <div>
      <div class="cap" style="margin-bottom: 8px">${stale ? '账户额度 · 上次已知' : '账户额度'}</div>
      <div class="kv-list">
        ${pools.flatMap((pool) => (pool.meters || []).map((meter) => {
          const value = meterValue(meter, stale);
          if (!value) return null;
          const tone = stale ? '' : meterTone(meter);
          return html`<div key=${`${pool.poolId}:${meter.meterId}`}>
            <span>${detailName(pool, meter)}</span>
            <span class=${cx(tone && `quota-value ${tone}`)} title=${value}>${value}</span>
          </div>`;
        }))}
      </div>
      <p style="margin: 10px 0 0; font-size: 12px; color: var(--tx-3)">
        ${stale
          ? '这是智能体上次报告的数据，可能已经变化。重置时间为本地时间。'
          : '由智能体报告。重置时间为本地时间。'}
      </p>
    </div>`;
}
