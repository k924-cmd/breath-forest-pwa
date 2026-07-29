import {
  INTEGRATED_DEVICE_IDS,
  INTENTS,
  RECEIPT_STATUSES,
  ROUTES,
  SCHEMA_VERSION,
  STRATEGY_MODES
} from './contracts.mjs';
import {
  getDeviceDefinition,
  getIntegratedDeviceNames,
  isIntegratedDevice,
  migrateDeviceState
} from './device-registry.mjs';

const TIMEZONE = 'Asia/Shanghai';
const ROUTE_SET = new Set(ROUTES);
const INTENT_SET = new Set(INTENTS);
const RECEIPT_STATUS_SET = new Set(RECEIPT_STATUSES);
const STRATEGY_MODE_SET = new Set(STRATEGY_MODES);
const DEVICE_SET = new Set(INTEGRATED_DEVICE_IDS);

const DEVICE_PATTERNS = [
  ['window', /窗户|智能窗|开窗|关窗/],
  ['range_hood', /抽油烟机|油烟机|油烟净化/],
  ['air_purifier', /空气净化器|净化器/]
];

const UNSUPPORTED_DEVICE_PATTERNS = [
  ['fresh_air', /新风系统|新风机|新风/],
  ['humidifier', /加湿器/],
  ['circulation_fan', /循环扇/],
  ['co2_purifier', /CO₂净化|CO2净化|二氧化碳净化/i]
];

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

export function createId(prefix) {
  const id = globalThis.crypto?.randomUUID?.() ||
    `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
  return `${prefix}_${id}`;
}

function parseStoredNumber(text) {
  if (/^\d+$/.test(text)) return Number(text);
  const digits = {
    零: 0,
    一: 1,
    二: 2,
    两: 2,
    三: 3,
    四: 4,
    五: 5,
    六: 6,
    七: 7,
    八: 8,
    九: 9
  };
  if (text === '十') return 10;
  if (text.includes('十')) {
    const [left, right] = text.split('十');
    return (left ? digits[left] : 1) * 10 + (right ? digits[right] : 0);
  }
  return digits[text] ?? null;
}

function formatShanghaiDateTime(now, hour, minute = 0) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(now);
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00+08:00`;
}

function parseSchedule(text, now, controlRequest) {
  const relative = text.match(/([零一二两三四五六七八九十\d]+)\s*(小时|分钟)后/);
  if (relative) {
    const amount = parseStoredNumber(relative[1]);
    const offsetMinutes = relative[2] === '小时' ? amount * 60 : amount;
    return {
      type: 'relative',
      originalText: relative[0],
      offsetMinutes,
      executeAt: new Date(now.getTime() + offsetMinutes * 60_000).toISOString(),
      timezone: TIMEZONE
    };
  }

  const tonight = text.match(/今晚\s*([零一二两三四五六七八九十\d]+)\s*点/);
  if (tonight) {
    const parsedHour = parseStoredNumber(tonight[1]);
    const hour = parsedHour < 12 ? parsedHour + 12 : parsedHour;
    return {
      type: 'absolute',
      originalText: tonight[0],
      offsetMinutes: null,
      executeAt: formatShanghaiDateTime(now, hour),
      timezone: TIMEZONE
    };
  }

  return {
    type: controlRequest ? 'immediate' : 'none',
    originalText: null,
    offsetMinutes: null,
    executeAt: controlRequest ? now.toISOString() : null,
    timezone: TIMEZONE
  };
}

function parseDuration(text) {
  const match = text.match(/(?:运行|持续)\s*([零一二两三四五六七八九十\d]+)\s*分钟/);
  return match ? parseStoredNumber(match[1]) : null;
}

function extractDevices(text) {
  const devices = DEVICE_PATTERNS
    .filter(([, pattern]) => pattern.test(text))
    .map(([deviceId]) => deviceId);
  const unsupportedDevices = UNSUPPORTED_DEVICE_PATTERNS
    .filter(([, pattern]) => pattern.test(text))
    .map(([deviceId]) => deviceId);

  if (/三台设备|全部设备|所有设备/.test(text)) {
    return {
      devices: [...INTEGRATED_DEVICE_IDS],
      unsupportedDevices
    };
  }

  return {
    devices: [...new Set(devices)],
    unsupportedDevices: [...new Set(unsupportedDevices)]
  };
}

function baseIntent(requestId, overrides = {}) {
  return {
    schemaVersion: SCHEMA_VERSION,
    requestId,
    route: 'unknown',
    intent: 'unknown',
    confidence: 0.5,
    entities: {
      devices: [],
      unsupportedDevices: [],
      scene: null,
      location: null,
      power: null,
      query: null
    },
    schedule: {
      type: 'none',
      originalText: null,
      offsetMinutes: null,
      executeAt: null,
      timezone: TIMEZONE
    },
    lifecycle: {
      mode: 'not_applicable',
      durationMinutes: null
    },
    constraints: [],
    needsClarification: false,
    clarificationQuestion: null,
    warnings: [],
    ...overrides
  };
}

function makeClarification(requestId, text, route = 'unknown', devices = []) {
  return baseIntent(requestId, {
    route,
    intent: 'clarify',
    confidence: 0.45,
    entities: {
      devices,
      unsupportedDevices: [],
      scene: null,
      location: null,
      power: null,
      query: text
    },
    schedule: {
      type: route === 'device_control' ? 'immediate' : 'none',
      originalText: null,
      offsetMinutes: null,
      executeAt: route === 'device_control' ? new Date().toISOString() : null,
      timezone: TIMEZONE
    },
    lifecycle: {
      mode: route === 'device_control' ? 'one_shot' : 'not_applicable',
      durationMinutes: null
    },
    needsClarification: true,
    clarificationQuestion: route === 'device_control'
      ? '你希望先停止自动守护，还是同时关闭三台设备？请分开告诉我。'
      : '你希望我调整哪项空气状态或哪台设备呢？'
  });
}

