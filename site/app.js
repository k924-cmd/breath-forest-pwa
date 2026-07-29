import {
  createId,
  handleConversationTurn,
  MockAIAdapter
} from './ai/conversation-runtime.mjs';
import { createDeepSeekAdapters } from './ai/deepseek-adapter.mjs';
import { fetchAIHealth, readAIConfig } from './ai/config.mjs';
import { runDueAutomations } from './ai/automation-engine.mjs';
import { createDQNAdapter } from './ai/dqn-adapter.mjs';
import {
  DEVICE_REGISTRY,
  getDeviceDefinition,
  migrateDeviceState
} from './ai/device-registry.mjs';

const initialDevices = DEVICE_REGISTRY.map(device => [
  device.id,
  device.name,
  device.room,
  device.icon,
  device.defaultOn
]);
const aiConfig = readAIConfig();
const deepSeekAdapters = aiConfig.enabled
  ? createDeepSeekAdapters({
      endpoint: aiConfig.endpoint,
      timeoutMs: aiConfig.timeoutMs,
      searchTimeoutMs: aiConfig.searchTimeoutMs
    })
  : null;

function loadStoredState() {
  try {
    const parsed = JSON.parse(localStorage.getItem('breathForestState') || '{}');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    localStorage.removeItem('breathForestState');
    return {};
  }
}

function normalizeSourceLinks(sourceLinks) {
  return (Array.isArray(sourceLinks) ? sourceLinks : [])
    .slice(0, 3)
    .map(source => {
      try {
        const url = new URL(source?.url);
        if (!['http:', 'https:'].includes(url.protocol)) return null;
        return {
          title: String(source?.title || url.hostname).trim().slice(0, 100),
          url: url.href
        };
      } catch {
        return null;
      }
    })
    .filter(source => source?.title);
}

function normalizeMessages(messages) {
  const source = Array.isArray(messages) && messages.length
    ? messages
    : [{ role: 'assistant', text: '你好，我是 Luna。现在空气很轻盈，适合好好呼吸。' }];
  return source.slice(-100).map((message, index) => ({
    messageId: message.messageId || createId('msg'),
    requestId: message.requestId || null,
    role: message.role || (message.who === 'user' ? 'user' : 'assistant'),
    text: String(message.text || '').slice(0, 500),
    createdAt: message.createdAt || new Date(Date.now() + index).toISOString(),
    status: message.status || 'complete',
    route: message.route || null,
    receiptId: message.receiptId || null,
    degraded: Boolean(message.degraded),
    sourceLinks: normalizeSourceLinks(message.sourceLinks)
  }));
}

const stored = loadStoredState();
const state = {
  tab: 'home',
  deviceView: stored.deviceView || 'list',
  devices: migrateDeviceState(stored.devices),
  messages: normalizeMessages(stored.messages),
  profile: stored.profile || { name: '林知夏', home: '我的家', city: '杭州', reminder: '开启', avatar: '' },
  logs: stored.logs || [
    { time: '10:00', type: 'ai', text: 'Luna 已完成一次空气状态检查。' },
    { time: '09:25', type: 'manual', text: '你手动调整了空气净化器。' }
  ],
  automations: Array.isArray(stored.automations) ? stored.automations : [],
  strategyMode: ['mock', 'replay_110'].includes(stored.strategyMode)
    ? stored.strategyMode
    : 'mock',
  airQuality: {
    pm25: 12,
    outdoorPm25: 12,
    kitchenPm25: 12,
    livingRoomPm25: 12,
    targetPm25: 4.15,
    ...(stored.airQuality || {})
  },
  tickReceipts: Array.isArray(stored.tickReceipts)
    ? stored.tickReceipts.slice(-100)
    : [],
  executionLedger: Array.isArray(stored.executionLedger)
    ? stored.executionLedger.slice(-100)
    : [],
  lastReceipt: stored.lastReceipt || null,
  lastAIMeta: stored.lastAIMeta || null,
  lastPrefixVariantId: stored.lastPrefixVariantId || null,
  serviceHealth: aiConfig.enabled
    ? {
        status: 'checking',
        proxyReachable: false,
        aiConfigured: false,
        searchConfigured: false
      }
    : {
        status: 'local',
        proxyReachable: false,
        aiConfigured: false,
        searchConfigured: false
      },
  isStreaming: false
};

const $ = (selector) => document.querySelector(selector);
const save = () => localStorage.setItem('breathForestState', JSON.stringify({
  devices: state.devices,
  messages: state.messages.slice(-100),
  logs: state.logs.slice(0, 100),
  automations: state.automations,
  strategyMode: state.strategyMode,
  airQuality: state.airQuality,
  tickReceipts: state.tickReceipts.slice(-100),
  executionLedger: state.executionLedger.slice(-100),
  lastReceipt: state.lastReceipt,
  lastAIMeta: state.lastAIMeta,
  lastPrefixVariantId: state.lastPrefixVariantId,
  deviceView: state.deviceView,
  profile: state.profile
}));

