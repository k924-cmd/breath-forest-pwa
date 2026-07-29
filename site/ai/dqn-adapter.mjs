const DEVICE_ORDER = Object.freeze([
  'window',
  'range_hood',
  'air_purifier'
]);

function freezeAction(index, states) {
  return Object.freeze({
    index,
    states: Object.freeze(Object.fromEntries(
      DEVICE_ORDER.map((deviceId, bitIndex) => [
        deviceId,
        Boolean(states[bitIndex])
      ])
    ))
  });
}

export const ACTION_TABLE = Object.freeze([
  freezeAction(0, [0, 0, 0]),
  freezeAction(1, [0, 0, 1]),
  freezeAction(2, [0, 1, 0]),
  freezeAction(3, [0, 1, 1]),
  freezeAction(4, [1, 0, 0]),
  freezeAction(5, [1, 0, 1]),
  freezeAction(6, [1, 1, 0]),
  freezeAction(7, [1, 1, 1])
]);

function allowedIndices(actionMask) {
  const normalized = Array.isArray(actionMask) && actionMask.length === ACTION_TABLE.length
    ? actionMask
    : ACTION_TABLE.map(() => true);
  return ACTION_TABLE
    .filter(action => normalized[action.index] === true)
    .map(action => action.index);
}

function hammingDistance(leftIndex, rightIndex) {
  const left = ACTION_TABLE[leftIndex].states;
  const right = ACTION_TABLE[rightIndex].states;
  return DEVICE_ORDER.reduce(
    (total, deviceId) => total + Number(left[deviceId] !== right[deviceId]),
    0
  );
}

function selectNearestAllowed(preferredIndex, actionMask) {
  const allowed = allowedIndices(actionMask);
  if (!allowed.length) {
    const error = new Error('规则引擎未提供任何可执行动作。');
    error.code = 'NO_ALLOWED_ACTION';
    throw error;
  }
  if (allowed.includes(preferredIndex)) return preferredIndex;
  return [...allowed].sort((left, right) => {
    const distanceDifference =
      hammingDistance(left, preferredIndex) - hammingDistance(right, preferredIndex);
    if (distanceDifference) return distanceDifference;
    return left - right;
  })[0];
}

function mockPreferredAction(sensors = {}) {
  const outdoor = Number(sensors.outdoorPm25 ?? 12);
  const kitchen = Number(sensors.kitchenPm25 ?? sensors.pm25 ?? 12);
  const livingRoom = Number(sensors.livingRoomPm25 ?? sensors.pm25 ?? 12);
  const target = Number(sensors.targetPm25 ?? 4.15);

  if (kitchen > target * 2) {
    return outdoor < kitchen ? 7 : 3;
  }
  if (Math.max(kitchen, livingRoom) > target) {
    return outdoor < Math.max(kitchen, livingRoom) ? 5 : 1;
  }
  return 0;
}

export function createMockDQNAdapter() {
  return Object.freeze({
    name: 'mock-dqn-v1',
    mode: 'mock',
    version: 'mock-v1',
    selectAction({ sensors = {}, actionMask = [] } = {}) {
      const requestedActionIndex = mockPreferredAction(sensors);
      const actionIndex = selectNearestAllowed(requestedActionIndex, actionMask);
      return {
        actionIndex,
        requestedActionIndex,
        action: ACTION_TABLE[actionIndex],
        maskedOverride: actionIndex !== requestedActionIndex,
        historicalReplay: false,
        strategyMode: 'mock',
        strategyVersion: 'mock-v1'
      };
    }
  });
}

function validateReplayData(replayData) {
  if (
    replayData?.schemaVersion !== '1.0' ||
    replayData?.replayId !== 'replay_110' ||
    !Array.isArray(replayData.steps) ||
    !replayData.steps.length
  ) {
    const error = new Error('replay_110 数据无效或为空。');
    error.code = 'REPLAY_DATA_INVALID';
    throw error;
  }
}

export function createReplay110DQNAdapter({ replayData } = {}) {
  validateReplayData(replayData);
  return Object.freeze({
    name: 'replay-110-dqn-v1',
    mode: 'replay_110',
    version: 'checkpoint-110-replay-v1',
    selectAction({ actionMask = [], tickCount = 0 } = {}) {
      const replayIndex = Math.max(0, Number.parseInt(tickCount, 10) || 0) %
        replayData.steps.length;
      const step = replayData.steps[replayIndex];
      const requestedActionIndex = Number(step[4]);
      const actionIndex = selectNearestAllowed(requestedActionIndex, actionMask);
      return {
        actionIndex,
        requestedActionIndex,
        action: ACTION_TABLE[actionIndex],
        maskedOverride: actionIndex !== requestedActionIndex,
        historicalReplay: true,
        replayIndex,
        replayState: {
          outdoorPm25: step[1],
          kitchenPm25: step[2],
          livingRoomPm25: step[3]
        },
        strategyMode: 'replay_110',
        strategyVersion: 'checkpoint-110-replay-v1'
      };
    }
  });
}

export function createLiveModelDQNAdapter() {
  return Object.freeze({
    name: 'live-model-unavailable',
    mode: 'live_model',
    version: null,
    selectAction() {
      const error = new Error('首期尚未提供修复重训后的浏览器可用模型。');
      error.code = 'LIVE_MODEL_NOT_AVAILABLE';
      throw error;
    }
  });
}

export function createDQNAdapter({ mode = 'mock', replayData = null } = {}) {
  if (mode === 'mock') return createMockDQNAdapter();
  if (mode === 'replay_110') return createReplay110DQNAdapter({ replayData });
  if (mode === 'live_model') return createLiveModelDQNAdapter();
  const error = new Error(`不支持的 DQN 策略模式：${mode}`);
  error.code = 'STRATEGY_MODE_INVALID';
  throw error;
}