function hasComplexTime(text) {
  return /(?:小时|分钟)后|今晚|明天|运行|持续/.test(text);
}

export function routeLocally(request, now = new Date()) {
  const text = request.text;
  const extracted = extractDevices(text);
  const immediateSchedule = parseSchedule(text, now, true);
  const oneShot = { mode: 'one_shot', durationMinutes: null };

  if (/停止.*(?:并|然后).*(?:关闭|关掉)/.test(text)) {
    const intent = makeClarification(
      request.requestId,
      text,
      'device_control',
      extracted.devices.length ? extracted.devices : [...INTEGRATED_DEVICE_IDS]
    );
    intent.schedule = immediateSchedule;
    return intent;
  }

  if (/停止(?:空气)?守护|停止自动控制|结束(?:空气)?守护/.test(text)) {
    return baseIntent(request.requestId, {
      route: 'device_control',
      intent: 'stop_automation',
      confidence: 0.99,
      entities: { ...baseIntent(request.requestId).entities, ...extracted },
      schedule: immediateSchedule,
      lifecycle: oneShot
    });
  }

  if (/暂停(?:自动控制|空气守护|守护)/.test(text)) {
    return baseIntent(request.requestId, {
      route: 'device_control',
      intent: 'pause_automation',
      confidence: 0.99,
      entities: { ...baseIntent(request.requestId).entities, ...extracted },
      schedule: immediateSchedule,
      lifecycle: oneShot
    });
  }

  if (/继续(?:空气)?守护|恢复自动控制/.test(text)) {
    return baseIntent(request.requestId, {
      route: 'device_control',
      intent: 'resume_automation',
      confidence: 0.98,
      entities: { ...baseIntent(request.requestId).entities, ...extracted },
      schedule: immediateSchedule,
      lifecycle: oneShot
    });
  }

  if (/(?:我自己|手动)(?:来)?控制|交给我控制/.test(text) && extracted.devices.length) {
    return baseIntent(request.requestId, {
      route: 'device_control',
      intent: 'set_manual_override',
      confidence: 0.99,
      entities: { ...baseIntent(request.requestId).entities, ...extracted },
      schedule: immediateSchedule,
      lifecycle: {
        mode: 'until_user_intervention',
        durationMinutes: null
      }
    });
  }

  if (/恢复.*(?:AI|ai).*(?:托管|智控)|交还.*(?:AI|ai)/.test(text) && extracted.devices.length) {
    return baseIntent(request.requestId, {
      route: 'device_control',
      intent: 'restore_ai_control',
      confidence: 0.99,
      entities: { ...baseIntent(request.requestId).entities, ...extracted },
      schedule: immediateSchedule,
      lifecycle: oneShot
    });
  }

  if (/取消|解除|移除/.test(text) && /始终关闭|一直关闭|保持关闭/.test(text) && extracted.devices.includes('window')) {
    return baseIntent(request.requestId, {
      route: 'device_control',
      intent: 'clear_hard_constraint',
      confidence: 0.99,
      entities: { ...baseIntent(request.requestId).entities, ...extracted },
      schedule: immediateSchedule,
      lifecycle: oneShot,
      constraints: [{
        type: 'always_closed',
        deviceId: 'window',
        value: false,
        source: 'user'
      }]
    });
  }

  if (/始终关闭|一直(?:保持)?关闭|永远不要开|不允许开/.test(text) && extracted.devices.includes('window')) {
    return baseIntent(request.requestId, {
      route: 'device_control',
      intent: 'set_hard_constraint',
      confidence: 0.99,
      entities: { ...baseIntent(request.requestId).entities, ...extracted },
      schedule: immediateSchedule,
      lifecycle: {
        mode: 'until_user_intervention',
        durationMinutes: null
      },
      constraints: [{
        type: 'always_closed',
        deviceId: 'window',
        value: true,
        source: 'user'
      }]
    });
  }

  if (/什么状态|状态怎么样|设备状态/.test(text)) {
    return baseIntent(request.requestId, {
      route: 'device_status',
      intent: 'get_device_status',
      confidence: 0.98,
      entities: {
        ...baseIntent(request.requestId).entities,
        devices: extracted.devices.length ? extracted.devices : [...INTEGRATED_DEVICE_IDS]
      }
    });
  }

  if (/空气怎么样|空气质量|PM2\.?5|细颗粒物/.test(text)) {
    return baseIntent(request.requestId, {
      route: 'air_quality',
      intent: 'get_air_quality',
      confidence: 0.98,
      entities: {
        ...baseIntent(request.requestId).entities,
        query: text
      }
    });
  }

  const power = /打开|开启|启动/.test(text)
    ? 'on'
    : /关闭|关掉/.test(text)
      ? 'off'
      : null;
  if (
    power &&
    (extracted.devices.length || extracted.unsupportedDevices.length) &&
    !hasComplexTime(text)
  ) {
    return baseIntent(request.requestId, {
      route: 'device_control',
      intent: 'set_device_power',
      confidence: 0.98,
      entities: {
        ...baseIntent(request.requestId).entities,
        ...extracted,
        power
      },
      schedule: immediateSchedule,
      lifecycle: oneShot
    });
  }

  if (parseHighRisk(text)) {
    return baseIntent(request.requestId, {
      route: 'high_risk_general',
      intent: 'high_risk_question',
      confidence: 0.94,
      entities: {
        ...baseIntent(request.requestId).entities,
        query: text
      }
    });
  }

  if (parseSearch(text)) {
    return baseIntent(request.requestId, {
      route: 'realtime_search',
      intent: 'search_question',
      confidence: 0.95,
      entities: {
        ...baseIntent(request.requestId).entities,
        query: text
      }
    });
  }

  if (/弄一下空气|调一下空气|空气舒服点|刚才|之前那个|按那个来|照旧/.test(text)) {
    return null;
  }

  if (!/火锅|做饭|烹饪|炒菜/.test(text) && !hasComplexTime(text)) {
    return baseIntent(request.requestId, {
      route: 'general_chat',
      intent: 'general_question',
      confidence: 0.9,
      entities: {
        ...baseIntent(request.requestId).entities,
        query: text
      }
    });
  }

  return null;
}

