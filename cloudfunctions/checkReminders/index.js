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

async function sendSubscribeMsg(touser, templateId, data, page) {
  if (!templateId || !touser) return;
  try {
    await cloud.openapi.subscribeMessage.send({
      touser,
      templateId,
      page,
      data
    });
  } catch (err) {
    console.warn('发送订阅消息失败:', touser, err.message);
  }
}

exports.main = async () => {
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
        await sendSubscribeMsg(
          targetOpenId,
          TEMPLATE_REMINDER,
          {
            thing1: { value: task.title.slice(0, 20) },
            time2: { value: formatDate(task.dueAt) },
            thing3: { value: '请及时处理您的任务' }
          },
          detailPage
        );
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
      await sendSubscribeMsg(
        targetOpenId,
        TEMPLATE_OVERDUE,
        {
          thing1: { value: task.title.slice(0, 20) },
          time2: { value: formatDate(task.dueAt) },
          thing3: { value: '任务已逾期，请尽快处理' }
        },
        detailPage
      );
      overdueCount += 1;
    }
  }

  return { scanned: res.data.length, remindedCount, overdueCount };
};
