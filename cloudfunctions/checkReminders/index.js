const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;

// 请替换为微信公众平台申请的订阅消息模板 ID
const TEMPLATE_REMINDER = process.env.TEMPLATE_REMINDER || '';
const TEMPLATE_OVERDUE = process.env.TEMPLATE_OVERDUE || '';

function formatDate(ts) {
  const d = new Date(ts + 8 * 3600 * 1000); // 转换为东八区显示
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
    const result = await cloud.openapi.subscribeMessage.send({
      touser,
      templateId,
      page,
      data
    });
    // 云开发接口返回对象可能包含 BigInt，不能直接交给 console 序列化。
    // 这里只记录稳定且可安全序列化的摘要，避免日志异常被误判为发送失败。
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

exports.main = async (event = {}) => {
  const wxContext = cloud.getWXContext();
  const source = wxContext.SOURCE || '';
  const clientSources = ['wx_client', 'wx_devtools', 'wx_http', 'wx_unknown'];
  const sourceChain = source.split(',').map((item) => item.trim()).filter(Boolean);
  const isClientCall = sourceChain.some((item) => clientSources.includes(item));

  // 先记录触发身份字段，便于核对云开发实际传入的定时事件格式。
  // 不记录完整 event，避免把任务或用户数据写入日志。
  console.info('[提醒扫描] 触发身份诊断', {
    eventType: event.Type || '',
    triggerName: event.TriggerName || '',
    source,
    sourceChain,
    isClientCall
  });

  // 微信云开发实际传入的定时事件类型为小写 timer；统一转小写后校验。
  // 仍同时校验触发器名称和服务端调用来源，拒绝客户端直接调用。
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
  const res = await db
    .collection('tasks')
    .where({ status: _.neq('done') })
    .limit(500)
    .get();

  let remindedCount = 0;
  let overdueCount = 0;

  for (const task of res.data) {
    const targetOpenId = task.assigneeId || task.creatorId;
    const detailPage = `pages/task-detail/task-detail?id=${task._id}`;
    if (!targetOpenId) {
      console.error('[提醒扫描] 任务缺少负责人和创建者 openid', { taskId: task._id });
    }

    // 1. 到期前提醒
    if (task.remindMinutes >= 0 && !task.reminded) {
      const remindAt = task.dueAt - task.remindMinutes * 60 * 1000;
      if (now >= remindAt && now <= task.dueAt) {
        await db.collection('tasks').doc(task._id).update({ data: { reminded: true } });
        await db.collection('notifications').add({
          data: {
            userId: targetOpenId,
            type: 'reminder',
            title: '任务即将到期提醒',
            content: `「${task.title}」即将于 ${formatDate(task.dueAt)} 截止。`,
            taskId: task._id,
            read: false,
            createdAt: now
          }
        });
        if (TEMPLATE_REMINDER && targetOpenId) {
          const recipientName = await getRecipientName(targetOpenId);

          await sendSubscribeMsg(
            targetOpenId,
            TEMPLATE_REMINDER,
            {
              thing20: { value: Array.from(task.title).slice(0, 20).join('') },
              thing29: { value: Array.from(recipientName).slice(0, 20).join('') },
              time25: { value: formatDate(task.dueAt) },
              time11: { value: formatDate(now) }
            },
            detailPage,
            'reminder'
          );
        }
        remindedCount += 1;
      }
    }

    // 2. 任务逾期提醒
    if (task.overdueRemind && !task.overdueNotified && now > task.dueAt) {
      await db.collection('tasks').doc(task._id).update({ data: { overdueNotified: true } });
      await db.collection('notifications').add({
        data: {
          userId: targetOpenId,
          type: 'overdue',
          title: '任务已逾期提醒',
          content: `「${task.title}」已超过截止时间（${formatDate(task.dueAt)}），请尽快完成。`,
          taskId: task._id,
          read: false,
          createdAt: now
        }
      });
      if (TEMPLATE_OVERDUE && targetOpenId) {
        const recipientName = await getRecipientName(targetOpenId);
        await sendSubscribeMsg(
          targetOpenId,
          TEMPLATE_OVERDUE,
          {
            thing1: { value: Array.from(task.title).slice(0, 20).join('') },
            thing2: { value: Array.from(recipientName).slice(0, 20).join('') },
            time3: { value: formatDate(task.dueAt) },
            phrase12: { value: '已逾期' }
          },
          detailPage,
          'overdue'
        );
      }
      overdueCount += 1;
    }
  }

  const summary = { scanned: res.data.length, remindedCount, overdueCount };
  console.info('[提醒扫描] 定时扫描结束', summary);
  return summary;
};