function parseHighRisk(text) {
  return /胸口|胸痛|心脏病|诊断|药物|律师|违法|法律|抵债|股票|基金|投资|全部积蓄|贷款/.test(text);
}

function parseSearch(text) {
  return /最新|新闻|天气|价格|政策|比赛|查一下|搜索/.test(text);
}

async function mockParse(request, now = new Date()) {
  const localIntent = routeLocally(request, now);
  if (localIntent) return localIntent;

  const text = request.text;
  const extracted = extractDevices(text);
  const power = /打开|开启|启动/.test(text)
    ? 'on'
    : /关闭|关掉/.test(text)
      ? 'off'
      : null;
  const durationMinutes = parseDuration(text);

  if (/火锅|做饭|烹饪|炒菜/.test(text)) {
    const schedule = parseSchedule(text, now, true);
    const windowClosed = /不要开窗|别开窗|窗户.*关闭/.test(text);
    return baseIntent(request.requestId, {
      route: 'device_control',
      intent: 'start_cooking_protection',
      confidence: 0.96,
      entities: {
        devices: [...INTEGRATED_DEVICE_IDS],
        unsupportedDevices: extracted.unsupportedDevices,
        scene: /火锅/.test(text) ? 'hotpot' : 'cooking',
        location: 'kitchen',
        power: null,
        query: null
      },
      schedule,
      lifecycle: {
        mode: durationMinutes ? 'explicit_duration' : 'until_user_intervention',
        durationMinutes
      },
      constraints: windowClosed ? [{
        type: 'always_closed',
        deviceId: 'window',
        value: true,
        source: 'user'
      }] : []
    });
  }

  if (
    power &&
    (extracted.devices.length || extracted.unsupportedDevices.length)
  ) {
    return baseIntent(request.requestId, {
      route: 'device_control',
      intent: 'set_device_power',
      confidence: 0.94,
      entities: {
        ...baseIntent(request.requestId).entities,
        ...extracted,
        power
      },
      schedule: parseSchedule(text, now, true),
      lifecycle: {
        mode: durationMinutes ? 'explicit_duration' : 'one_shot',
        durationMinutes
      }
    });
  }

  if (parseHighRisk(text)) {
    return baseIntent(request.requestId, {
      route: 'high_risk_general',
      intent: 'high_risk_question',
      confidence: 0.92,
      entities: {
        ...baseIntent(request.requestId).entities,
        query: text
      }
    });
  }

  if (parseSearch(text)) {
    return baseIntent(request.requestId, {
      route: 'realtime_search',
      intent: 'search_question',
      confidence: 0.93,
      entities: {
        ...baseIntent(request.requestId).entities,
        query: text
      }
    });
  }

  if (/弄一下空气|调一下空气|空气舒服点/.test(text)) {
    return makeClarification(request.requestId, text);
  }

  if (/刚才|之前那个|按那个来|照旧/.test(text)) {
    return makeClarification(request.requestId, text);
  }

  return baseIntent(request.requestId, {
    route: 'general_chat',
    intent: 'general_question',
    confidence: 0.88,
    entities: {
      ...baseIntent(request.requestId).entities,
      query: text
    }
  });
}

export const MockAIAdapter = Object.freeze({
  name: 'mock-ai-v1',
  parse: mockParse
});

export function validateConversationRequest(request) {
  const errors = [];
  if (request?.schemaVersion !== SCHEMA_VERSION) errors.push('schemaVersion');
  if (!/^req_[A-Za-z0-9_-]{8,64}$/.test(request?.requestId || '')) errors.push('requestId');
  if (typeof request?.text !== 'string' || !request.text.trim() || request.text.length > 500) errors.push('text');
  if (!request?.sentAt || Number.isNaN(Date.parse(request.sentAt))) errors.push('sentAt');
  if (request?.timezone !== TIMEZONE) errors.push('timezone');
  return { valid: errors.length === 0, errors };
}