function icon(name) {
  const paths = {
    home: '<path d="m3 10 9-7 9 7v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/><path d="M9 21v-6h6v6"/>',
    devices: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
    list: '<path d="M9 6h11M9 12h11M9 18h11"/><path d="M4 6h.01M4 12h.01M4 18h.01"/>',
    chat: '<path d="M20 11a8 8 0 0 1-9 8l-6 3 2-6a8 8 0 1 1 13-5Z"/><path d="M9 11h.01M12 11h.01M15 11h.01"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1-4 3.7-6 8-6s7 2 8 6"/>',
    leaf: '<path d="M20 4C10 4 5 9 5 16c0 2 1 4 3 4 7 0 12-6 12-16Z"/><path d="M4 21c4-5 8-8 13-11"/>',
    wind: '<path d="M4 8h10a3 3 0 1 0-3-3"/><path d="M3 12h15a3 3 0 1 1-3 3"/><path d="M5 16h6"/>',
    window: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="M12 3v18M4 12h16"/>',
    drop: '<path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11Z"/>',
    spark: '<path d="m12 3 1.7 5.3L19 10l-5.3 1.7L12 17l-1.7-5.3L5 10l5.3-1.7Z"/>',
    filter: '<path d="M4 5h16l-6 7v5l-4 2v-7Z"/>', fan: '<path d="M12 4v16M4 12h16"/><circle cx="12" cy="12" r="3"/><path d="M12 9C9 5 6 6 6 9s3 3 6 3M15 12c4-3 5 0 3 3s-4 0-6-3M12 15c3 4 0 5-3 3s0-4 3-6"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
    arrow: '<path d="m9 18 6-6-6-6"/>'
  };
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">${paths[name] || paths.leaf}</svg>`;
}

function strategyModeLabel(mode = state.strategyMode) {
  return mode === 'replay_110' ? 'Replay 110 研究演示' : 'Mock 仿真';
}

function aiServiceLabel() {
  if (!aiConfig.enabled) return '本地 Mock';
  if (state.serviceHealth.status === 'checking') return '代理检查中';
  if (!state.serviceHealth.proxyReachable) return 'AI 代理不可达';
  if (!state.serviceHealth.aiConfigured) return 'AI 密钥未配置';
  return state.serviceHealth.searchConfigured
    ? 'AI 与搜索已配置'
    : 'AI 已配置 · 搜索未配置';
}

function devicePreview(id, type) {
  const assetId = getDeviceDefinition(id)?.legacyId || id;
  return `<span class="device-preview device-${assetId}">${icon(type)}</span>`;
}
function deviceCard([id, name, room, type]) {
  const device = state.devices[id];
  const definition = getDeviceDefinition(id);
  const isGrid = state.deviceView === 'grid';
  const integrated = definition?.integrationStatus === 'integrated';
  const blockedOpen = id === 'window' &&
    device.constraints.includes('always_closed') &&
    !device.on;
  return `<article class="device-card ${isGrid ? 'card-grid' : ''} ${integrated ? 'integrated' : 'not-integrated'}" data-card="${id}" data-device-detail="${id}" tabindex="0" aria-label="查看${name}详情">
    ${isGrid ? devicePreview(id, type) : ''}
    <span class="device-icon">${icon(type)}</span>
    <div class="device-copy"><strong>${name}</strong><small>${room} · ${device.on ? '已开启' : '已关闭'}</small></div>
    <span class="device-state ${integrated ? 'on' : ''}">${definition?.displayTag || '未接入'}</span>
    <label class="switch"><input data-device="${id}" type="checkbox" ${device.on ? 'checked' : ''} ${integrated && !blockedOpen ? '' : 'disabled'} aria-label="${name}开关"><i></i></label>
  </article>`;
}

function home() {
  const leafBits = [[24,-105,0,14,-18,2,30],[48,-150,70,-22,9,18,39],[74,-82,130,17,-12,35,28],[93,-126,180,-8,24,51,42],[36,-62,86,28,18,12,45],[62,-178,222,-18,-22,27,34],[12,-132,44,10,26,43,48],[82,-96,154,23,4,60,37]].map(([x, y, delay, turn, drift, pileX, pileY]) => `<i class="leaf-particle" style="--x:${x}px;--y:${y}px;--delay:${delay}ms;--turn:${turn}deg;--drift:${drift}px;--pile-x:${pileX}px;--pile-y:${pileY}px">${icon('leaf')}</i>`).join('');
  return `<section class="page home-page ${state.tab === 'home' ? 'active' : ''}">
    <header class="home-header"><div><span class="eyebrow">MY BREATHING SPACE</span><h1>${state.profile.home} <small>⌄</small></h1></div><button class="circle-btn" data-toast="已连接${state.profile.home}">＋</button></header>
    <section class="luna-stage"><div class="luna-copy"><span>☀ 26℃ · 晴朗</span><h2>欢迎回家</h2><p>舒适的空气，正在等你慢下来。</p></div><div class="luna-anchor"><button class="luna-walker" data-action="luna" aria-label="呼唤 Luna" aria-expanded="false"><span class="luna-bounce"><img class="luna-overlay" src="assets/luna-overlay-tight.webp" alt="Luna 呼吸精灵"></span></button></div><div class="luna-leaves" aria-hidden="true">${leafBits}</div><button class="luna-note" data-tab="chat"><b>Hi，我是 Luna</b><small>你的呼吸守护精灵</small>${icon('chat')}</button></section>
    <section class="air-card glass"><div class="air-score"><b>84</b><span>空气良好</span></div><div class="air-detail"><div><span>PM2.5</span><b>12 <small>μg/m³</small></b></div><div><span>CO₂</span><b>650 <small>ppm</small></b></div><div><span>湿度</span><b>60<small>%</small></b></div></div></section>
    <section class="quick-dock"><div class="dock-head"><b>快捷场景</b><button data-tab="devices">全部设备 ${icon('arrow')}</button></div><div class="scene-grid">
      <button data-scene="回家模式"><span>${icon('home')}</span><b>回家</b><small>空气焕新</small></button><button data-scene="深呼吸模式"><span>${icon('wind')}</span><b>深呼吸</b><small>新风舒缓</small></button><button data-scene="睡眠模式"><span>${icon('leaf')}</span><b>静享</b><small>夜间守护</small></button><button data-scene="低碳模式"><span>${icon('spark')}</span><b>低碳</b><small>节能运行</small></button>
    </div></section>
  </section>`;
}

