const env = require('../config/env');
const storage = require('./storage');
const { formatDuration } = require('../utils/date');

// 微信原生订阅授权弹窗同一时刻只允许一个请求，跨页面/入口共用此锁。
let subscribeRequestInFlight = false;

const SUBSCRIBE_BATCHES = {
  first: ['taskAssignment', 'taskCompleted', 'taskMention'],
  second: ['taskReminder', 'taskOverdue']
};

function getSubscribeBatchKeys(isSecondBatch) {
  return (isSecondBatch ? SUBSCRIBE_BATCHES.second : SUBSCRIBE_BATCHES.first).slice();
}

function isSubscribeBatchCompleted(keys, results) {
  return Array.isArray(results) && keys.every((key) => {
    const item = results.find((entry) => entry.key === key);
    return item && ['accept', 'reject', 'ban', 'acceptWithAudio'].includes(item.status);
  });
}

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

async function deleteNotification(id) {
  if (!id) throw new Error('缺少通知 ID');
  if (env.useCloud) {
    await wx.cloud.callFunction({
      name: 'taskManager',
      data: { action: 'deleteNotification', payload: { id } }
    });
    return listNotifications();
  }
  const next = storage.getNotifications().filter((item) => item.id !== id);
  storage.saveNotifications(next);
  return next;
}

async function deleteReadNotifications() {
  if (env.useCloud) {
    await wx.cloud.callFunction({
      name: 'taskManager',
      data: { action: 'deleteReadNotifications' }
    });
    return listNotifications();
  }
  const next = storage.getNotifications().filter((item) => !item.read);
  storage.saveNotifications(next);
  return next;
}

async function scanNow() {
  if (env.useCloud) {
    // 云端提醒由服务端定时触发器执行，客户端不再主动触发全局扫描。
    return { newAlerts: 0, scheduled: true };
  }
  return scanAndNotifyLocal();
}

/**
 * 请求微信订阅消息授权
 */
function requestSubscribe(keys = ['taskAssignment', 'taskCompleted'], source = 'unknown') {
  // 微信原生授权请求未结束时，禁止其他入口再次拉起弹窗。
  if (subscribeRequestInFlight) {
    return Promise.resolve({
      mock: false,
      accepted: false,
      results: [],
      busy: true,
      error: new Error('上一笔微信订阅授权请求尚未结束，请稍后再试。')
    });
  }

  // 微信单次订阅请求最多申请 3 个模板；按业务分组分两次由用户主动触发。
  const templates = [
    { key: 'taskAssignment', label: '新任务指派', templateId: env.subscribeTemplates.taskAssignment },
    { key: 'taskCompleted', label: '任务完成通知', templateId: env.subscribeTemplates.taskCompleted },
    { key: 'taskMention', label: '@成员评论提醒', templateId: env.subscribeTemplates.taskMention },
    { key: 'taskReminder', label: '任务到期提醒', templateId: env.subscribeTemplates.taskReminder },
    { key: 'taskOverdue', label: '任务逾期提醒', templateId: env.subscribeTemplates.taskOverdue }
  ].filter((item) => keys.includes(item.key) && item.templateId && !item.templateId.startsWith('TEMPLATE_ID_'));

  if (templates.length === 0) {
    if (!env.useCloud) {
      return Promise.resolve({
        mock: true,
        accepted: true,
        message: '当前为本地演示模式，已模拟开启微信订阅消息提醒。正式上线前请在 config/env.js 填入真实模板 ID。'
      });
    }
    return Promise.resolve({
      mock: false,
      accepted: false,
      results: [],
      error: new Error('当前批次没有可用的订阅模板 ID，请检查 config/env.js 配置。')
    });
  }

  subscribeRequestInFlight = true;
  const requestedAt = Date.now();
  const requestId = `sub_${requestedAt}_${Math.random().toString(36).slice(2, 8)}`;
  console.info('[订阅授权诊断] 开始请求', { requestId, source, requestedAt, templateKeys: templates.map((item) => item.key), templateIds: templates.map((item) => item.templateId) });
  return new Promise((resolve) => {
    let nativeRequestCompleted = false;
    const releaseNativeRequest = () => {
      if (nativeRequestCompleted) return;
      nativeRequestCompleted = true;
      subscribeRequestInFlight = false;
    };
    try {
      wx.requestSubscribeMessage({
      tmplIds: templates.map((item) => item.templateId),
      success(res) {
        const results = templates.map((item) => ({
          key: item.key,
          label: item.label,
          templateId: item.templateId,
          status: res[item.templateId] || 'unknown'
        }));
        console.info('[订阅授权诊断] 微信返回结果', { requestId, source, requestedAt, results });
        const currentUser = storage.getCurrentUser();
        const saveRecords = currentUser && currentUser.id
          ? wx.cloud.callFunction({
              name: 'taskManager',
              data: { action: 'saveSubscriptionRecords', payload: { records: results, source, requestId, requestedAt } }
            }).catch((err) => {
              console.warn('保存订阅授权记录失败:', err && (err.errMsg || err.message) || err);
              return null;
            })
          : Promise.resolve(null);
        Promise.resolve(saveRecords).finally(() => resolve({
          mock: false,
          accepted: results.some((item) => item.status === 'accept' || item.status === 'acceptWithAudio'),
          results,
          detail: res
        }));
      },
      fail(err) {
        console.warn('[订阅授权诊断] 微信授权请求失败', { requestId, source, requestedAt, errMsg: err && (err.errMsg || err.message) || String(err) });
        resolve({ mock: false, accepted: false, results: [], error: err });
      },
      complete() {
        releaseNativeRequest();
      }
      });
    } catch (err) {
      releaseNativeRequest();
      resolve({ mock: false, accepted: false, results: [], error: err });
    }
  });
}

module.exports = {
  REMINDER_OPTIONS,
  scanAndNotifyLocal,
  scanNow,
  listNotifications,
  markAsRead,
  markAllAsRead,
  deleteNotification,
  deleteReadNotifications,
  requestSubscribe,
  getSubscribeBatchKeys,
  isSubscribeBatchCompleted
};