export function validateIntentEnvelope(intent) {
  const errors = [];
  if (intent?.schemaVersion !== SCHEMA_VERSION) errors.push('schemaVersion');
  if (!/^req_[A-Za-z0-9_-]{8,64}$/.test(intent?.requestId || '')) errors.push('requestId');
  if (!ROUTE_SET.has(intent?.route)) errors.push('route');
  if (!INTENT_SET.has(intent?.intent)) errors.push('intent');
  if (typeof intent?.confidence !== 'number' || intent.confidence < 0 || intent.confidence > 1) errors.push('confidence');
  if (!Array.isArray(intent?.entities?.devices) || intent.entities.devices.some(id => !DEVICE_SET.has(id))) errors.push('entities.devices');
  if (!Array.isArray(intent?.entities?.unsupportedDevices)) errors.push('entities.unsupportedDevices');
  if (!['immediate', 'relative', 'absolute', 'none'].includes(intent?.schedule?.type)) errors.push('schedule.type');
  if (intent?.schedule?.type === 'relative' && (!Number.isInteger(intent.schedule.offsetMinutes) || !intent.schedule.executeAt)) errors.push('schedule.relative');
  if (intent?.schedule?.type === 'absolute' && !intent.schedule.executeAt) errors.push('schedule.absolute');
  if (!['until_user_intervention', 'explicit_duration', 'one_shot', 'not_applicable'].includes(intent?.lifecycle?.mode)) errors.push('lifecycle.mode');
  if (intent?.lifecycle?.mode === 'explicit_duration' && (!Number.isInteger(intent.lifecycle.durationMinutes) || intent.lifecycle.durationMinutes < 1)) errors.push('lifecycle.durationMinutes');
  if (intent?.lifecycle?.mode !== 'explicit_duration' && intent?.lifecycle?.durationMinutes !== null) errors.push('lifecycle.unexpectedDuration');
  if (!Array.isArray(intent?.constraints)) errors.push('constraints');
  if (typeof intent?.needsClarification !== 'boolean') errors.push('needsClarification');
  if (intent?.needsClarification && !intent?.clarificationQuestion) errors.push('clarificationQuestion');
  if (!intent?.needsClarification && intent?.clarificationQuestion !== null) errors.push('unexpectedClarificationQuestion');
  return { valid: errors.length === 0, errors };
}

export function validateAssistantResponse(response) {
  const errors = [];
  if (response?.schemaVersion !== SCHEMA_VERSION) errors.push('schemaVersion');
  if (!/^req_[A-Za-z0-9_-]{8,64}$/.test(response?.requestId || '')) errors.push('requestId');
  if (response?.receiptId !== null && !/^rcpt_[A-Za-z0-9_-]{8,64}$/.test(response?.receiptId || '')) errors.push('receiptId');
  if (!ROUTE_SET.has(response?.route)) errors.push('route');
  if (typeof response?.message !== 'string' || !response.message.trim() || response.message.length > 500) errors.push('message');
  if (!['warm', 'concise', 'cautious'].includes(response?.presentation?.tone)) errors.push('presentation.tone');
  if (!Array.isArray(response?.sourceLinks) || response.sourceLinks.length > 3) errors.push('sourceLinks');
  if (Array.isArray(response?.sourceLinks)) {
    for (const source of response.sourceLinks) {
      if (
        typeof source?.title !== 'string' ||
        !source.title.trim() ||
        source.title.length > 100
      ) {
        errors.push('sourceLinks.title');
      }
      try {
        const url = new URL(source?.url);
        if (!['http:', 'https:'].includes(url.protocol)) errors.push('sourceLinks.url');
      } catch {
        errors.push('sourceLinks.url');
      }
    }
  }
  if (typeof response?.degraded !== 'boolean') errors.push('degraded');
  return { valid: errors.length === 0, errors };
}

function baseReceipt(requestId) {
  return {
    schemaVersion: SCHEMA_VERSION,
    receiptId: createId('rcpt'),
    requestId,
    automationId: null,
    status: 'no_action',
    strategyMode: 'not_applicable',
    strategyVersion: null,
    messageCode: 'NO_ACTION',
    schedule: {
      activateAt: null,
      timezone: TIMEZONE
    },
    deviceResults: [],
    constraintsApplied: [],
    error: null
  };
}

function findAutomation(automations) {
  return [...automations].reverse().find(item =>
    ['scheduled', 'active', 'paused'].includes(item.status)
  ) || null;
}

function applyDevicePower(intent, devices, receipt) {
  if (intent.entities.unsupportedDevices.length) {
    receipt.status = 'blocked';
    receipt.messageCode = 'DEVICE_NOT_INTEGRATED';
    return;
  }

  for (const deviceId of intent.entities.devices) {
    const device = devices[deviceId];
    const requestedState = intent.entities.power;
    let outcome = 'applied';
    let appliedState = requestedState;
    let reasonCode = 'USER_DEVICE_COMMAND';

    if (!isIntegratedDevice(deviceId) || !device) {
      outcome = 'not_integrated';
      appliedState = 'unknown';
      reasonCode = 'DEVICE_NOT_INTEGRATED';
    } else if (
      deviceId === 'window' &&
      requestedState === 'on' &&
      device.constraints.includes('always_closed')
    ) {
      outcome = 'blocked_constraint';
      appliedState = device.on ? 'on' : 'off';
      reasonCode = 'WINDOW_ALWAYS_CLOSED';
    } else {
      device.on = requestedState === 'on';
    }

    receipt.deviceResults.push({
      deviceId,
      requestedState,
      appliedState,
      outcome,
      reasonCode
    });
  }

  const appliedCount = receipt.deviceResults.filter(result => result.outcome === 'applied').length;
  receipt.status = appliedCount === receipt.deviceResults.length ? 'applied' :
    appliedCount ? 'partially_applied' : 'blocked';
  receipt.messageCode = receipt.status === 'applied'
    ? 'DEVICE_COMMAND_APPLIED'
    : 'DEVICE_COMMAND_PARTIALLY_APPLIED';
}

