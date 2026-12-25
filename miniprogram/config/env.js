/**
 * 环境配置：支持本地 Mock 模式与微信云开发（CloudBase）双模式切换
 * - useCloud: false -> 使用本地 Storage + Mock 数据，微信开发者工具开箱即用
 * - useCloud: true  -> 使用微信云开发数据库、云函数与订阅消息定时推送
 */
module.exports = {
  useCloud: true,
  cloudEnvId: 'cloudbase-d4gv1q3tmf632b5ac', // 开启云开发后替换为您的云环境 ID
  // 微信订阅消息模板 ID（在微信公众平台 -> 订阅消息中申请后填入）
  subscribeTemplates: {
    taskReminder: 'HN0e8DqAzk_23XwoS1keXGhUwkiFHQgiENEIQVfYhuA', // 任务到期前提醒模板 ID
    taskOverdue: '0NTllXtLI7KqZncu0E_bM_wVhgGBh7pWCTTQHM0obbI', // 任务逾期提醒模板 ID
    taskAssignment: '35u8lPjnfPlrKshZ1XOG7C4N_xGeMU0VVD4S8iiv2b0', // 新任务指派模板 ID
    taskMention: '6XZ1awo8EBMixPef3fIhVRL1EJZa6TxBE2Sa8-pwwQg', // 任务被评论提醒（@成员）模板 ID
    taskCompleted: 'mAWwkqLU_0X_qD1XpRoTJQBDnnwYsop-syzNH4hM_dc' // 任务完成模板 ID
  }
};
