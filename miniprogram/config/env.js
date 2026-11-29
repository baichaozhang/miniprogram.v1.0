/**
 * 环境配置：支持本地 Mock 模式与微信云开发（CloudBase）双模式切换
 * - useCloud: false -> 使用本地 Storage + Mock 数据，微信开发者工具开箱即用
 * - useCloud: true  -> 使用微信云开发数据库、云函数与订阅消息定时推送
 */
module.exports = {
  useCloud: false,
  cloudEnvId: 'your-cloud-env-id', // 开启云开发后替换为您的云环境 ID
  // 微信订阅消息模板 ID（在微信公众平台 -> 订阅消息中申请后填入）
  subscribeTemplates: {
    taskReminder: 'TEMPLATE_ID_TASK_REMINDER', // 任务到期前提醒模板 ID
    taskOverdue: 'TEMPLATE_ID_TASK_OVERDUE'    // 任务逾期提醒模板 ID
  }
};