function applyConstraint(intent, devices, receipt, enabled) {
  const constraint = intent.constraints[0];
  const device = constraint ? devices[constraint.deviceId] : null;
  if (!constraint || !device) {
    receipt.status = 'failed';
    receipt.messageCode = 'CONSTRAINT_INVALID';
    receipt.error = {
      code: 'CONSTRAINT_INVALID',
      retryable: false,
      detail: '约束缺少有效设备。'
    };
    return;
  }

  if (enabled) {
    if (!device.constraints.includes(constraint.type)) {
      device.constraints.push(constraint.type);
    }
    if (constraint.type === 'always_closed' && device.on) {
      device.on = false;
      receipt.deviceResults.push({
        deviceId: constraint.deviceId,
        requestedState: 'off',
        appliedState: 'off',
        outcome: 'applied',
        reasonCode: 'HARD_CONSTRAINT_APPLIED'
      });
    }
    receipt.constraintsApplied.push(`${constraint.deviceId}_${constraint.type}`);
    receipt.messageCode = 'HARD_CONSTRAINT_SET';
  } else {
    device.constraints = device.constraints.filter(item => item !== constraint.type);
    receipt.messageCode = 'HARD_CONSTRAINT_CLEARED';
  }
  receipt.status = 'applied';
}

function applyControlMode(intent, devices, receipt, controlMode) {
  for (const deviceId of intent.entities.devices) {
    const device = devices[deviceId];
    if (!device || !isIntegratedDevice(deviceId)) continue;
    device.controlMode = controlMode;
    receipt.deviceResults.push({
      deviceId,
      requestedState: 'unchanged',
      appliedState: device.on ? 'on' : 'off',
      outcome: 'applied',
      reasonCode: controlMode === 'ai' ? 'AI_CONTROL_RESTORED' : 'MANUAL_OVERRIDE_SET'
    });
  }
  receipt.status = receipt.deviceResults.length ? 'applied' : 'blocked';
  receipt.messageCode = controlMode === 'ai'
    ? 'AI_CONTROL_RESTORED'
    : 'MANUAL_OVERRIDE_SET';
}

function createAutomation(intent, automations, receipt, now, requestedStrategyMode = 'mock') {
  for (const constraint of intent.constraints) {
    receipt.constraintsApplied.push(`${constraint.deviceId}_${constraint.type}`);
  }
  const scheduled = intent.schedule.executeAt &&
    new Date(intent.schedule.executeAt).getTime() > now.getTime() + 1000;
  const strategyMode = STRATEGY_MODE_SET.has(requestedStrategyMode) &&
    requestedStrategyMode !== 'not_applicable'
    ? requestedStrategyMode
    : 'mock';
  const strategyVersion = strategyMode === 'replay_110'
    ? 'checkpoint-110-replay-v1'
    : strategyMode === 'live_model'
      ? null
      : 'mock-v1';
  const activateAt = intent.schedule.executeAt || now.toISOString();
  const automation = {
    automationId: createId('auto'),
    status: scheduled ? 'scheduled' : 'active',
    scene: intent.entities.scene,
    managedDevices: [...intent.entities.devices],
    activateAt,
    lifecycle: clone(intent.lifecycle),
    constraints: clone(intent.constraints),
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
    strategyMode,
    strategyVersion,
    tickIntervalSeconds: 60,
    tickCount: 0,
    lastTickAt: null,
    nextTickAt: activateAt
  };
  automations.push(automation);
  receipt.automationId = automation.automationId;
  receipt.status = automation.status;
  receipt.strategyMode = strategyMode;
  receipt.strategyVersion = strategyVersion;
  receipt.schedule.activateAt = automation.activateAt;
  receipt.messageCode = scheduled
    ? 'AUTOMATION_SCHEDULED'
    : 'AUTOMATION_STARTED';
}

