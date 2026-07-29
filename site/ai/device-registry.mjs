import {
  INTEGRATED_DEVICE_IDS,
  LEGACY_DEVICE_ID_ALIASES
} from './contracts.mjs';

export const DEVICE_REGISTRY = Object.freeze([
  {
    id: 'fresh_air',
    legacyId: 'fresh',
    name: '新风系统',
    room: '全屋',
    icon: 'wind',
    integrationStatus: 'not_integrated',
    displayTag: '未接入',
    enabled: false,
    defaultOn: false
  },
  {
    id: 'air_purifier',
    legacyId: 'purifier',
    name: '空气净化器',
    room: '客厅',
    icon: 'spark',
    integrationStatus: 'integrated',
    displayTag: '已接入',
    enabled: true,
    defaultOn: true
  },
  {
    id: 'humidifier',
    legacyId: 'humidifier',
    name: '智能加湿器',
    room: '卧室',
    icon: 'drop',
    integrationStatus: 'not_integrated',
    displayTag: '未接入',
    enabled: false,
    defaultOn: false
  },
  {
    id: 'window',
    legacyId: 'window',
    name: '智能窗户',
    room: '客厅',
    icon: 'window',
    integrationStatus: 'integrated',
    displayTag: '已接入',
    enabled: true,
    defaultOn: true
  },
  {
    id: 'range_hood',
    legacyId: 'hood',
    name: '抽油烟机',
    room: '厨房',
    icon: 'filter',
    integrationStatus: 'integrated',
    displayTag: '已接入',
    enabled: true,
    defaultOn: false
  },
  {
    id: 'circulation_fan',
    legacyId: 'fan',
    name: '循环扇',
    room: '书房',
    icon: 'wind',
    integrationStatus: 'not_integrated',
    displayTag: '未接入',
    enabled: false,
    defaultOn: false
  }
]);

const registryById = new Map(DEVICE_REGISTRY.map(device => [device.id, device]));

export function getDeviceDefinition(deviceId) {
  return registryById.get(deviceId) || null;
}

export function isIntegratedDevice(deviceId) {
  return INTEGRATED_DEVICE_IDS.includes(deviceId);
}

export function toCanonicalDeviceId(deviceId) {
  return LEGACY_DEVICE_ID_ALIASES[deviceId] || deviceId;
}

export function migrateDeviceState(storedDevices = {}) {
  return Object.fromEntries(DEVICE_REGISTRY.map(definition => {
    const raw = storedDevices[definition.id] ??
      storedDevices[definition.legacyId] ??
      {};
    const controlMode = raw.controlMode ||
      (raw.ai === false ? 'manual_override' : 'ai');
    const constraints = Array.isArray(raw.constraints)
      ? raw.constraints.filter(value => typeof value === 'string')
      : [];

    return [definition.id, {
      on: definition.enabled ? Boolean(raw.on ?? definition.defaultOn) : false,
      controlMode: definition.enabled ? controlMode : 'unavailable',
      constraints: definition.enabled ? [...new Set(constraints)] : [],
      integrationStatus: definition.integrationStatus
    }];
  }));
}

export function getIntegratedDeviceNames(deviceIds) {
  return deviceIds
    .map(deviceId => getDeviceDefinition(deviceId)?.name)
    .filter(Boolean);
}

