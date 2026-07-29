/**
 * 呼吸森林 AI 对话协议常量。
 *
 * 本文件暂不接入现有 UI；下一阶段的路由、规则引擎和 AIAdapter
 * 应共同引用这些值，避免在 app.js 中继续散落字符串。
 */

export const SCHEMA_VERSION = '1.0';

export const ROUTES = Object.freeze([
  'device_control',
  'air_quality',
  'device_status',
  'general_chat',
  'realtime_search',
  'high_risk_general',
  'unknown'
]);

export const INTENTS = Object.freeze([
  'start_cooking_protection',
  'set_device_power',
  'stop_automation',
  'pause_automation',
  'resume_automation',
  'get_device_status',
  'get_air_quality',
  'set_hard_constraint',
  'clear_hard_constraint',
  'set_manual_override',
  'restore_ai_control',
  'general_question',
  'search_question',
  'high_risk_question',
  'clarify',
  'unknown'
]);

export const INTEGRATED_DEVICE_IDS = Object.freeze([
  'window',
  'range_hood',
  'air_purifier'
]);

/**
 * 当前 app.js 使用的临时 ID 到协议规范 ID 的迁移映射。
 * 新代码只输出右侧的规范 ID。
 */
export const LEGACY_DEVICE_ID_ALIASES = Object.freeze({
  window: 'window',
  hood: 'range_hood',
  purifier: 'air_purifier'
});

export const AUTOMATION_STATUSES = Object.freeze([
  'scheduled',
  'active',
  'paused',
  'stopped',
  'safety_stopped'
]);

export const RECEIPT_STATUSES = Object.freeze([
  'parsed',
  'scheduled',
  'active',
  'applied',
  'partially_applied',
  'blocked',
  'paused',
  'stopped',
  'safety_stopped',
  'failed',
  'no_action'
]);

export const STRATEGY_MODES = Object.freeze([
  'mock',
  'replay_110',
  'live_model',
  'not_applicable'
]);

export const LOCAL_FIRST_INTENTS = Object.freeze([
  'set_device_power',
  'stop_automation',
  'pause_automation',
  'resume_automation',
  'get_device_status',
  'get_air_quality',
  'set_hard_constraint',
  'clear_hard_constraint',
  'set_manual_override',
  'restore_ai_control'
]);

/**
 * @typedef {Object} ConversationRequest
 * @property {'1.0'} schemaVersion
 * @property {string} requestId
 * @property {string} text
 * @property {string} sentAt ISO 8601 时间
 * @property {string} timezone IANA 时区
 * @property {'zh-CN'} locale
 * @property {'text'|'quick_prompt'|'voice_transcript'} channel
 * @property {{activeAutomationId: string|null, previousTurnId: string|null}} context
 */

/**
 * @typedef {Object} IntentEnvelope
 * @property {'1.0'} schemaVersion
 * @property {string} requestId
 * @property {typeof ROUTES[number]} route
 * @property {typeof INTENTS[number]} intent
 * @property {number} confidence
 * @property {Object} entities
 * @property {Object} schedule
 * @property {Object} lifecycle
 * @property {Array<Object>} constraints
 * @property {boolean} needsClarification
 * @property {string|null} clarificationQuestion
 * @property {Array<string>} warnings
 */

/**
 * @typedef {Object} ExecutionReceipt
 * @property {'1.0'} schemaVersion
 * @property {string} receiptId
 * @property {string} requestId
 * @property {string|null} automationId
 * @property {typeof RECEIPT_STATUSES[number]} status
 * @property {typeof STRATEGY_MODES[number]} strategyMode
 * @property {string} messageCode
 * @property {Array<Object>} deviceResults
 * @property {Array<string>} constraintsApplied
 */

/**
 * @typedef {Object} AssistantResponse
 * @property {'1.0'} schemaVersion
 * @property {string} requestId
 * @property {string|null} receiptId
 * @property {typeof ROUTES[number]} route
 * @property {string} message
 * @property {boolean} degraded
 * @property {Array<{title: string, url: string}>} sourceLinks
 */