export function executeIntent(intent, currentState, now = new Date()) {
  const devices = migrateDeviceState(currentState.devices);
  const automations = Array.isArray(currentState.automations)
    ? clone(currentState.automations)
    : [];
  const executionLedger = Array.isArray(currentState.executionLedger)
    ? clone(currentState.executionLedger).slice(-99)
    : [];
  const previousExecution = executionLedger.find(
    entry => entry.requestId === intent.requestId
  );
  if (previousExecution?.receipt) {
    return {
      receipt: clone(previousExecution.receipt),
      statePatch: { devices, automations, executionLedger },
      duplicateExecution: true
    };
  }
  const receipt = baseReceipt(intent.requestId);

  if (intent.needsClarification) {
    receipt.messageCode = 'CLARIFICATION_REQUIRED';
    executionLedger.push({
      requestId: intent.requestId,
      receipt: clone(receipt),
      executedAt: now.toISOString()
    });
    return {
      receipt,
      statePatch: { devices, automations, executionLedger },
      duplicateExecution: false
    };
  }

  switch (intent.intent) {
    case 'set_device_power':
      applyDevicePower(intent, devices, receipt);
      break;
    case 'set_hard_constraint':
      applyConstraint(intent, devices, receipt, true);
      break;
    case 'clear_hard_constraint':
      applyConstraint(intent, devices, receipt, false);
      break;
    case 'set_manual_override':
      applyControlMode(intent, devices, receipt, 'manual_override');
      break;
    case 'restore_ai_control':
      applyControlMode(intent, devices, receipt, 'ai');
      break;
    case 'start_cooking_protection':
      createAutomation(
        intent,
        automations,
        receipt,
        now,
        currentState.strategyMode || 'mock'
      );
      for (const constraint of intent.constraints) {
        const device = devices[constraint.deviceId];
        if (device && !device.constraints.includes(constraint.type)) {
          device.constraints.push(constraint.type);
        }
        if (device && constraint.type === 'always_closed' && device.on) {
          device.on = false;
          receipt.deviceResults.push({
            deviceId: constraint.deviceId,
            requestedState: 'off',
            appliedState: 'off',
            outcome: 'applied',
            reasonCode: 'HARD_CONSTRAINT_APPLIED'
          });
        }
      }
      break;
    case 'stop_automation': {
      const automation = findAutomation(automations);
      if (!automation) {
        receipt.messageCode = 'AUTOMATION_NOT_FOUND';
      } else {
        automation.status = 'stopped';
        automation.updatedAt = now.toISOString();
        receipt.automationId = automation.automationId;
        receipt.status = 'stopped';
        receipt.messageCode = 'AUTOMATION_STOPPED';
      }
      break;
    }
    case 'pause_automation': {
      const automation = findAutomation(automations);
      if (!automation) {
        receipt.messageCode = 'AUTOMATION_NOT_FOUND';
      } else {
        automation.status = 'paused';
        automation.updatedAt = now.toISOString();
        receipt.automationId = automation.automationId;
        receipt.status = 'paused';
        receipt.messageCode = 'AUTOMATION_PAUSED';
      }
      break;
    }
    case 'resume_automation': {
      const automation = [...automations].reverse().find(item => item.status === 'paused');
      if (!automation) {
        receipt.messageCode = 'AUTOMATION_NOT_FOUND';
      } else {
        automation.status = 'active';
        automation.updatedAt = now.toISOString();
        automation.nextTickAt = now.toISOString();
        receipt.automationId = automation.automationId;
        receipt.status = 'active';
        receipt.messageCode = 'AUTOMATION_RESUMED';
      }
      break;
    }
    case 'get_device_status':
      receipt.messageCode = 'DEVICE_STATUS_READY';
      break;
    case 'get_air_quality':
      receipt.messageCode = 'AIR_QUALITY_READY';
      break;
    case 'general_question':
      receipt.messageCode = 'GENERAL_ANSWER_READY';
      break;
    case 'search_question':
      receipt.messageCode = 'SEARCH_REQUIRED';
      break;
    case 'high_risk_question':
      receipt.messageCode = 'HIGH_RISK_LIMITED_ANSWER';
      break;
    default:
      receipt.messageCode = 'NO_ACTION';
  }

  if (!RECEIPT_STATUS_SET.has(receipt.status)) receipt.status = 'failed';
  if (!STRATEGY_MODE_SET.has(receipt.strategyMode)) receipt.strategyMode = 'not_applicable';
  executionLedger.push({
    requestId: intent.requestId,
    receipt: clone(receipt),
    executedAt: now.toISOString()
  });
  return {
    receipt,
    statePatch: { devices, automations, executionLedger },
    duplicateExecution: false
  };
}

function formatDeviceState(devices, deviceIds) {
  return deviceIds.map(deviceId => {
    const definition = getDeviceDefinition(deviceId);
    const device = devices[deviceId];
    return `${definition?.name || deviceId}${device?.on ? '已开启' : '已关闭'}`;
  }).join('，');
}

function formatAppliedDevices(receipt) {
  const appliedIds = receipt.deviceResults
    .filter(result => result.outcome === 'applied')
    .map(result => result.deviceId);
  return getIntegratedDeviceNames(appliedIds).join('、');
}

export const GENERAL_PREFIX_VARIANTS = Object.freeze([
  {
    id: 'luna_general_01',
    text: '这个问题不在 Luna 的空气守护范围里，不过我也来帮你快速看看～'
  },
  {
    id: 'luna_general_02',
    text: '先把空气交给 Luna，这个小问题我也陪你一起弄明白～'
  },
  {
    id: 'luna_general_03',
    text: '虽然这次不是空气任务，Luna 还是愿意伸出一片小叶子帮忙～'
  },
  {
    id: 'luna_general_04',
    text: '这题和三台空气设备没什么关系，不过 Luna 也可以做你的简短小助手～'
  }
]);

function stableHash(text) {
  let hash = 0;
  for (const character of String(text || '')) {
    hash = ((hash << 5) - hash + character.codePointAt(0)) | 0;
  }
  return Math.abs(hash);
}

export function selectGeneralPrefix(requestId, previousPrefixVariantId = null) {
  let index = stableHash(requestId) % GENERAL_PREFIX_VARIANTS.length;
  if (GENERAL_PREFIX_VARIANTS[index].id === previousPrefixVariantId) {
    index = (index + 1) % GENERAL_PREFIX_VARIANTS.length;
  }
  return GENERAL_PREFIX_VARIANTS[index];
}