function devices() {
  const viewLabel = state.deviceView === 'list' ? '切换为双列卡片' : '切换为单列列表';
  return `<section class="page devices-page ${state.tab === 'devices' ? 'active' : ''}">
    <header class="page-header"><div><span class="eyebrow">AIRCARE SYSTEM</span><h1>设备与环境</h1><p>3 台设备已接入首期联动</p></div><div class="header-actions"><button class="circle-btn view-toggle" data-action="device-view" aria-label="${viewLabel}" title="${viewLabel}">${icon(state.deviceView === 'list' ? 'devices' : 'list')}</button><button class="circle-btn" data-action="logs" aria-label="操作日志">${icon('clock')}</button></div></header>
    <section class="system-brief glass"><span class="brief-orb">${icon('leaf')}</span><div><b>Luna 正在值守</b><p>三设备已接入 · ${strategyModeLabel()}</p></div><button data-action="strategy-mode">${strategyModeLabel()} ${icon('arrow')}</button></section>
    <div class="device-list ${state.deviceView}">${initialDevices.map(deviceCard).join('')}</div>
    <section class="section-heading timeline-heading"><div><span class="eyebrow">ENVIRONMENT TIMELINE</span><h2>环境时间轴</h2></div><span>今天</span></section>
    <section class="environment-card glass"><div class="chart-top"><b>PM2.5 趋势</b><span>平均 12 μg/m³</span></div><svg viewBox="0 0 340 112" aria-label="PM2.5 趋势图"><defs><linearGradient id="airFill" x1="0" x2="0" y1="0" y2="1"><stop stop-color="#9fcbb6" stop-opacity=".56"/><stop offset="1" stop-color="#9fcbb6" stop-opacity="0"/></linearGradient></defs><path class="gridline" d="M0 25H340M0 58H340M0 91H340"/><path class="area" d="M0 80C25 66 43 83 70 62s42 8 70-12 46 24 69 8 48-10 70-26 37 12 61-5v85H0Z"/><path class="line" d="M0 80C25 66 43 83 70 62s42 8 70-12 46 24 69 8 48-10 70-26 37 12 61-5"/></svg><div class="chart-times"><span>08:00</span><span>12:00</span><span>16:00</span><span>现在</span></div></section>
    <div class="event-stream"><article><i></i><div><b>10:00 · 空气净化器状态检查</b><p>客厅 PM2.5 保持良好</p></div></article><article><i></i><div><b>09:25 · 窗户状态检查</b><p>当前由 Luna 仿真托管</p></div></article></div>
  </section>`;
}

function chat() {
  return `<section class="page chat-page ${state.tab === 'chat' ? 'active' : ''}">
    <header class="chat-header"><img src="assets/luna-hero.webp" alt="Luna"><div><span class="eyebrow">LUNA · BREATH COMPANION</span><h1>和 Luna 聊聊</h1><p>${aiServiceLabel()} · ${strategyModeLabel()}</p></div><button class="circle-btn">${icon('more')}</button></header>
    <div class="messages"></div>
    <div class="prompt-row"><button class="prompt">我两小时后吃火锅</button><button class="prompt">现在空气怎么样</button><button class="prompt">窗户一直保持关闭</button></div>
    <form id="chat-form" class="composer glass"><input id="chat-input" maxlength="500" autocomplete="off" placeholder="告诉 Luna 你的需求…" ${state.isStreaming ? 'disabled' : ''}><button type="submit" ${state.isStreaming ? 'disabled' : ''}>${icon('arrow')}</button></form>
  </section>`;
}

