const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;

// 请替换为微信公众平台申请的订阅消息模板 ID
const TEMPLATE_REMINDER = process.env.TEMPLATE_REMINDER || '';
const TEMPLATE_OVERDUE = process.env.TEMPLATE_OVERDUE || '';
const LOCK_TTL_MS = 10 * 60 * 1000;

// 临时失败重试测试开关：仅匹配指定任务和提醒类型时生效。
const RETRY_TEST_TASK_ID = process.env.RETRY_TEST_TASK_ID || '';
const RETRY_TEST_TYPE = process.env.RETRY_TEST_TYPE || '';
const RETRY_TEST_MARKER_FIELD = 'reminderRetryTestFailedAt';

function formatDate(ts) {
  const d = new Date(ts + 8 * 3600 * 1000);
  const pad = (n) => (n < 10 ? `0${n}` : `${n}`);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

async function getRecipientName(openid) {
  try {
    const { data } = await db.collection('users')
      .where({ openid })
      .field({ name: true })
      .limit(1)
      .get();
    const name = (data[0] && data[0].name || '').trim();
    if (name) return name;
  } catch (err) {
    console.warn('查询提醒接收人姓名失败:', err.message || err.errMsg);
  }
  return '任务负责人';
}

function maskOpenId(openid) {
  if (!openid || typeof openid !== 'string') return '缺失';
  return `***${openid.slice(-4)}`;
}

async function sendSubscribeMsg(touser, templateId, data, page, reminderType) {
  if (!templateId) {
    console.error('[订阅消息] 未发送：云函数环境变量缺少模板 ID', { reminderType });
    return { ok: false, reason: 'missing_template_id' };
  }
  if (!touser) {
    console.error('[订阅消息] 未发送：任务没有负责人 openid', { reminderType });
    return { ok: false, reason: 'missing_recipient' };
  }

  try {
    const result = await cloud.openapi.subscribeMessage.send({ touser, templateId, page, data });
    console.info('[订阅消息] 微信接口调用成功', {
      reminderType,
      recipient: maskOpenId(touser),
      templateId,
      errCode: result && result.errCode !== undefined ? String(result.errCode) : ''
    });
    return { ok: true };
  } catch (err) {
    console.error('[订阅消息] 微信接口发送失败', {
      reminderType,
      recipient: maskOpenId(touser),
      templateId,
      errCode: err.errCode || err.code || '',
      errMsg: err.errMsg || err.message || String(err)
    });
    return {
      ok: false,
      errCode: err.errCode || err.code || '',
      errMsg: err.errMsg || err.message || String(err)
    };
  }
}

// 通过任务文档上的短租约抢占处理权，避免多个定时扫描同时处理同一任务。
// 租约到期后可被后续扫描接管，云函数意外中断不会永久锁住任务。
async function claimTask(taskId, now) {
  const result = await db.collection('tasks').where(_.and([
    { _id: taskId, status: _.neq('done') },
    _.or([
      { reminderLockUntil: _.exists(false) },
      { reminderLockUntil: _.lte(now) }
    ])
  ])).update({
    data: {
      reminderLockUntil: now + LOCK_TTL_MS
    }
  });
  return Boolean(result.stats && result.stats.updated > 0);
}

async function markTaskProgress(taskId, data) {
  await db.collection('tasks').doc(taskId).update({ data });
}

async function ensureInAppNotification(task, reminderType, now) {
  const dedupeKey = `${reminderType}:${task._id}`;
  const existing = await db.collection('notifications')
    .where({ dedupeKey })
    .limit(1)
    .get();
  if (existing.data && existing.data.length) return;

  const isOverdue = reminderType === 'overdue';
  await db.collection('notifications').add({
    data: {
      dedupeKey,
      userId: task.assigneeId || task.creatorId,
      type: reminderType,
      title: isOverdue ? '任务已逾期提醒' : '任务即将到期提醒',
      content: isOverdue
        ? `「${task.title}」已超过截止时间（${formatDate(task.dueAt)}），请尽快完成。`
        : `「${task.title}」即将于 ${formatDate(task.dueAt)} 截止。`,
      taskId: task._id,
      read: false,
      createdAt: now
    }
  });
}

async function processReminder(task, reminderType, now) {
  const isOverdue = reminderType === 'overdue';
  const doneField = isOverdue ? 'overdueNotified' : 'reminded';
  const notificationField = isOverdue ? 'overdueNotificationSent' : 'reminderNotificationSent';
  const subscribeField = isOverdue ? 'overdueSubscribeSent' : 'reminderSubscribeSent';
  const templateId = isOverdue ? TEMPLATE_OVERDUE : TEMPLATE_REMINDER;
  const targetOpenId = task.assigneeId || task.creatorId;
  const detailPage = `pages/task-detail/task-detail?id=${task._id}`;

  if (task[doneField]) return false;
  if (!targetOpenId) {
    console.error('[提醒扫描] 任务缺少负责人和创建者 openid', { taskId: task._id, reminderType });
    return false;
  }
  if (!(await claimTask(task._id, now))) {
    console.info('[提醒扫描] 任务正在由其他扫描处理，跳过', { taskId: task._id, reminderType });
    return false;
  }

  let completed = false;
  try {
    // 临时测试：对指定任务、指定提醒类型仅模拟一次失败；下一轮扫描恢复真实发送。
    if (
      RETRY_TEST_TASK_ID === task._id &&
      RETRY_TEST_TYPE === reminderType &&
      !task[RETRY_TEST_MARKER_FIELD]
    ) {
      await markTaskProgress(task._id, { [RETRY_TEST_MARKER_FIELD]: now });
      console.warn('[提醒重试测试] 已按指定条件模拟首次失败', { taskId: task._id, reminderType });
      return false;
    }

    // 每个渠道分别记录成功状态。某个渠道失败时，只重试失败的渠道。
    if (!task[notificationField]) {
      await ensureInAppNotification(task, reminderType, now);
      await markTaskProgress(task._id, { [notificationField]: true });
    }

    if (!task[subscribeField]) {
      if (!templateId) {
        // 未配置模板时维持原有行为：只发送站内通知，不阻塞提醒完成。
        console.warn('[提醒扫描] 未配置订阅模板，跳过微信消息', { taskId: task._id, reminderType });
        await markTaskProgress(task._id, { [subscribeField]: true });
      } else {
        const recipientName = await getRecipientName(targetOpenId);
        const messageData = isOverdue
          ? {
              thing1: { value: Array.from(task.title).slice(0, 20).join('') },
              thing2: { value: Array.from(recipientName).slice(0, 20).join('') },
              time3: { value: formatDate(task.dueAt) },
              phrase12: { value: '已逾期' }
            }
          : {
              thing20: { value: Array.from(task.title).slice(0, 20).join('') },
              thing29: { value: Array.from(recipientName).slice(0, 20).join('') },
              time25: { value: formatDate(task.dueAt) },
              time11: { value: formatDate(now) }
            };
        const sent = await sendSubscribeMsg(
          targetOpenId,
          templateId,
          messageData,
          detailPage,
          reminderType
        );
        if (!sent.ok) {
          console.warn('[提醒扫描] 订阅消息未成功，保留重试机会', {
            taskId: task._id,
            reminderType,
            reason: sent.reason || sent.errMsg || 'send_failed'
          });
          return false;
        }
        await markTaskProgress(task._id, { [subscribeField]: true });
      }
    }

    await markTaskProgress(task._id, {
      [doneField]: true,
      ...(RETRY_TEST_TASK_ID === task._id && RETRY_TEST_TYPE === reminderType
        ? { [RETRY_TEST_MARKER_FIELD]: _.remove() }
        : {})
    });
    completed = true;
    return true;
  } catch (err) {
    console.error('[提醒扫描] 单条任务提醒处理失败，将在后续扫描重试', {
      taskId: task._id,
      reminderType,
      errMsg: err.errMsg || err.message || String(err)
    });
    return false;
  } finally {
    // 释放租约；若释放失败，租约也会在超时后自动失效。
    try {
      await markTaskProgress(task._id, { reminderLockUntil: 0 });
    } catch (releaseErr) {
      console.warn('[提醒扫描] 释放任务锁失败，等待租约超时恢复', {
        taskId: task._id,
        reminderType,
        errMsg: releaseErr.errMsg || releaseErr.message || String(releaseErr)
      });
    }
    if (!completed) {
      console.info('[提醒扫描] 提醒尚未完成，保留后续重试', { taskId: task._id, reminderType });
    }
  }
}

exports.main = async (event = {}) => {
  const wxContext = cloud.getWXContext();
  const source = wxContext.SOURCE || '';
  const clientSources = ['wx_client', 'wx_devtools', 'wx_http', 'wx_unknown'];
  const sourceChain = source.split(',').map((item) => item.trim()).filter(Boolean);
  const isClientCall = sourceChain.some((item) => clientSources.includes(item));

  console.info('[提醒扫描] 触发身份诊断', {
    eventType: event.Type || '',
    triggerName: event.TriggerName || '',
    source,
    sourceChain,
    isClientCall
  });

  const eventType = String(event.Type || '').toLowerCase();
  if (
    eventType !== 'timer' ||
    event.TriggerName !== 'taskReminderTimer' ||
    !source ||
    isClientCall
  ) {
    throw new Error('提醒扫描仅允许由服务端定时触发器执行');
  }

  console.info('[提醒扫描] 定时扫描开始', {
    source,
    triggerName: event.TriggerName || '',
    reminderTemplateConfigured: Boolean(TEMPLATE_REMINDER),
    overdueTemplateConfigured: Boolean(TEMPLATE_OVERDUE)
  });

  const now = Date.now();
  const res = await db.collection('tasks')
    .where({ status: _.neq('done') })
    .limit(500)
    .get();

  let remindedCount = 0;
  let overdueCount = 0;
  let failedCount = 0;

  for (const task of res.data) {
    try {
      if (task.remindMinutes >= 0 && !task.reminded) {
        const remindAt = task.dueAt - task.remindMinutes * 60 * 1000;
        if (now >= remindAt && now <= task.dueAt) {
          if (await processReminder(task, 'reminder', now)) remindedCount += 1;
          else failedCount += 1;
        }
      }

      if (task.overdueRemind && !task.overdueNotified && now > task.dueAt) {
        if (await processReminder(task, 'overdue', now)) overdueCount += 1;
        else failedCount += 1;
      }
    } catch (err) {
      failedCount += 1;
      console.error('[提醒扫描] 任务扫描异常', {
        taskId: task._id,
        errMsg: err.errMsg || err.message || String(err)
      });
    }
  }

  const summary = { scanned: res.data.length, remindedCount, overdueCount, failedCount };
  console.info('[提醒扫描] 定时扫描结束', summary);
  return summary;
};
