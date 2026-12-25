const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;

// 请替换为微信公众平台申请的订阅消息模板 ID
const TEMPLATE_REMINDER = process.env.TEMPLATE_REMINDER || '';
const TEMPLATE_OVERDUE = process.env.TEMPLATE_OVERDUE || '';
const LOCK_TTL_MS = 10 * 60 * 1000;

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

async function getSubscriptionAttemptRecord(openid, key, taskId, cycle) {
  const userRes = await db.collection('users').where({ openid }).limit(1).get();
  const userDoc = userRes.data && userRes.data[0];
  if (!userDoc) return { userDoc: null, record: null, attempts: 0 };
  const records = Array.isArray(userDoc.subscriptionRecords) ? userDoc.subscriptionRecords : [];
  const record = records.find((item) => item.key === key) || null;
  const attempts = record && Array.isArray(record.sendAttempts)
    ? (record.sendAttempts.find((item) => item.taskId === taskId && item.cycle === cycle) || {}).count || 0
    : 0;
  return { userDoc, record, attempts };
}

async function updateSubscriptionAttempt(openid, key, taskId, cycle, patch) {
  const userRes = await db.collection('users').where({ openid }).limit(1).get();
  const userDoc = userRes.data && userRes.data[0];
  if (!userDoc) {
    await db.collection('users').add({
      data: {
        openid,
        subscriptionRecords: [{
          key,
          sendAttempts: [{ taskId, cycle, count: patch.count || 0, ...patch }],
          updatedAt: Date.now()
        }],
        createdAt: Date.now(),
        updatedAt: Date.now()
      }
    });
    return;
  }
  const records = Array.isArray(userDoc.subscriptionRecords) ? [...userDoc.subscriptionRecords] : [];
  let recordIndex = records.findIndex((item) => item.key === key);
  const record = recordIndex >= 0 ? { ...records[recordIndex] } : { key };
  const attempts = Array.isArray(record.sendAttempts) ? [...record.sendAttempts] : [];
  const attemptIndex = attempts.findIndex((item) => item.taskId === taskId && item.cycle === cycle);
  const current = attemptIndex >= 0 ? attempts[attemptIndex] : { taskId, cycle, count: 0 };
  const nextAttempt = { ...current, ...patch };
  if (attemptIndex >= 0) attempts[attemptIndex] = nextAttempt;
  else attempts.push(nextAttempt);
  record.sendAttempts = attempts.slice(-100);
  record.updatedAt = Date.now();
  if (recordIndex >= 0) records[recordIndex] = record;
  else records.push(record);
  await db.collection('users').doc(userDoc._id).update({ data: { subscriptionRecords: records } });
}

async function ensureInAppNotification(task, reminderType, now) {
  const dedupeKey = `${reminderType}:${task._id}:${task.reminderCycle || 0}`;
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
    // 每个渠道分别记录成功状态。某个渠道失败时，只重试失败的渠道。
    if (!task[notificationField]) {
      await ensureInAppNotification(task, reminderType, now);
      await markTaskProgress(task._id, { [notificationField]: true });
    }

    if (!task[subscribeField]) {
      if (!templateId) {
        // 配置缺失不代表发送成功；保留待发送状态，待配置修复后由后续扫描处理。
        console.error('[提醒扫描] 缺少订阅模板 ID，未发送微信消息', { taskId: task._id, reminderType });
        return false;
      } else {
        const authorizationKey = isOverdue ? 'taskOverdue' : 'taskReminder';
        const cycle = task.reminderCycle || 0;
        const attemptState = await getSubscriptionAttemptRecord(targetOpenId, authorizationKey, task._id, cycle);
        const maxAttempts = 3;
        if (attemptState.attempts >= maxAttempts) {
          console.warn('[提醒扫描] 已达到订阅消息最大重试次数，停止本周期发送', {
            taskId: task._id, reminderType, attempts: attemptState.attempts
          });
          await markTaskProgress(task._id, { [subscribeField]: true });
        } else {
        const nextAttemptCount = attemptState.attempts + 1;
        await updateSubscriptionAttempt(targetOpenId, authorizationKey, task._id, cycle, {
          count: nextAttemptCount,
          lastAttemptAt: now,
          lastSendStatus: 'pending'
        });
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
          const errorCode = String(sent.errCode || '');
          if (errorCode === '43101') {
            // 微信明确拒绝本次模板发送：停止对该任务无限重试，并记录发送拒绝事实。
            await updateSubscriptionAttempt(targetOpenId, authorizationKey, task._id, cycle, {
              count: nextAttemptCount,
              lastSendStatus: 'refused',
              lastSendErrorCode: errorCode,
              lastSendErrorAt: now
            });
            await markTaskProgress(task._id, { [subscribeField]: true });
            console.warn('[提醒扫描] 微信拒绝发送，停止本周期重复尝试', { taskId: task._id, reminderType, errCode: errorCode });
          } else {
            console.warn('[提醒扫描] 订阅消息临时失败，保留重试机会', {
              taskId: task._id,
              reminderType,
              reason: sent.reason || sent.errMsg || 'send_failed'
            });
            await updateSubscriptionAttempt(targetOpenId, authorizationKey, task._id, cycle, {
              count: nextAttemptCount,
              lastSendStatus: 'retryable_failure',
              lastSendErrorCode: errorCode,
              lastSendErrorAt: now
            });
            if (nextAttemptCount >= maxAttempts) {
              console.warn('[提醒扫描] 临时失败已达到最大重试次数，停止本周期发送', {
                taskId: task._id, reminderType, attempts: nextAttemptCount
              });
              await markTaskProgress(task._id, { [subscribeField]: true });
            } else {
              return false;
            }
          }
        } else {
          await updateSubscriptionAttempt(targetOpenId, authorizationKey, task._id, cycle, {
            count: nextAttemptCount,
            lastSendStatus: 'sent',
            lastSendAt: now
          });
          await markTaskProgress(task._id, { [subscribeField]: true });
        }
        }
      }
    }

    await markTaskProgress(task._id, { [doneField]: true });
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
  const PAGE_SIZE = 500;

  let remindedCount = 0;
  let overdueCount = 0;
  let failedCount = 0;
  let scannedCount = 0;
  let offset = 0;

  // 分页扫描全部未完成任务，避免任务量超过单次查询上限后长期漏提醒。
  while (true) {
    const res = await db.collection('tasks')
      .where({ status: _.neq('done') })
      .skip(offset)
      .limit(PAGE_SIZE)
      .get();
    const tasks = res.data || [];
    scannedCount += tasks.length;
    if (tasks.length === 0) break;

    for (const task of tasks) {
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

    if (tasks.length < PAGE_SIZE) break;
    offset += tasks.length;
  }

  const summary = { scanned: scannedCount, remindedCount, overdueCount, failedCount };
  console.info('[提醒扫描] 定时扫描结束', summary);
  return summary;
};