function profile() {
  const avatar = state.profile.avatar ? `<img src="${state.profile.avatar}" alt="${state.profile.name}">` : icon('leaf');
  return `<section class="page profile-page ${state.tab === 'profile' ? 'active' : ''}"><header class="page-header"><div><span class="eyebrow">MY FOREST</span><h1>我的森林</h1><p>每一次呼吸，都在滋养一片绿意</p></div></header><section class="profile-hero glass"><span class="profile-mark">${avatar}</span><div><b>${state.profile.name}</b><p>${state.profile.home} · 已连续守护 28 天</p></div><button data-action="profile">编辑资料 ${icon('arrow')}</button></section><section class="achievement"><span class="eyebrow">THIS MONTH</span><h2>你的呼吸成就</h2><div><article><b>2.4</b><span>度节省能量</span></article><article><b>5.8</b><span>kg 碳减排</span></article><article><b>28</b><span>天空气守护</span></article></div></section><section class="setting-list glass"><button data-action="home-detail">${icon('home')} ${state.profile.home} ${icon('arrow')}</button><button data-action="notice-detail">${icon('chat')} 通知提醒 · ${state.profile.reminder} ${icon('arrow')}</button><button data-action="energy-detail">${icon('leaf')} 我的能量树 ${icon('arrow')}</button><button data-action="about-detail">${icon('more')} 关于呼吸森林 ${icon('arrow')}</button></section></section>`;
}

