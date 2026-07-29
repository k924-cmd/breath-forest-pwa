import { ACTION_TABLE } from './dqn-adapter.mjs';
import { INTEGRATED_DEVICE_IDS } from './contracts.mjs';
import { isIntegratedDevice, migrateDeviceState } from './device-registry.mjs';

function currentPower(device) {
  return Boolean(device?.on);
}

export function buildActionMask({
  devices = {},
  managedDevices = INTEGRATED_DEVICE_IDS,
  safety = {}
} = {}) {
  const normalizedDevices = migrateDeviceState(devices);
  const managedSet = new Set(managedDevices);
  const reasonsByAction = {};

  const mask = ACTION_TABLE.map(action => {
    const reasons = [];
    for (const deviceId of INTEGRATED_DEVICE_IDS) {
      const device = normalizedDevices[deviceId];
      const proposed = action.states[deviceId];
      if (!isIntegratedDevice(deviceId) || device?.integrationStatus !== 'integrated') {
        if (proposed !== currentPower(device)) reasons.push(`${deviceId}:NOT_INTEGRATED`);
        continue;
      }
      if (!managedSet.has(deviceId) || device.controlMode === 'manual_override') {
        if (proposed !== currentPower(device)) reasons.push(`${deviceId}:MANUAL_OVERRIDE`);
      }
      if (
        deviceId === 'window' &&
        proposed &&
        device.constraints.includes('always_closed')
      ) {
        reasons.push('window:ALWAYS_CLOSED');
      }
      if (deviceId === 'window' && proposed && safety.forceWindowClosed === true) {
        reasons.push('window:SAFETY_CLOSED');
      }
    }
    reasonsByAction[action.index] = reasons;
    return reasons.length === 0;
  });

  return {
    mask,
    allowedActionIndices: ACTION_TABLE
      .filter(action => mask[action.index])
      .map(action => action.index),
    reasonsByAction
  };
}

export function applyDQNAction({
  action,
  devices = {},
  managedDevices = INTEGRATED_DEVICE_IDS
} = {}) {
  if (!action || !ACTION_TABLE[action.index]) {
    const error = new Error('DQN 动作无效。');
    error.code = 'DQN_ACTION_INVALID';
    throw error;
  }

  const nextDevices = migrateDeviceState(devices);
  const managedSet = new Set(managedDevices);
  const deviceResults = [];

  for (const deviceId of INTEGRATED_DEVICE_IDS) {
    const device = nextDevices[deviceId];
    const requestedOn = Boolean(action.states[deviceId]);
    const requestedState = requestedOn ? 'on' : 'off';
    const previousState = device.on ? 'on' : 'off';

    if (!managedSet.has(deviceId) || device.controlMode === 'manual_override') {
      deviceResults.push({
        deviceId,
        requestedState,
        appliedState: previousState,
        outcome: 'skipped_manual_override',
        reasonCode: 'MANUAL_OVERRIDE'
      });
      continue;
    }
    if (
      deviceId === 'window' &&
      requestedOn &&
      device.constraints.includes('always_closed')
    ) {
      deviceResults.push({
        deviceId,
        requestedState,
        appliedState: previousState,
        outcome: 'blocked_constraint',
        reasonCode: 'WINDOW_ALWAYS_CLOSED'
      });
      continue;
    }

    device.on = requestedOn;
    deviceResults.push({
      deviceId,
      requestedState,
      appliedState: requestedState,
      outcome: requestedState === previousState ? 'unchanged' : 'applied',
      reasonCode: requestedState === previousState
        ? 'DQN_STATE_UNCHANGED'
        : 'DQN_ACTION_APPLIED'
    });
  }

  return { devices: nextDevices, deviceResults };
}