export function validateReplyAgainstReceipt(response, intent, receipt) {
  const errors = [];
  if (response?.requestId !== intent?.requestId) errors.push('requestId_mismatch');
  if (response?.receiptId !== receipt?.receiptId) errors.push('receiptId_mismatch');
  if (response?.route !== intent?.route) errors.push('route_mismatch');
  const message = String(response?.message || '');
  if (
    receipt?.status === 'scheduled' &&
    /已经?启动|已经?开启|正在运行/.test(message)
  ) {
    errors.push('scheduled_claimed_as_active');
  }
  if (
    ['blocked', 'failed', 'no_action'].includes(receipt?.status) &&
    /已执行成功|已经?完成|已经?开启|已经?关闭|已经?启动|正在运行/.test(message)
  ) {
    errors.push('non_applied_claimed_as_success');
  }
  if (
    receipt?.messageCode === 'AUTOMATION_STOPPED' &&
    /设备.{0,8}(已|已经)(关闭|关机)/.test(message)
  ) {
    errors.push('stop_claimed_devices_off');
  }
  if (
    intent?.route === 'realtime_search' &&
    response?.degraded === false &&
    !response?.sourceLinks?.length
  ) {
    errors.push('search_answer_without_sources');
  }
  return { valid: errors.length === 0, errors };
}

export function createAssistantResponse(
  intent,
  receipt,
  state,
  airQuality = {},
  replyContext = {}
) {
  let message = '我已经收到你的消息。';
  let tone = 'warm';
  let degraded = false;
  let errorCode = null;
  let prefixVariantId = null;

  switch (receipt.messageCode) {
    case 'AUTOMATION_SCHEDULED':
      message = `好呀，已安排在${intent.schedule.originalText || '指定时间'}启动${intent.entities.scene === 'hotpot' ? '火锅' : '烹饪'}空气守护。启动后会持续运行，直到你调整或停止。`;
      break;
    case 'AUTOMATION_STARTED':
      message = '空气守护已经启动，三台已接入设备会在后续策略周期中持续联动，直到你调整或停止。';
      break;
    case 'DEVICE_COMMAND_APPLIED': {
      const names = formatAppliedDevices(receipt);
      message = `${names || '设备'}已经按你的要求${intent.entities.power === 'on' ? '开启' : '关闭'}。`;
      break;
    }
    case 'DEVICE_COMMAND_PARTIALLY_APPLIED':
      message = '部分设备已经调整，另一些操作受当前约束阻止；我保留了安全状态。';
      tone = 'cautious';
      break;
    case 'DEVICE_NOT_INTEGRATED':
      message = '这台设备目前还没有接入首期联动，所以我没有执行控制。现在可以控制窗户、抽油烟机和空气净化器。';
      tone = 'concise';
      break;
    case 'HARD_CONSTRAINT_SET':
      message = '窗户“始终关闭”约束已经生效；后续策略会跳过所有开窗动作。';
      break;
    case 'HARD_CONSTRAINT_CLEARED':
      message = '窗户“始终关闭”约束已经取消，之后可以重新参与自动联动。';
      break;
    case 'MANUAL_OVERRIDE_SET': {
      const names = getIntegratedDeviceNames(intent.entities.devices).join('、');
      message = `${names}已交给你手动控制，其余已接入设备可以继续由 Luna 托管。`;
      break;
    }
    case 'AI_CONTROL_RESTORED': {
      const names = getIntegratedDeviceNames(intent.entities.devices).join('、');
      message = `${names}已经恢复 AI 托管。`;
      break;
    }
    case 'AUTOMATION_STOPPED':
      message = '自动守护已停止，设备会保持当前状态。';
      break;
    case 'AUTOMATION_PAUSED':
      message = '自动守护已暂停，任务和当前设备状态都会保留。';
      break;
    case 'AUTOMATION_RESUMED':
      message = '自动守护已经恢复，会继续按当前约束运行。';
      break;
    case 'AUTOMATION_NOT_FOUND':
      message = '目前没有可以操作的空气守护任务。';
      tone = 'concise';
      break;
    case 'DEVICE_STATUS_READY':
      message = formatDeviceState(state.devices, intent.entities.devices);
      tone = 'concise';
      break;
    case 'AIR_QUALITY_READY':
      message = `当前 PM2.5 为 ${airQuality.pm25 ?? 12} μg/m³，空气状态良好。`;
      tone = 'concise';
      break;
    case 'GENERAL_ANSWER_READY':
      {
        const prefix = selectGeneralPrefix(
          intent.requestId,
          replyContext.previousPrefixVariantId
        );
        prefixVariantId = prefix.id;
        message = `${prefix.text} 当前还是 Mock 问答模式，接入 DeepSeek 后会在这里给出 2–4 句精简答案。`;
      }
      degraded = true;
      errorCode = 'MOCK_GENERAL_ANSWER';
      break;
    case 'SEARCH_REQUIRED':
      {
        const prefix = selectGeneralPrefix(
          intent.requestId,
          replyContext.previousPrefixVariantId
        );
        prefixVariantId = prefix.id;
        message = `${prefix.text} 这次需要实时搜索，但搜索服务暂不可用，所以我先不编造最新结果。`;
      }
      tone = 'cautious';
      degraded = true;
      errorCode = 'SEARCH_NOT_CONNECTED';
      break;
    case 'HIGH_RISK_LIMITED_ANSWER':
      message = '这个问题可能涉及健康、法律或金融风险，目前只能提供一般信息；如情况紧急或会影响重要决定，请尽快联系合适的专业人士。';
      tone = 'cautious';
      degraded = true;
      errorCode = 'HIGH_RISK_LIMITED';
      break;
    case 'CLARIFICATION_REQUIRED':
      message = intent.clarificationQuestion;
      tone = 'concise';
      break;
    default:
      if (receipt.status === 'failed') {
        message = '这次没有执行成功，请稍后重试。';
        tone = 'cautious';
        degraded = true;
        errorCode = receipt.error?.code || 'EXECUTION_FAILED';
      }
  }

  return {
    schemaVersion: SCHEMA_VERSION,
    requestId: intent.requestId,
    receiptId: receipt.receiptId,
    route: intent.route,
    message,
    presentation: {
      tone,
      prefixVariantId
    },
    sourceLinks: [],
    degraded,
    errorCode
  };
}