function tabs() { const items = [['home', 'home', '首页'], ['devices', 'devices', '设备'], ['chat', 'chat', 'AI 对话'], ['profile', 'user', '我的']]; return `<nav class="tabs">${items.map(([id, glyph, label]) => `<button class="tab ${state.tab === id ? 'active' : ''}" data-tab="${id}">${icon(glyph)}<span>${label}</span></button>`).join('')}</nav>`; }
function logsModal() { return `<div class="modal"><section class="log-sheet"><header><div><span class="eyebrow">ACTIVITY HISTORY</span><h2>操作日志</h2></div><button data-action="close">×</button></header><div class="log-list">${state.logs.map(log => `<article><i class="${log.type}"></i><div><span>${log.time} · ${log.type === 'ai' ? 'Luna 自动托管' : '手动操作'}</span><b>${log.text}</b></div></article>`).join('')}</div></section></div>`; }
function profileModal() { const avatar = state.profile.avatar ? `<img src="${state.profile.avatar}" alt="头像">` : icon('user'); return `<div class="modal"><form class="profile-sheet" id="profile-form" data-avatar="${state.profile.avatar || ''}"><header><div><span class="eyebrow">PERSONAL SPACE</span><h2>编辑资料</h2></div><button type="button" data-action="close">×</button></header><label class="avatar-picker"><span id="avatar-preview">${avatar}</span><b>更换头像</b><input id="avatar-input" type="file" accept="image/*"></label><label>昵称<input name="name" value="${state.profile.name}" maxlength="12"></label><label>家庭名称<input name="home" value="${state.profile.home}" maxlength="16"></label><label>所在城市<input name="city" value="${state.profile.city}" maxlength="16"></label><label>空气提醒<select name="reminder"><option ${state.profile.reminder === '开启' ? 'selected' : ''}>开启</option><option ${state.profile.reminder === '关闭' ? 'selected' : ''}>关闭</option></select></label><button class="save-profile" type="submit">保存资料</button></form></div>`; }
function detailModal(kind) { const data = { home: ['家庭空间', state.profile.home, '窗户、抽油烟机和空气净化器已接入首期仿真联动，其余设备暂未接入。'], notice: ['通知提醒', '空气提醒已' + state.profile.reminder, '当空气指标接近舒适边界、设备异常或场景完成时，Luna 会向你发送提醒。'], energy: ['我的能量树', '本月成长 28 天', '累计节省 2.4 度电，减少 5.8 kg 碳排放。每一次低碳选择都会成为新的树叶。'], about: ['关于呼吸森林', 'Luna · BF-R1000', '呼吸森林将室内空气、舒适体验与低碳生活连接在一起。愿每一次呼吸，都能更轻盈。'] }[kind]; return `<div class="modal"><section class="detail-sheet"><button data-action="close">×</button><span>${icon(kind === 'energy' ? 'leaf' : kind === 'notice' ? 'chat' : kind === 'home' ? 'home' : 'spark')}</span><h2>${data[0]}</h2><b>${data[1]}</b><p>${data[2]}</p></section></div>`; }
function deviceControlModeLabel(controlMode) {
  if (controlMode === 'manual_override') return '手动接管';
  if (controlMode === 'ai') return 'Luna 托管';
  return '不可控制';
}
function deviceAutomationSummary(deviceId) {
  const related = state.automations.filter(automation =>
    ['scheduled', 'active'].includes(automation.status) &&
    automation.managedDevices?.includes(deviceId)
  );
  if (!related.length) return '暂无任务';
  const activeCount = related.filter(automation => automation.status === 'active').length;
  const scheduledCount = related.length - activeCount;
  return [
    activeCount ? `${activeCount} 个运行中` : '',
    scheduledCount ? `${scheduledCount} 个待执行` : ''
  ].filter(Boolean).join(' · ');
}
function deviceDetailModal(deviceId) {
  const definition = getDeviceDefinition(deviceId);
  const device = state.devices[deviceId];
  if (!definition || !device) return '';
  const integrated = definition.integrationStatus === 'integrated';
  const alwaysClosed = device.constraints.includes('always_closed');
  const constraintLabel = alwaysClosed ? '窗户始终关闭' : '无硬约束';
  const statusLabel = integrated ? (device.on ? '已开启' : '已关闭') : '等待接入';
  const description = integrated
    ? '已接入首期三设备仿真联动，规则引擎会优先执行用户硬约束和手动接管。'
    : '该设备保留在首期界面中，但尚未接入控制策略，当前不能由 Luna 或用户远程操作。';
  const windowOpenBlocked = deviceId === 'window' && alwaysClosed && !device.on;
  return `<div class="modal device-detail-modal">
    <section class="device-detail-sheet" role="dialog" aria-modal="true" aria-labelledby="device-detail-title">
      <header>
        <span class="device-detail-icon">${icon(definition.icon)}</span>
        <div>
          <span class="eyebrow">${definition.room.toUpperCase()} DEVICE</span>
          <h2 id="device-detail-title">${definition.name}</h2>
          <span class="connection-pill ${integrated ? 'connected' : ''}">${definition.displayTag}</span>
        </div>
        <button data-device-modal-close aria-label="关闭设备详情">×</button>
      </header>
      <p class="device-detail-copy">${description}</p>
      <div class="device-detail-grid">
        <article><span>设备状态</span><b>${statusLabel}</b></article>
        <article><span>控制方式</span><b>${deviceControlModeLabel(device.controlMode)}</b></article>
        <article><span>策略模式</span><b>${integrated ? strategyModeLabel() : '未绑定'}</b></article>
        <article><span>关联任务</span><b>${integrated ? deviceAutomationSummary(deviceId) : '无'}</b></article>
      </div>
      <section class="device-constraint-panel">
        <div><span>规则与约束</span><b>${deviceId === 'window' ? constraintLabel : integrated ? '遵循用户接管优先' : '设备未接入'}</b></div>
        ${alwaysClosed ? '<span class="constraint-chip">硬约束生效中</span>' : ''}
      </section>
      ${integrated ? `<div class="device-detail-actions">
        <button data-device-action="toggle-power" data-device-id="${deviceId}" ${windowOpenBlocked ? 'disabled' : ''}>${device.on ? '关闭设备' : '开启设备'}</button>
        <button data-device-action="toggle-control" data-device-id="${deviceId}" class="secondary">${device.controlMode === 'manual_override' ? '恢复 Luna 托管' : '手动接管'}</button>
        ${deviceId === 'window' ? `<button data-device-action="toggle-always-closed" data-device-id="${deviceId}" class="${alwaysClosed ? 'warning' : 'secondary'}">${alwaysClosed ? '取消始终关闭' : '设为始终关闭'}</button>` : ''}
      </div>` : '<div class="device-unavailable-note">首期仅接入智能窗户、抽油烟机和空气净化器。</div>'}
    </section>
  </div>`;
}
function renderMessages() {
  const container = $('.messages');
  if (!container) return;
  const fragment = document.createDocumentFragment();
  for (const message of state.messages) {
    const bubble = document.createElement('div');
    bubble.className = `bubble ${message.role === 'user' ? 'user' : ''}${message.degraded ? ' degraded' : ''}`;
    bubble.textContent = message.text;
    bubble.dataset.messageId = message.messageId;
    fragment.append(bubble);
    const sourceLinks = createSourceLinksElement(message.sourceLinks);
    if (sourceLinks) fragment.append(sourceLinks);
  }
  container.replaceChildren(fragment);
}
function createSourceLinksElement(sourceLinks) {
  const normalized = normalizeSourceLinks(sourceLinks);
  if (!normalized.length) return null;
  const container = document.createElement('div');
  container.className = 'source-links';
  for (const source of normalized) {
    const link = document.createElement('a');
    link.href = source.url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = source.title;
    container.append(link);
  }
  return container;
}
function render() {
  $('#app').innerHTML = `<main class="app ${state.tab === 'home' ? 'home-mode' : ''} ${state.tab === 'chat' ? 'chat-mode' : ''}">${home()}${devices()}${chat()}${profile()}</main>${tabs()}<div id="toast" class="toast"></div><div id="modal-root"></div><div id="effect-root"></div>`;
  renderMessages();
  bind();
  if (activeDeviceDetailId) openDeviceDetail(activeDeviceDetailId);
  if (state.tab === 'chat') requestAnimationFrame(() => scrollChat(true));
}
function toast(text) { const el = $('#toast'); el.textContent = text; el.classList.add('show'); setTimeout(() => el.classList.remove('show'), 2200); }
function addLog(type, text) { state.logs.unshift({ time: new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false }), type, text }); save(); }
function scrollChat(force = false) { const messages = $('.messages'); if (!messages) return; const distance = messages.scrollHeight - messages.scrollTop - messages.clientHeight; if (force || distance < 80) messages.scrollTop = messages.scrollHeight; }
function updateDeviceCard(id) { const card = document.querySelector(`[data-card="${id}"]`); const d = state.devices[id]; const definition = getDeviceDefinition(id); if (!card || !d) return; card.querySelector('.device-copy small').textContent = `${definition.room} · ${d.on ? '已开启' : '已关闭'}`; }
let activeDeviceDetailId = null;
function openDeviceDetail(deviceId) {
  const root = $('#modal-root');
  if (!root || !getDeviceDefinition(deviceId)) return;
  activeDeviceDetailId = deviceId;
  root.innerHTML = deviceDetailModal(deviceId);
  root.querySelector('[data-device-modal-close]')?.addEventListener('click', () => {
    activeDeviceDetailId = null;
    root.innerHTML = '';
  });
  root.querySelector('.device-detail-modal')?.addEventListener('click', event => {
    if (event.target === event.currentTarget) {
      activeDeviceDetailId = null;
      root.innerHTML = '';
    }
  });
  root.querySelectorAll('[data-device-action]').forEach(button => {
    button.addEventListener('click', () => {
      applyDeviceDetailAction(button.dataset.deviceId, button.dataset.deviceAction);
    });
  });
}
function refreshDeviceDetail(deviceId, message) {
  save();
  render();
  toast(message);
}
function applyDeviceDetailAction(deviceId, action) {
  const definition = getDeviceDefinition(deviceId);
  const device = state.devices[deviceId];
  if (!definition?.enabled || !device) return;

  if (action === 'toggle-power') {
    if (
      deviceId === 'window' &&
      !device.on &&
      device.constraints.includes('always_closed')
    ) {
      toast('请先取消“始终关闭”硬约束');
      return;
    }
    device.on = !device.on;
    device.controlMode = 'manual_override';
    addLog('manual', `${device.on ? '开启' : '关闭'}了${definition.name}，并切换为手动接管`);
    refreshDeviceDetail(deviceId, `${definition.name}已${device.on ? '开启' : '关闭'} · 手动接管`);
    return;
  }

  if (action === 'toggle-control') {
    device.controlMode = device.controlMode === 'manual_override'
      ? 'ai'
      : 'manual_override';
    const restored = device.controlMode === 'ai';
    addLog(
      restored ? 'ai' : 'manual',
      `${definition.name}已${restored ? '恢复 Luna 托管' : '切换为手动接管'}`
    );
    refreshDeviceDetail(
      deviceId,
      restored ? '已恢复 Luna 托管' : '已切换为手动接管'
    );
    return;
  }

  if (action === 'toggle-always-closed' && deviceId === 'window') {
    const hasConstraint = device.constraints.includes('always_closed');
    if (hasConstraint) {
      device.constraints = device.constraints.filter(value => value !== 'always_closed');
      addLog('manual', '已取消窗户“始终关闭”硬约束');
      refreshDeviceDetail(deviceId, '已取消“始终关闭”');
    } else {
      device.constraints = [...new Set([...device.constraints, 'always_closed'])];
      device.on = false;
      addLog('manual', '窗户“始终关闭”硬约束已生效，窗户已关闭');
      refreshDeviceDetail(deviceId, '硬约束已生效 · 后续策略禁止开窗');
    }
  }
}
function streamReply(response) {
  return new Promise(resolve => {
    const messages = $('.messages');
    const bubble = document.createElement('div');
    bubble.className = `bubble streaming${response.degraded ? ' degraded' : ''}`;
    bubble.textContent = 'Luna 正在思考';
    messages.append(bubble);
    scrollChat(true);
    let i = 0;
    const timer = setInterval(() => {
      bubble.textContent = response.message.slice(0, i += 1);
      scrollChat(true);
      if (i >= response.message.length) {
        clearInterval(timer);
        bubble.classList.remove('streaming');
        const message = {
          messageId: createId('msg'),
          requestId: response.requestId,
          role: 'assistant',
          text: response.message,
          createdAt: new Date().toISOString(),
          status: 'complete',
          route: response.route,
          receiptId: response.receiptId,
          degraded: response.degraded,
          sourceLinks: normalizeSourceLinks(response.sourceLinks)
        };
        bubble.dataset.messageId = message.messageId;
        state.messages.push(message);
        const sourceLinks = createSourceLinksElement(message.sourceLinks);
        if (sourceLinks) messages.append(sourceLinks);
        state.isStreaming = false;
        save();
        $('#chat-input')?.removeAttribute('disabled');
        $('#chat-form button')?.removeAttribute('disabled');
        resolve();
      }
    }, 20);
  });
}
function showSceneEffect(scene) { const styles = { '回家模式': ['home', '回家模式已开启', '空气焕新，欢迎回家'], '深呼吸模式': ['breathe', '深呼吸模式已开启', '跟着 Luna，慢慢深呼吸'], '睡眠模式': ['sleep', '静享睡眠已开启', '柔和空气，安静陪伴'], '低碳模式': ['eco', '低碳模式已开启', '以更少能耗，守护更好空气'] }; const [kind, title, copy] = styles[scene] || ['home', '场景已开启', 'Luna 正在为你调整']; $('#effect-root').innerHTML = `<div class="scene-effect ${kind}"><div><span>${icon(kind === 'sleep' ? 'leaf' : kind === 'eco' ? 'spark' : kind === 'breathe' ? 'wind' : 'home')}</span><b>${title}</b><small>${copy}</small></div></div>`; setTimeout(() => { $('#effect-root').innerHTML = ''; }, 1700); }
async function sendMessage(text) {
  const normalizedText = String(text || '').trim().slice(0, 500);
  if (state.isStreaming || !normalizedText) return;
  const requestId = createId('req');
  state.messages.push({
    messageId: createId('msg'),
    requestId,
    role: 'user',
    text: normalizedText,
    createdAt: new Date().toISOString(),
    status: 'complete',
    route: null,
    receiptId: null,
    degraded: false
  });
  state.isStreaming = true;
  save();
  render();

  try {
    const turn = await handleConversationTurn({
      text: normalizedText,
      requestId,
      currentState: {
        devices: state.devices,
        automations: state.automations,
        executionLedger: state.executionLedger,
        strategyMode: state.strategyMode
      },
      adapter: deepSeekAdapters?.intent || MockAIAdapter,
      replyAdapter: deepSeekAdapters?.reply || null,
      airQuality: state.airQuality,
      replyContext: {
        previousPrefixVariantId: state.lastPrefixVariantId
      }
    });
    state.devices = turn.statePatch.devices;
    state.automations = turn.statePatch.automations;
    state.executionLedger = turn.statePatch.executionLedger;
    state.lastReceipt = turn.receipt;
    state.lastAIMeta = turn.meta;
    state.lastPrefixVariantId =
      turn.response.presentation?.prefixVariantId || state.lastPrefixVariantId;
    if (turn.intent.route === 'device_control') {
      addLog('ai', turn.response.message);
    }
    save();
    render();
    await new Promise(resolve => setTimeout(resolve, 180));
    await streamReply(turn.response);
    await runAutomationCycle();
  } catch {
    await streamReply({
      requestId,
      receiptId: null,
      route: 'unknown',
      message: '本地对话处理暂时出现问题，请稍后再试。',
      degraded: true
    });
  }
}
function bind() {
  document.querySelectorAll('[data-tab]').forEach(button => button.onclick = () => { state.tab = button.dataset.tab; render(); });
  document.querySelectorAll('[data-device]').forEach(input => input.onchange = () => {
    const id = input.dataset.device;
    const definition = getDeviceDefinition(id);
    if (!definition?.enabled) return;
    if (
      id === 'window' &&
      input.checked &&
      state.devices[id].constraints.includes('always_closed')
    ) {
      input.checked = false;
      toast('请先在设备详情中取消“始终关闭”');
      return;
    }
    state.devices[id].on = input.checked;
    state.devices[id].controlMode = 'manual_override';
    addLog('manual', `${input.checked ? '开启' : '关闭'}了${definition.name}`);
    updateDeviceCard(id);
    toast('设备已切换为手动控制');
  });
  document.querySelectorAll('[data-device-detail]').forEach(card => {
    const open = event => {
      if (event.target.closest('.switch')) return;
      openDeviceDetail(card.dataset.deviceDetail);
    };
    card.onclick = open;
    card.onkeydown = event => {
      if (['Enter', ' '].includes(event.key)) {
        event.preventDefault();
        open(event);
      }
    };
  });
  document.querySelectorAll('[data-scene]').forEach(button => button.onclick = () => { addLog('ai', `执行${button.dataset.scene}`); showSceneEffect(button.dataset.scene); });
  document.querySelectorAll('[data-action="device-view"]').forEach(button => button.onclick = () => { state.deviceView = state.deviceView === 'list' ? 'grid' : 'list'; save(); render(); });
  document.querySelectorAll('[data-action="strategy-mode"]').forEach(button => button.onclick = () => {
    state.strategyMode = state.strategyMode === 'mock' ? 'replay_110' : 'mock';
    save();
    render();
    toast(`新建任务将使用${strategyModeLabel()}`);
  });
  document.querySelectorAll('[data-action="logs"]').forEach(button => button.onclick = () => { activeDeviceDetailId = null; $('#modal-root').innerHTML = logsModal(); bind(); });
  document.querySelectorAll('[data-action="close"]').forEach(button => button.onclick = () => { activeDeviceDetailId = null; $('#modal-root').innerHTML = ''; });
  document.querySelectorAll('[data-action="profile"]').forEach(button => button.onclick = () => { activeDeviceDetailId = null; $('#modal-root').innerHTML = profileModal(); bind(); });
  [['home-detail','home'],['notice-detail','notice'],['energy-detail','energy'],['about-detail','about']].forEach(([action, kind]) => document.querySelectorAll(`[data-action="${action}"]`).forEach(button => button.onclick = () => { activeDeviceDetailId = null; $('#modal-root').innerHTML = detailModal(kind); bind(); }));
  $('#avatar-input')?.addEventListener('change', event => { const file = event.target.files?.[0]; if (!file) return; const reader = new FileReader(); reader.onload = () => { const image = new Image(); image.onload = () => { const canvas = document.createElement('canvas'); canvas.width = canvas.height = 180; const side = Math.min(image.width, image.height); canvas.getContext('2d').drawImage(image, (image.width-side)/2, (image.height-side)/2, side, side, 0, 0, 180, 180); const avatar = canvas.toDataURL('image/jpeg', .82); $('#profile-form').dataset.avatar = avatar; $('#avatar-preview').innerHTML = `<img src="${avatar}" alt="新头像">`; }; image.src = reader.result; }; reader.readAsDataURL(file); });
  $('#profile-form')?.addEventListener('submit', event => { event.preventDefault(); const form = event.currentTarget; state.profile = { name: form.elements.name.value.trim() || '林知夏', home: form.elements.home.value.trim() || '我的家', city: form.elements.city.value.trim() || '杭州', reminder: form.elements.reminder.value, avatar: form.dataset.avatar || state.profile.avatar || '' }; save(); $('#modal-root').innerHTML = ''; render(); toast('资料已保存'); });
  document.querySelectorAll('[data-action="luna"]').forEach(button => button.onclick = () => { const anchor = button.closest('.luna-anchor'); const leaves = anchor.nextElementSibling; const isOut = button.classList.toggle('is-out'); anchor.classList.toggle('is-out', isOut); button.setAttribute('aria-expanded', String(isOut)); const motion = button.querySelector('.luna-bounce'); clearTimeout(button._lunaTimer); clearTimeout(button._leafTimer); motion.classList.remove('luna-jump'); if (isOut) { leaves.classList.remove('fade-out'); leaves.classList.add('is-active'); button._lunaTimer = setTimeout(() => { motion.classList.add('luna-jump'); }, 700); toast('Luna 走出来和你打招呼'); } else { leaves.classList.add('fade-out'); button._leafTimer = setTimeout(() => { leaves.classList.remove('is-active', 'fade-out'); }, 460); toast('Luna 回到森林角落继续守护'); } });
  document.querySelectorAll('.prompt').forEach(button => button.onclick = () => sendMessage(button.textContent));
  $('#chat-form')?.addEventListener('submit', event => { event.preventDefault(); const input = $('#chat-input'); if (input.value.trim()) sendMessage(input.value.trim()); });
  document.querySelectorAll('[data-toast]').forEach(button => button.onclick = () => toast(button.dataset.toast));
}

