const env = require('../config/env');
const storage = require('./storage');
const { formatDuration } = require('../utils/date');

const REMINDER_OPTIONS = [
  { label: '不提醒', minutes: -1 },
  { label: '截止时提醒', minutes: 0 },
  { label: '提前 15 分钟', minutes: 15 },
  { label: '提前 30 分钟', minutes: 30 },
  { label: '提前 1 小时', minutes: 60 },
  { label: '提前 1 天', minutes: 1440 }
];

/**
 * 扫描本地任务，生成「即将到期提醒」和「任务逾期提醒」站内通知
 * 在云开发模式下，该逻辑由云函数 checkReminders 每 5 分钟定时执行并推送微信订阅消息
 */
function scanAndNotifyLocal() {
  if (env.useCloud) return { newAlerts: 0 };

  const tasks = storage.getTasks();
  const notifications = storage.getNotifications();
  const now = Date.now();
  let changed = false;
  let newAlerts = 0;

  tasks.forEach((task) => {
    if (task.status === 'done') return;

    // 1. 即将到期提醒
    if (task.remindMinutes >= 0 && !task.reminded) {
      const remindAt = task.dueAt - task.remindMinutes * 60 * 1000;
      if (now >= remindAt && now <= task.dueAt) {
        task.reminded = true;
        changed = true;
        newAlerts += 1;
        const remain = formatDuration(Math.max(60000, task.dueAt - now));
        notifications.unshift({
          id: `notif_rem_${task.id}_${now}`,
          type: 'reminder',
          title: '任务即将到期提醒',
          content: `「${task.title}」将在 ${remain} 后截止，请及时处理。`,
          taskId: task.id,
          read: false,
          createdAt: now
        });
      }
    }

    // 2. 任务逾期提醒
    if (task.overdueRemind && !task.overdueNotified && now > task.dueAt) {
      task.overdueNotified = true;
      changed = true;
      newAlerts += 1;
      const overdue = formatDuration(now - task.dueAt);
      notifications.unshift({
        id: `notif_ovd_${task.id}_${now}`,
        type: 'overdue',
        title: '任务已逾期提醒',
        content: `「${task.title}」已逾期 ${overdue}，请尽快完成或调整截止时间。`,
        taskId: task.id,
        read: false,
        createdAt: now
      });
    }
  });

  if (changed) {
    storage.saveTasks(tasks);
    storage.saveNotifications(notifications);
  }

  return { newAlerts };
}

async function listNotifications() {
  if (env.useCloud) {
    const res = await wx.cloud.callFunction({
      name: 'taskManager',
      data: { action: 'listNotifications' }
    });
    const list = (res && res.result && res.result.notifications) || [];
    storage.saveNotifications(list);
    return list;
  }
  return storage.getNotifications();
}

async function markAsRead(id) {
  const list = storage.getNotifications();
  const next = list.map((item) => (item.id === id ? { ...item, read: true } : item));
  storage.saveNotifications(next);

  if (env.useCloud) {
    await wx.cloud.callFunction({
      name: 'taskManager',
      data: { action: 'markNotificationRead', payload: { id } }
    });
  }
  return next;
}

async function markAllAsRead() {
  const list = storage.getNotifications().map((item) => ({ ...item, read: true }));
  storage.saveNotifications(list);

  if (env.useCloud) {
    await wx.cloud.callFunction({
      name: 'taskManager',
      data: { action: 'markAllNotificationsRead' }
    });
  }
  return list;
}

async function scanNow() {
  if (env.useCloud) {
    const res = await wx.cloud.callFunction({
      name: 'checkReminders'
    });
    const result = (res && res.result) || {};
    return {
      newAlerts: (result.remindedCount || 0) + (result.overdueCount || 0)
    };
  }
  return scanAndNotifyLocal();
}

/**
 * 请求微信订阅消息授权
 */
function requestSubscribe() {
  const tmplIds = [
    env.subscribeTemplates.taskReminder,
    env.subscribeTemplates.taskOverdue
  ].filter((id) => id && !id.startsWith('TEMPLATE_ID_'));

  if (tmplIds.length === 0) {
    return Promise.resolve({
      mock: true,
      accepted: true,
      message: '当前为本地演示模式，已模拟开启微信订阅消息提醒。正式上线前请在 config/env.js 填入真实模板 ID。'
    });
  }

  return new Promise((resolve) => {
    wx.requestSubscribeMessage({
      tmplIds,
      success(res) {
        resolve({ mock: false, accepted: true, detail: res });
      },
      fail(err) {
        resolve({ mock: false, accepted: false, error: err });
      }
    });
  });
}

module.exports = {
  REMINDER_OPTIONS,
  scanAndNotifyLocal,
  scanNow,
  listNotifications,
  markAsRead,
  markAllAsRead,
  requestSubscribe
};
