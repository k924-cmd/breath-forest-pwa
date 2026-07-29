import { createId } from './conversation-runtime.mjs';
import { SCHEMA_VERSION } from './contracts.mjs';
import { buildActionMask, applyDQNAction } from './rule-engine.mjs';
import { migrateDeviceState } from './device-registry.mjs';

const TIMEZONE = 'Asia/Shanghai';

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function addSeconds(date, seconds) {
  return new Date(date.getTime() + seconds * 1000).toISOString();
}

export function runControlTick({
  automation,
  devices,
  sensors = {},
  adapter,
  now = new Date()
}) {
  const nextAutomation = clone(automation);
  const nextDevices = migrateDeviceState(devices);
  const nowMs = now.getTime();
  const activateAtMs = new Date(nextAutomation.activateAt).getTime();

  if (nextAutomation.status === 'scheduled' && activateAtMs > nowMs) {
    return {
      automation: nextAutomation,
      devices: nextDevices,
      tickReceipt: null,
      skippedReason: 'NOT_DUE'
    };
  }
  if (nextAutomation.status === 'scheduled') {
    nextAutomation.status = 'active';
  }
  if (nextAutomation.status !== 'active') {
    return {
      automation: nextAutomation,
      devices: nextDevices,
      tickReceipt: null,
      skippedReason: `STATUS_${String(nextAutomation.status).toUpperCase()}`
    };
  }
  if (!adapter?.selectAction) {
    const error = new Error('控制 Tick 缺少 DQNAdapter。');
    error.code = 'DQN_ADAPTER_REQUIRED';
    throw error;
  }

  const actionMask = buildActionMask({
    devices: nextDevices,
    managedDevices: nextAutomation.managedDevices,
    safety: sensors.safety
  });
  const tickId = createId('tick');
  const tickIntervalSeconds =
    Math.max(10, Number(nextAutomation.tickIntervalSeconds) || 60);

  if (!actionMask.allowedActionIndices.length) {
    nextAutomation.status = 'safety_stopped';
    nextAutomation.updatedAt = now.toISOString();
    return {
      automation: nextAutomation,
      devices: nextDevices,
      skippedReason: null,
      tickReceipt: {
        schemaVersion: SCHEMA_VERSION,
        tickId,
        automationId: nextAutomation.automationId,
        status: 'safety_stopped',
        strategyMode: nextAutomation.strategyMode,
        strategyVersion: adapter.version || null,
        actionIndex: null,
        requestedActionIndex: null,
        maskedOverride: false,
        deviceResults: [],
        reasonCodes: ['NO_ALLOWED_ACTION'],
        at: now.toISOString(),
        timezone: TIMEZONE
      }
    };
  }

  const selection = adapter.selectAction({
    sensors,
    devices: nextDevices,
    actionMask: actionMask.mask,
    tickCount: nextAutomation.tickCount || 0,
    automation: nextAutomation
  });
  const applied = applyDQNAction({
    action: selection.action,
    devices: nextDevices,
    managedDevices: nextAutomation.managedDevices
  });

  nextAutomation.tickCount = (nextAutomation.tickCount || 0) + 1;
  nextAutomation.lastTickAt = now.toISOString();
  nextAutomation.nextTickAt = addSeconds(now, tickIntervalSeconds);
  nextAutomation.updatedAt = now.toISOString();
  nextAutomation.strategyVersion = selection.strategyVersion;

  const changed = applied.deviceResults.some(result => result.outcome === 'applied');
  const reasonCodes = [
    selection.maskedOverride ? 'ACTION_MASK_OVERRIDE' : 'DQN_ACTION_SELECTED',
    selection.historicalReplay ? 'HISTORICAL_REPLAY' : null,
    changed ? 'DEVICE_STATE_CHANGED' : 'DEVICE_STATE_UNCHANGED'
  ].filter(Boolean);

  return {
    automation: nextAutomation,
    devices: applied.devices,
    skippedReason: null,
    tickReceipt: {
      schemaVersion: SCHEMA_VERSION,
      tickId,
      automationId: nextAutomation.automationId,
      status: 'applied',
      strategyMode: selection.strategyMode,
      strategyVersion: selection.strategyVersion,
      actionIndex: selection.actionIndex,
      requestedActionIndex: selection.requestedActionIndex,
      maskedOverride: selection.maskedOverride,
      deviceResults: applied.deviceResults,
      reasonCodes,
      at: now.toISOString(),
      timezone: TIMEZONE
    }
  };
}

export async function runDueAutomations({
  automations = [],
  devices,
  sensors = {},
  adapterFactory,
  now = new Date()
}) {
  let nextDevices = migrateDeviceState(devices);
  const nextAutomations = [];
  const tickReceipts = [];

  for (const automation of automations) {
    if (!['scheduled', 'active'].includes(automation.status)) {
      nextAutomations.push(clone(automation));
      continue;
    }
    const nextTickMs = automation.nextTickAt
      ? new Date(automation.nextTickAt).getTime()
      : Number.NEGATIVE_INFINITY;
    if (nextTickMs > now.getTime()) {
      nextAutomations.push(clone(automation));
      continue;
    }

    const adapter = await adapterFactory(automation.strategyMode || 'mock');
    const result = runControlTick({
      automation,
      devices: nextDevices,
      sensors,
      adapter,
      now
    });
    nextDevices = result.devices;
    nextAutomations.push(result.automation);
    if (result.tickReceipt) tickReceipts.push(result.tickReceipt);
  }

  return {
    devices: nextDevices,
    automations: nextAutomations,
    tickReceipts
  };
}