let replayDataPromise = null;
let automationCycleRunning = false;

async function loadReplay110() {
  if (!replayDataPromise) {
    replayDataPromise = fetch('./data/replay-110.json', { cache: 'force-cache' })
      .then(response => {
        if (!response.ok) throw new Error('REPLAY_110_LOAD_FAILED');
        return response.json();
      });
  }
  return replayDataPromise;
}

async function getAutomationAdapter(mode) {
  const replayData = mode === 'replay_110' ? await loadReplay110() : null;
  return createDQNAdapter({ mode, replayData });
}

async function runAutomationCycle() {
  if (automationCycleRunning || state.isStreaming) return;
  automationCycleRunning = true;
  try {
    const result = await runDueAutomations({
      automations: state.automations,
      devices: state.devices,
      sensors: state.airQuality,
      adapterFactory: getAutomationAdapter,
      now: new Date()
    });
    state.devices = result.devices;
    state.automations = result.automations;
    if (result.tickReceipts.length) {
      state.tickReceipts.push(...result.tickReceipts);
      state.tickReceipts = state.tickReceipts.slice(-100);
      const latest = result.tickReceipts.at(-1);
      const changedNames = latest.deviceResults
        .filter(item => item.outcome === 'applied')
        .map(item => getDeviceDefinition(item.deviceId)?.name)
        .filter(Boolean);
      state.logs.unshift({
        time: new Date(latest.at).toLocaleTimeString('zh-CN', {
          hour: '2-digit',
          minute: '2-digit',
          hour12: false
        }),
        type: 'ai',
        text: `${strategyModeLabel(latest.strategyMode)}完成控制 Tick${
          changedNames.length ? `：调整${changedNames.join('、')}` : '：设备状态保持不变'
        }`
      });
      save();
      render();
    }
  } catch (error) {
    state.logs.unshift({
      time: new Date().toLocaleTimeString('zh-CN', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: false
      }),
      type: 'ai',
      text: `自动控制 Tick 暂停：${error?.code || error?.message || 'UNKNOWN_ERROR'}`
    });
    save();
  } finally {
    automationCycleRunning = false;
  }
}

async function refreshServiceHealth() {
  if (!aiConfig.enabled) return;
  state.serviceHealth = await fetchAIHealth({
    healthEndpoint: aiConfig.healthEndpoint
  });
  if (!state.isStreaming) render();
}

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    const isLocalDevelopment = ['localhost', '127.0.0.1', '::1'].includes(location.hostname);
    if (isLocalDevelopment) {
      navigator.serviceWorker.getRegistrations()
        .then(registrations => Promise.all(registrations.map(registration => registration.unregister())));
      return;
    }
    navigator.serviceWorker.register('./sw.js');
  });
}
render();
void refreshServiceHealth();
void runAutomationCycle();
setInterval(() => void runAutomationCycle(), 60_000);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') void runAutomationCycle();
});