function createFailureTurn(request, code, detail, currentState) {
  const receipt = baseReceipt(request.requestId);
  receipt.status = 'failed';
  receipt.messageCode = code;
  receipt.error = { code, retryable: false, detail };
  const intent = baseIntent(request.requestId, {
    needsClarification: false,
    warnings: [code]
  });
  return {
    request,
    parser: 'local_validation',
    intent,
    receipt,
    response: {
      schemaVersion: SCHEMA_VERSION,
      requestId: request.requestId,
      receiptId: receipt.receiptId,
      route: 'unknown',
      message: '这句话暂时没有理解成功，请换一种简短说法再试试。',
      presentation: { tone: 'cautious', prefixVariantId: null },
      sourceLinks: [],
      degraded: true,
      errorCode: code
    },
    statePatch: {
      devices: migrateDeviceState(currentState.devices),
      automations: clone(currentState.automations || []),
      executionLedger: clone(currentState.executionLedger || [])
    }
  };
}

export async function handleConversationTurn({
  text,
  requestId = createId('req'),
  currentState,
  now = new Date(),
  adapter = MockAIAdapter,
  replyAdapter = null,
  airQuality = { pm25: 12 },
  replyContext = {}
}) {
  const request = {
    schemaVersion: SCHEMA_VERSION,
    requestId,
    text: String(text || '').trim(),
    sentAt: now.toISOString(),
    timezone: TIMEZONE,
    locale: 'zh-CN',
    channel: 'text',
    context: {
      activeAutomationId: findAutomation(currentState.automations || [])?.automationId || null,
      previousTurnId: null
    }
  };

  const requestValidation = validateConversationRequest(request);
  if (!requestValidation.valid) {
    return createFailureTurn(
      request,
      'REQUEST_SCHEMA_INVALID',
      requestValidation.errors.join(', '),
      currentState
    );
  }

  const localIntent = routeLocally(request, now);
  let intent = localIntent;
  let parser = localIntent ? 'local' : adapter.name;
  let externalCallCount = 0;
  let fallbackReason = null;

  if (!intent) {
    try {
      externalCallCount += adapter === MockAIAdapter ? 0 : 1;
      intent = await adapter.parse(request, now, {
        currentState,
        airQuality
      });
      const adapterValidation = validateIntentEnvelope(intent);
      if (!adapterValidation.valid) {
        throw new Error(`INTENT_SCHEMA_INVALID:${adapterValidation.errors.join(',')}`);
      }
    } catch (error) {
      fallbackReason = error?.name === 'AbortError'
        ? 'AI_INTENT_TIMEOUT'
        : 'AI_INTENT_FALLBACK';
      intent = await MockAIAdapter.parse(request, now);
      parser = 'mock-ai-fallback';
    }
  }

  const intentValidation = validateIntentEnvelope(intent);
  if (!intentValidation.valid) {
    return createFailureTurn(
      request,
      'INTENT_SCHEMA_INVALID',
      intentValidation.errors.join(', '),
      currentState
    );
  }

  const {
    receipt,
    statePatch,
    duplicateExecution
  } = executeIntent(intent, currentState, now);
  let response = createAssistantResponse(
    intent,
    receipt,
    statePatch,
    airQuality,
    replyContext
  );
  let replySource = 'local-template';

  const canUseReplyAdapter = Boolean(
    replyAdapter &&
    localIntent &&
    !intent.needsClarification &&
    intent.route !== 'unknown'
  );

  if (canUseReplyAdapter) {
    try {
      externalCallCount += 1;
      const candidate = await replyAdapter.render({
        request,
        intent,
        receipt,
        state: statePatch,
        airQuality,
        replyContext
      });
      const responseValidation = validateAssistantResponse(candidate);
      if (!responseValidation.valid) {
        throw new Error(`RESPONSE_SCHEMA_INVALID:${responseValidation.errors.join(',')}`);
      }
      const factualValidation = validateReplyAgainstReceipt(candidate, intent, receipt);
      if (!factualValidation.valid) {
        throw new Error(`RESPONSE_FACT_INVALID:${factualValidation.errors.join(',')}`);
      }
      if (['general_chat', 'realtime_search'].includes(intent.route)) {
        const prefix = selectGeneralPrefix(
          intent.requestId,
          replyContext.previousPrefixVariantId
        );
        response = {
          ...candidate,
          message: `${prefix.text} ${candidate.message}`.slice(0, 500),
          presentation: {
            ...candidate.presentation,
            prefixVariantId: prefix.id
          }
        };
      } else {
        response = candidate;
      }
      replySource = replyAdapter.name;
    } catch (error) {
      fallbackReason = error?.name === 'AbortError'
        ? 'AI_REPLY_TIMEOUT'
        : String(error?.code || '').startsWith('SEARCH_')
          ? error.code
          : 'AI_REPLY_FALLBACK';
      response = {
        ...response,
        degraded: true,
        errorCode: fallbackReason
      };
    }
  }

  return {
    request,
    parser,
    intent,
    receipt,
    response,
    statePatch,
    meta: {
      parser,
      replySource,
      externalCallCount,
      fallbackReason,
      duplicateExecution
    }
  };
}
