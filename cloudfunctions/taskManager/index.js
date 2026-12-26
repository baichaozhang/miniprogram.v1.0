const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
const db = cloud.database();
const _ = db.command;

const INVITE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
// 任务指派与完成通知模板通过云函数环境变量配置，避免把部署配置写入代码。
const TEMPLATE_TASK_ASSIGNMENT = process.env.TEMPLATE_TASK_ASSIGNMENT || '';
const TEMPLATE_TASK_COMPLETED = process.env.TEMPLATE_TASK_COMPLETED || '';
const TEMPLATE_TASK_MENTION = process.env.TEMPLATE_TASK_MENTION || '';

function formatSubscribeTime(timestamp) {
  const date = new Date(timestamp || Date.now());
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Shanghai',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(date);
  const hour = parts.find((part) => part.type === 'hour').value;
  const minute = parts.find((part) => part.type === 'minute').value;
  return `${hour}:${minute}`;
}

function trimSubscribeValue(value, maxLength = 20) {
  return Array.from(String(value || '无')).slice(0, maxLength).join('');
}

function formatSubscribeDate(timestamp) {
  const date = new Date(timestamp || Date.now());
  const pad = (value) => (value < 10 ? `0${value}` : String(value));
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function maskOpenid(openid) {
  const value = String(openid || '');
  if (value.length <= 8) return value ? '已提供（短值）' : '';
  return value.slice(0, 4) + '****' + value.slice(-4);
}

async function sendTaskSubscribe(openid, templateId, data, page, label) {
  const logContext = {
    label,
    recipient: maskOpenid(openid),
    templateId: templateId || '',
    page: page || ''
  };
  if (!openid || !templateId) {
    console.warn('[任务通知] 跳过微信订阅消息', {
      ...logContext,
      reason: !openid ? 'missing_recipient' : 'missing_template_id'
    });
    return false;
  }
  console.info('[任务通知] 开始发送微信订阅消息', logContext);
  try {
    const result = await cloud.openapi.subscribeMessage.send({
      touser: openid,
      templateId,
      page,
      data
    });
    console.info('[任务通知] 微信订阅消息发送成功', {
      ...logContext,
      result: result || null
    });
    return true;
  } catch (err) {
    const errorCode = String(err.errCode || err.code || '');
    if (errorCode === '43101' && openid) {
      try {
        const userRes = await db.collection('users').where({ openid }).limit(1).get();
        const userDoc = userRes.data && userRes.data[0];
        if (userDoc) {
          const records = Array.isArray(userDoc.subscriptionRecords) ? [...userDoc.subscriptionRecords] : [];
          const key = templateId === TEMPLATE_TASK_COMPLETED
            ? 'taskCompleted'
            : templateId === TEMPLATE_TASK_MENTION
              ? 'taskMention'
              : 'taskAssignment';
          const index = records.findIndex((item) => item.key === key);
          const record = {
            ...(index >= 0 ? records[index] : { key, templateId }),
            lastSendStatus: 'refused',
            lastSendErrorCode: errorCode,
            lastSendErrorAt: Date.now()
          };
          if (index >= 0) records[index] = record;
          else records.push(record);
          await db.collection('users').doc(userDoc._id).update({ data: { subscriptionRecords: records } });
        }
      } catch (recordErr) {
        console.warn('[任务通知] 记录微信拒绝结果失败', {
          recipient: maskOpenid(openid),
          errMsg: recordErr.errMsg || recordErr.message || String(recordErr)
        });
      }
    }
    console.warn('[任务通知] 微信订阅消息发送失败，业务操作不受影响', {
      ...logContext,
      errCode: errorCode,
      errMsg: err.errMsg || err.message || String(err),
      errStack: err.stack || ''
    });
    return false;
  }
}


function createRandomCode(length = 8) {
  let code = '';
  for (let i = 0; i < length; i += 1) {
    code += INVITE_CHARS[Math.floor(Math.random() * INVITE_CHARS.length)];
  }
  return code;
}

async function generateUniqueInviteCode(existingInvites = []) {
  const localSet = new Set(existingInvites.map((i) => i.code));
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const code = createRandomCode(8);
    if (localSet.has(code)) continue;
    const dup = await db
      .collection('teams')
      .where(_.or([{ 'invites.code': code }, { inviteCode: code }]))
      .limit(1)
      .get();
    if (!dup.data.length) return code;
  }
  return `TP${String(Date.now()).slice(-6)}`;
}

function getFirstActiveCode(invites = []) {
  const active = invites.find((i) => i.status === 'active');
  return active ? active.code : '';
}

function isInvalidTempAvatar(url) {
  if (!url || typeof url !== 'string') return false;
  return /^(wxfile:\/\/|http:\/\/tmp\/|https:\/\/tmp\/|http:\/\/usr\/|https:\/\/usr\/|http:\/\/127\.0\.0\.1)/i.test(
    url
  );
}

function sanitizeAvatarUrl(url) {
  if (!url || typeof url !== 'string' || isInvalidTempAvatar(url)) return '';
  return url;
}

async function resolveTempAvatarMap(urls = []) {
  const cloudIds = [...new Set(urls.filter((u) => typeof u === 'string' && u.startsWith('cloud://')))];
  const map = new Map();
  if (!cloudIds.length) return map;

  for (let i = 0; i < cloudIds.length; i += 50) {
    const batch = cloudIds.slice(i, i + 50);
    try {
      const res = await cloud.getTempFileURL({ fileList: batch });
      (res.fileList || []).forEach((item) => {
        if (item.fileID && item.tempFileURL) {
          map.set(item.fileID, item.tempFileURL);
        }
      });
    } catch (err) {
      console.warn('getTempFileURL failed:', err.message);
    }
  }
  return map;
}

function isTeamAdmin(team, openid) {
  if (!team || !openid) return false;
  if (team.creatorId === openid) return true;
  return (team.members || []).some((m) => m.id === openid && m.role === 'admin');
}

async function assertTaskAccess(taskId, openid, mode = 'view') {
  if (!taskId) throw new Error('缺少任务 ID');
  const taskRes = await db.collection('tasks').doc(taskId).get();
  const task = taskRes.data;
  if (!task) throw new Error('任务不存在');

  if (task.scope !== 'team') {
    if (task.creatorId !== openid && task.assigneeId !== openid) {
      throw new Error('无权访问或操作该个人任务');
    }
    return { task, team: null };
  }

  const teamRes = await db.collection('teams').doc(task.teamId).get();
  const team = teamRes.data;
  if (!team) throw new Error('所属团队不存在');

  const isMember = (team.members || []).some((m) => m.id === openid);
  if (!isMember) {
    throw new Error('您不是该团队成员，无权访问此任务');
  }

  const isAdmin = isTeamAdmin(team, openid);
  if (mode === 'status') {
    if (task.assigneeId !== openid && task.creatorId !== openid && !isAdmin) {
      throw new Error('仅任务负责人、创建者或团队管理员可修改团队任务状态');
    }
  } else if (mode === 'edit') {
    if (task.creatorId !== openid && !isAdmin) {
      throw new Error('仅任务创建者或团队管理员可编辑该任务');
    }
  } else if (mode === 'delete') {
    if (task.creatorId !== openid && !isAdmin) {
      throw new Error('仅任务创建者或团队管理员可删除该团队任务');
    }
  }

  return { task, team };
}

async function withTeamAvatarSources(teams, openid) {
  // Sign only avatar uploads owned by members of the caller's teams.
  const allowedFiles = new Set();
  for (const team of teams) {
    const members = team.members || [];
    if (!openid || !members.some((member) => member.id === openid)) continue;

    for (const member of members) {
      const match = /^cloud:\/\/[^/]+\/avatars\/([\w-]+)_\d+\.[a-z0-9]+$/i.exec(member.avatarUrl || '');
      if (match && match[1] === member.id) {
        allowedFiles.add(member.avatarUrl);
      }
    }
  }

  const sources = new Map();
  const files = [...allowedFiles];
  for (let offset = 0; offset < files.length; offset += 50) {
    try {
      const { fileList } = await cloud.getTempFileURL({ fileList: files.slice(offset, offset + 50) });
      for (const file of fileList) {
        if (file.status === 0 && file.tempFileURL) {
          sources.set(file.fileID, file.tempFileURL);
        } else {
          console.warn('团队头像链接获取失败:', file.status, file.errMsg);
        }
      }
    } catch (err) {
      console.warn('团队头像链接获取失败:', err.message || err.errMsg);
    }
  }

  return teams.filter((team) => openid && (team.members || []).some((member) => member.id === openid))
    .map((team) => ({
      ...team,
      id: team._id,
      members: team.members.map((member) => ({
        ...member,
        avatarSrc: /^cloud:\/\//i.test(member.avatarUrl || '') ? sources.get(member.avatarUrl) || '' : member.avatarUrl || ''
      }))
    }));
}

function buildDefaultUser(openid) {
  const now = Date.now();
  return {
    openid,
    name: '微信用户',
    role: '任务协作者',
    avatarUrl: '',
    avatarText: '微',
    createdAt: now,
    updatedAt: now
  };
}

function formatUserDoc(doc, openid) {
  const id = doc.openid || openid;
  const name = (doc.name || '微信用户').trim() || '微信用户';
  return {
    id,
    openid: id,
    name,
    role: doc.role || '任务协作者',
    avatarUrl: doc.avatarUrl || '',
    avatarText: doc.avatarText || name.slice(0, 1)
  };
}

async function getOrCreateUser(openid) {
  const res = await db
    .collection('users')
    .where({ openid })
    .limit(1)
    .get();

  if (res.data.length > 0) {
    return formatUserDoc(res.data[0], openid);
  }

  const newUser = buildDefaultUser(openid);
  await db.collection('users').add({ data: newUser });
  return formatUserDoc(newUser, openid);
}

exports.main = async (event) => {
  const { OPENID } = cloud.getWXContext();
  const { action, payload = {} } = event;

  switch (action) {
    case 'login':
    case 'getProfile': {
      const user = await getOrCreateUser(OPENID);
      const safeAvatar = sanitizeAvatarUrl(user.avatarUrl);
      const urlMap = await resolveTempAvatarMap([safeAvatar]);
      return {
        user: {
          ...user,
          avatarUrl: urlMap.get(safeAvatar) || safeAvatar
        }
      };
    }

    case 'updateProfile': {
      const current = await getOrCreateUser(OPENID);
      const nextName =
        typeof payload.name === 'string' && payload.name.trim()
          ? payload.name.trim().slice(0, 24)
          : current.name;
      const nextRole =
        typeof payload.role === 'string'
          ? payload.role.trim().slice(0, 30) || '任务协作者'
          : current.role;
      const incomingAvatar =
        typeof payload.avatarUrl === 'string' ? sanitizeAvatarUrl(payload.avatarUrl) : '';
      const nextAvatarUrl =
        typeof payload.avatarUrl === 'string'
          ? (incomingAvatar || (payload.avatarUrl === '' ? '' : sanitizeAvatarUrl(current.avatarUrl)))
          : sanitizeAvatarUrl(current.avatarUrl);
      const nextAvatarText = nextName.slice(0, 1);
      const now = Date.now();

      await db
        .collection('users')
        .where({ openid: OPENID })
        .update({
          data: {
            name: nextName,
            role: nextRole,
            avatarUrl: nextAvatarUrl,
            avatarText: nextAvatarText,
            updatedAt: now
          }
        });

      // 同步更新用户所在团队中的成员昵称与头像
      const teamsRes = await db
        .collection('teams')
        .where({ 'members.id': OPENID })
        .get();

      for (const team of teamsRes.data) {
        const nextMembers = (team.members || []).map((member) =>
          member.id === OPENID
            ? {
                ...member,
                name: nextName,
                avatarUrl: nextAvatarUrl,
                avatarText: nextAvatarText
              }
            : member
        );
        await db.collection('teams').doc(team._id).update({
          data: { members: nextMembers }
        });
      }

      const urlMap = await resolveTempAvatarMap([nextAvatarUrl]);
      return {
        user: {
          id: OPENID,
          openid: OPENID,
          name: nextName,
          role: nextRole,
          avatarUrl: urlMap.get(nextAvatarUrl) || nextAvatarUrl,
          avatarText: nextAvatarText
        }
      };
    }

    case 'listTasks': {
      const teamsRes = await db
        .collection('teams')
        .where({ 'members.id': OPENID })
        .get();
      const teamIds = teamsRes.data.map((t) => t._id);

      const taskCondition =
        teamIds.length > 0
          ? _.or([
              { scope: 'personal', creatorId: OPENID },
              { scope: 'team', teamId: _.in(teamIds) }
            ])
          : { scope: 'personal', creatorId: OPENID };

      const PAGE_SIZE = 100;
      const allTasks = [];
      let offset = 0;
      while (true) {
        const tasksRes = await db
          .collection('tasks')
          .where(taskCondition)
          .skip(offset)
          .limit(PAGE_SIZE)
          .get();
        const page = tasksRes.data || [];
        allTasks.push(...page);
        if (page.length < PAGE_SIZE) break;
        offset += page.length;
      }

      return {
        tasks: allTasks.map((t) => ({ ...t, id: t._id })),
        teams: teamsRes.data.map((t) => ({ ...t, id: t._id }))
      };
    }

    case 'getTask': {
      const { task } = await assertTaskAccess(payload.id, OPENID);
      const teamsRes = await db.collection('teams').where({ 'members.id': OPENID }).get();
      return {
        task: { ...task, id: task._id },
        teams: teamsRes.data.map((t) => ({ ...t, id: t._id }))
      };
    }

    case 'saveTask': {
      const now = Date.now();
      const user = await getOrCreateUser(OPENID);
      const scope = payload.scope || 'personal';
      if (scope !== 'personal' && scope !== 'team') throw new Error('任务类型无效');
      const resolvedAssigneeId = scope === 'team' ? payload.assigneeId || OPENID : OPENID;
      let targetTeam = null;

      if (scope === 'team') {
        if (!payload.teamId) throw new Error('请选择所属团队');
        const targetTeamRes = await db.collection('teams').doc(payload.teamId).get();
        targetTeam = targetTeamRes.data;
        if (!targetTeam) throw new Error('所属团队不存在');
        const members = targetTeam.members || [];
        if (!members.some((member) => member.id === OPENID)) throw new Error('您不是该团队成员，无权创建或编辑团队任务');
        if (!payload.id && !isTeamAdmin(targetTeam, OPENID)) throw new Error('仅团队创建者或管理员可以创建团队任务');
        if (!resolvedAssigneeId || !members.some((member) => member.id === resolvedAssigneeId)) {
          throw new Error('任务负责人必须是该团队的现有成员');
        }
      }

      if (payload.id) {
        const { task: existing } = await assertTaskAccess(payload.id, OPENID, 'edit');
        if (scope === 'team' && existing.teamId !== payload.teamId && !isTeamAdmin(targetTeam, OPENID)) {
          throw new Error('将任务转移到其他团队，仅目标团队创建者或管理员可以操作');
        }
        const dueChanged = existing.dueAt !== payload.dueAt || existing.remindMinutes !== payload.remindMinutes;
        const overdueSettingChanged = existing.overdueRemind !== payload.overdueRemind;
        const scheduleChanged = dueChanged || overdueSettingChanged;
        const reopeningCompletedTask = scope === 'team' && existing.scope === 'team' && existing.status === 'done';
        const reminderCycle = (existing.reminderCycle || 0) + (scheduleChanged || reopeningCompletedTask ? 1 : 0);

        let firstAssignedAt = existing.firstAssignedAt || 0;
        let assignmentHistory = Array.isArray(existing.assignmentHistory) ? [...existing.assignmentHistory] : [];
        if (scope === 'team') {
          const previousAssigneeId = existing.scope === 'team' ? existing.assigneeId : '';
          const assigneeChanged = previousAssigneeId !== resolvedAssigneeId || existing.scope !== 'team';
          const assigneeName = ((targetTeam.members || []).find((member) => member.id === resolvedAssigneeId) || {}).name || '团队成员';
          if (!firstAssignedAt && (existing.status !== 'done' || reopeningCompletedTask)) firstAssignedAt = now;
          if (assigneeChanged) {
            const activeIndex = assignmentHistory.findIndex((item) => !item.endedAt);
            if (activeIndex !== -1) {
              const active = assignmentHistory[activeIndex];
              assignmentHistory[activeIndex] = {
                ...active,
                endedAt: now,
                durationMs: Math.max(0, now - active.assignedAt),
                endReason: 'reassigned'
              };
            }
            if (existing.status !== 'done' || reopeningCompletedTask) {
              assignmentHistory.push({
                assigneeId: resolvedAssigneeId, assigneeName, assignedBy: OPENID,
                assignedAt: now, endedAt: 0, durationMs: 0, endReason: ''
              });
            }
          } else if (reopeningCompletedTask || !assignmentHistory.length && existing.status !== 'done') {
            // 旧任务仅从首次可确认的本次编辑开始统计，不补造过去的指派时间。
            assignmentHistory.push({
              assigneeId: resolvedAssigneeId, assigneeName, assignedBy: OPENID,
              assignedAt: now, endedAt: 0, durationMs: 0, endReason: ''
            });
          }
        }

        await db.collection('tasks').doc(payload.id).update({
          data: {
            title: payload.title,
            description: payload.description || '',
            scope,
            teamId: scope === 'team' ? payload.teamId : '',
            assigneeId: resolvedAssigneeId,
            firstAssignedAt: scope === 'team' ? firstAssignedAt : 0,
            assignmentHistory: scope === 'team' ? assignmentHistory : [],
            priority: payload.priority,
            dueAt: payload.dueAt,
            remindMinutes: payload.remindMinutes,
            overdueRemind: payload.overdueRemind,
            status: reopeningCompletedTask ? 'todo' : existing.status,
            completedAt: reopeningCompletedTask ? null : existing.completedAt || null,
            reminded: dueChanged || reopeningCompletedTask ? false : existing.reminded,
            overdueNotified: dueChanged || overdueSettingChanged || reopeningCompletedTask ? false : existing.overdueNotified,
            reminderNotificationSent: dueChanged || reopeningCompletedTask ? false : existing.reminderNotificationSent,
            overdueNotificationSent: dueChanged || overdueSettingChanged || reopeningCompletedTask ? false : existing.overdueNotificationSent,
            reminderSubscribeSent: dueChanged || reopeningCompletedTask ? false : existing.reminderSubscribeSent,
            overdueSubscribeSent: dueChanged || overdueSettingChanged || reopeningCompletedTask ? false : existing.overdueSubscribeSent,
            reminderCycle,
            reminderLockUntil: scheduleChanged || reopeningCompletedTask ? 0 : existing.reminderLockUntil || 0,
            updatedAt: now
          }
        });

        if (reopeningCompletedTask && resolvedAssigneeId && resolvedAssigneeId !== OPENID) {
          await db.collection('notifications').add({
            data: {
              userId: resolvedAssigneeId,
              type: 'team',
              title: '任务已重新指派给你',
              content: user.name + ' 更新了已完成任务，请重新处理：' + payload.title,
              taskId: payload.id,
              read: false,
              createdAt: now
            }
          });
          await sendTaskSubscribe(
            resolvedAssigneeId, TEMPLATE_TASK_ASSIGNMENT,
            {
              thing1: { value: trimSubscribeValue(payload.title) },
              name2: { value: trimSubscribeValue(user.name, 10) },
              date3: { value: formatSubscribeDate(payload.dueAt) },
              thing11: { value: trimSubscribeValue(payload.description || '请查看任务详情') }
            },
            'pages/task-detail/task-detail?id=' + payload.id,
            'task_assignment'
          );
        }
        return { id: payload.id };
      }

      const initialAssigneeName = scope === 'team'
        ? ((targetTeam.members || []).find((member) => member.id === resolvedAssigneeId) || {}).name || user.name
        : user.name;
      const addRes = await db.collection('tasks').add({
        data: {
          title: payload.title,
          description: payload.description || '',
          scope,
          teamId: scope === 'team' ? payload.teamId : '',
          assigneeId: resolvedAssigneeId,
          firstAssignedAt: scope === 'team' ? now : 0,
          assignmentHistory: scope === 'team' ? [{
            assigneeId: resolvedAssigneeId, assigneeName: initialAssigneeName, assignedBy: OPENID,
            assignedAt: now, endedAt: 0, durationMs: 0, endReason: ''
          }] : [],
          completionHistory: [],
          creatorId: OPENID,
          creatorName: user.name,
          priority: payload.priority || 'medium',
          status: 'todo',
          dueAt: payload.dueAt,
          remindMinutes: payload.remindMinutes !== undefined ? payload.remindMinutes : 30,
          overdueRemind: payload.overdueRemind !== undefined ? payload.overdueRemind : true,
          reminded: false,
          overdueNotified: false,
          comments: [],
          createdAt: now,
          updatedAt: now
        }
      });

      if (scope === 'team' && resolvedAssigneeId && resolvedAssigneeId !== OPENID) {
        await db.collection('notifications').add({
          data: {
            userId: resolvedAssigneeId, type: 'team', title: '收到新的团队任务指派',
            content: `${user.name} 在团队中指派给你：${payload.title}`,
            taskId: addRes._id, read: false, createdAt: now
          }
        });
        await sendTaskSubscribe(
          resolvedAssigneeId, TEMPLATE_TASK_ASSIGNMENT,
          {
            thing1: { value: trimSubscribeValue(payload.title) },
            name2: { value: trimSubscribeValue(user.name, 10) },
            date3: { value: formatSubscribeDate(payload.dueAt) },
            thing11: { value: trimSubscribeValue(payload.description || '请查看任务详情') }
          },
          `pages/task-detail/task-detail?id=${addRes._id}`,
          'task_assignment'
        );
      }
      return { id: addRes._id };
    }

    case 'updateStatus': {
      if (!['todo', 'doing', 'done'].includes(payload.status)) {
        throw new Error('任务状态无效');
      }
      const { task } = await assertTaskAccess(payload.id, OPENID, 'status');
      const now = Date.now();
      const reopened = task.status === 'done' && payload.status !== 'done';
      const reminderCycle = (task.reminderCycle || 0) + (reopened ? 1 : 0);
      let assignmentHistory = Array.isArray(task.assignmentHistory) ? [...task.assignmentHistory] : [];
      let completionHistory = Array.isArray(task.completionHistory) ? [...task.completionHistory] : [];
      if (task.scope === 'team') {
        if (!task.firstAssignedAt && task.status !== 'done') {
          // 旧任务从本次可确认的状态操作开始记录，不补造历史时间。
          task.firstAssignedAt = now;
          const teamRes = await db.collection('teams').doc(task.teamId).get();
          const member = (teamRes.data.members || []).find((item) => item.id === task.assigneeId);
          assignmentHistory.push({
            assigneeId: task.assigneeId,
            assigneeName: member ? member.name : '团队成员',
            assignedBy: OPENID,
            assignedAt: now,
            endedAt: 0,
            durationMs: 0,
            endReason: ''
          });
        }
        if (payload.status === 'done' && task.status !== 'done') {
          const activeIndex = assignmentHistory.findIndex((item) => !item.endedAt);
          if (activeIndex !== -1) {
            const active = assignmentHistory[activeIndex];
            assignmentHistory[activeIndex] = {
              ...active,
              endedAt: now,
              durationMs: Math.max(0, now - active.assignedAt),
              endReason: 'completed'
            };
          }
          completionHistory.push({
            completedAt: now,
            completedBy: OPENID,
            cycleStartedAt: task.firstAssignedAt || 0,
            durationMs: task.firstAssignedAt ? Math.max(0, now - task.firstAssignedAt) : 0
          });
        } else if (reopened) {
          // 重新打开后开始新的负责人处理区间，保留此前所有完成和指派记录。
          const teamRes = await db.collection('teams').doc(task.teamId).get();
          const member = (teamRes.data.members || []).find((item) => item.id === task.assigneeId);
          if (!task.firstAssignedAt) task.firstAssignedAt = now;
          if (task.firstAssignedAt) {
            assignmentHistory.push({
              assigneeId: task.assigneeId,
              assigneeName: member ? member.name : '团队成员',
              assignedBy: OPENID,
              assignedAt: now,
              endedAt: 0,
              durationMs: 0,
              endReason: ''
            });
          }
        }
      }
      await db.collection('tasks').doc(payload.id).update({
        data: {
          status: payload.status,
          firstAssignedAt: task.scope === 'team' ? (task.firstAssignedAt || 0) : task.firstAssignedAt,
          assignmentHistory: task.scope === 'team' ? assignmentHistory : task.assignmentHistory,
          completionHistory: task.scope === 'team' ? completionHistory : task.completionHistory,
          completedAt: payload.status === 'done' && task.status !== 'done'
            ? now
            : reopened
              ? null
              : task.completedAt || null,
          reminded: reopened ? false : task.reminded,
          overdueNotified: reopened ? false : task.overdueNotified,
          reminderNotificationSent: reopened ? false : task.reminderNotificationSent,
          overdueNotificationSent: reopened ? false : task.overdueNotificationSent,
          reminderSubscribeSent: reopened ? false : task.reminderSubscribeSent,
          overdueSubscribeSent: reopened ? false : task.overdueSubscribeSent,
          reminderCycle,
          reminderLockUntil: reopened ? 0 : task.reminderLockUntil || 0,
          updatedAt: now
        }
      });

      // 仅在首次从未完成变为完成时通知创建者，避免重复切换状态产生重复通知。
      if (payload.status === 'done' && task.status !== 'done' && task.creatorId && task.creatorId !== OPENID) {
        const completer = await getOrCreateUser(OPENID);
        await db.collection('notifications').add({
          data: {
            userId: task.creatorId,
            type: 'taskCompleted',
            title: '团队任务已完成',
            content: `${completer.name} 已完成任务：${task.title}`,
            taskId: task._id,
            read: false,
            createdAt: now
          }
        });

        await sendTaskSubscribe(
          task.creatorId,
          TEMPLATE_TASK_COMPLETED,
          {
            thing1: { value: trimSubscribeValue(task.title) },
            name4: { value: trimSubscribeValue(completer.name, 10) },
            time5: { value: formatSubscribeTime(now) },
            thing2: { value: trimSubscribeValue(task.description || '任务已完成') }
          },
          `pages/task-detail/task-detail?id=${task._id}`,
          'task_completed'
        );
      }
      return { ok: true };
    }

    case 'addComment': {
      const { task, team } = await assertTaskAccess(payload.id, OPENID, 'view');
      const user = await getOrCreateUser(OPENID);
      const now = Date.now();
      const rawMentions = Array.isArray(payload.mentions) ? payload.mentions : [];
      const memberIdSet = new Set(((team && team.members) || []).map((m) => m.id));
      const seenIds = new Set();
      const cleanMentions = [];

      rawMentions.forEach((m) => {
        if (m && m.id && !seenIds.has(m.id) && (task.scope !== 'team' || memberIdSet.has(m.id))) {
          seenIds.add(m.id);
          cleanMentions.push({ id: m.id, name: m.name || '成员' });
        }
      });

      await db.collection('tasks').doc(payload.id).update({
        data: {
          comments: _.push({
            id: `c_${now}`,
            authorId: OPENID,
            authorName: user.name,
            content: payload.content,
            mentions: cleanMentions,
            createdAt: now
          }),
          updatedAt: now
        }
      });

      if (task.scope === 'team' && cleanMentions.length > 0) {
        for (const m of cleanMentions) {
          if (m.id === OPENID) continue;
          await db.collection('notifications').add({
            data: {
              userId: m.id,
              type: 'team',
              title: `${user.name} 在任务中 @ 了你`,
              content: `「${task.title}」：${String(payload.content || '').slice(0, 60)}`,
              taskId: task._id,
              read: false,
              createdAt: now
            }
          });
          await sendTaskSubscribe(m.id, TEMPLATE_TASK_MENTION, {
            name1: { value: trimSubscribeValue(task.title) },
            name3: { value: trimSubscribeValue(user.name, 10) },
            date4: { value: formatSubscribeDate(now) },
            thing2: { value: trimSubscribeValue(payload.content || '有人在任务中提到了你') }
          }, `pages/task-detail/task-detail?id=${task._id}`, 'task_mention');
        }
      }

      return { ok: true };
    }

    case 'deleteTask': {
      await assertTaskAccess(payload.id, OPENID, 'delete');
      await db.collection('tasks').doc(payload.id).remove();
      return { ok: true };
    }

    case 'listTeams': {
      const teamsRes = await db.collection('teams').where({ 'members.id': OPENID }).get();
      const teamIds = teamsRes.data.map((t) => t._id);
      const memberIds = [
        ...new Set(
          teamsRes.data.flatMap((t) => (t.members || []).map((m) => m.id).filter(Boolean))
        )
      ];

      let userMap = new Map();
      if (memberIds.length > 0) {
        const usersRes = await db
          .collection('users')
          .where({ openid: _.in(memberIds) })
          .limit(200)
          .get();
        usersRes.data.forEach((u) => {
          userMap.set(u.openid, u);
        });
      }

      const rawAvatars = [];
      const hydratedTeams = teamsRes.data.map((t) => {
        const members = (t.members || []).map((m) => {
          const u = userMap.get(m.id);
          const name = (u && u.name) || m.name || '成员';
          const avatarUrl = sanitizeAvatarUrl((u && u.avatarUrl) || m.avatarUrl || '');
          if (avatarUrl) rawAvatars.push(avatarUrl);
          return {
            ...m,
            name,
            avatarText: (u && u.avatarText) || m.avatarText || name.slice(0, 1),
            avatarUrl
          };
        });
        return { ...t, id: t._id, members };
      });

      const urlMap = await resolveTempAvatarMap(rawAvatars);
      const teams = hydratedTeams.map((t) => ({
        ...t,
        members: t.members.map((m) => ({
          ...m,
          avatarUrl: urlMap.get(m.avatarUrl) || m.avatarUrl
        }))
      }));

      let tasks = [];
      if (teamIds.length > 0) {
        const tasksRes = await db
          .collection('tasks')
          .where({ scope: 'team', teamId: _.in(teamIds) })
          .get();
        tasks = tasksRes.data.map((t) => ({ ...t, id: t._id }));
      }
      return {
        teams,
        tasks
      };
    }

    case 'createTeam': {
      const now = Date.now();
      const user = await getOrCreateUser(OPENID);
      const inviteCode = await generateUniqueInviteCode();
      const firstInvite = {
        code: inviteCode,
        status: 'active',
        createdBy: OPENID,
        createdByName: user.name,
        createdAt: now
      };
      const res = await db.collection('teams').add({
        data: {
          name: payload.name,
          description: payload.description || '高效协作，准时交付',
          inviteCode,
          invites: [firstInvite],
          inviteVersion: 1,
          creatorId: OPENID,
          creatorName: user.name,
          createdAt: now,
          members: [
            {
              id: OPENID,
              name: user.name,
              role: 'admin',
              roleLabel: '管理员',
              avatarUrl: user.avatarUrl || '',
              avatarText: user.avatarText
            }
          ]
        }
      });
      return { id: res._id, inviteCode, invite: firstInvite };
    }

    case 'createInvite': {
      const teamRes = await db.collection('teams').doc(payload.teamId).get();
      const team = teamRes.data;
      if (!team) throw new Error('团队不存在');
      if (!isTeamAdmin(team, OPENID)) {
        throw new Error('仅团队创建者或管理员可生成邀请码');
      }

      const currentInvites = Array.isArray(team.invites) ? [...team.invites] : [];
      const activeCount = currentInvites.filter((i) => i.status === 'active').length;
      if (activeCount >= 10) {
        throw new Error('待使用邀请码已达上限（10个），请先使用或作废旧邀请码');
      }

      const user = await getOrCreateUser(OPENID);
      const code = await generateUniqueInviteCode(currentInvites);
      const newInvite = {
        code,
        status: 'active',
        createdBy: OPENID,
        createdByName: user.name,
        createdAt: Date.now()
      };
      const nextInvites = [newInvite, ...currentInvites];
      const nextActiveCode = getFirstActiveCode(nextInvites);

      await db.collection('teams').doc(team._id).update({
        data: {
          invites: nextInvites,
          inviteCode: nextActiveCode,
          inviteVersion: (team.inviteVersion || 0) + 1
        }
      });

      return { invite: newInvite, inviteCode: nextActiveCode };
    }

    case 'revokeInvite': {
      const teamRes = await db.collection('teams').doc(payload.teamId).get();
      const team = teamRes.data;
      if (!team) throw new Error('团队不存在');
      if (!isTeamAdmin(team, OPENID)) {
        throw new Error('仅团队创建者或管理员可作废邀请码');
      }

      const code = (payload.code || '').trim().toUpperCase();
      const currentInvites = Array.isArray(team.invites) ? team.invites : [];
      const nextInvites = currentInvites.filter(
        (i) => !(i.code === code && i.status === 'active')
      );
      const nextActiveCode = getFirstActiveCode(nextInvites);

      await db.collection('teams').doc(team._id).update({
        data: {
          invites: nextInvites,
          inviteCode: nextActiveCode,
          inviteVersion: (team.inviteVersion || 0) + 1
        }
      });

      return { ok: true, inviteCode: nextActiveCode };
    }

    case 'joinTeam': {
      const code = (payload.inviteCode || '').trim().toUpperCase();
      if (!code) throw new Error('请输入团队邀请码');

      const found = await db
        .collection('teams')
        .where(_.or([{ 'invites.code': code }, { inviteCode: code }]))
        .limit(1)
        .get();

      if (!found.data.length) throw new Error('未找到对应邀请码，请核对后重试');
      const team = found.data[0];

      const alreadyIn = (team.members || []).some((m) => m.id === OPENID);
      if (alreadyIn) {
        throw new Error('您已在该团队中');
      }

      const now = Date.now();
      const user = await getOrCreateUser(OPENID);
      let nextInvites = Array.isArray(team.invites) ? [...team.invites] : null;

      if (nextInvites) {
        const inviteIdx = nextInvites.findIndex((i) => i.code === code);
        if (inviteIdx === -1) {
          throw new Error('邀请码无效或已失效');
        }
        if (nextInvites[inviteIdx].status !== 'active') {
          throw new Error('该邀请码已被使用，请向团队管理员获取新邀请码');
        }
        nextInvites[inviteIdx] = {
          ...nextInvites[inviteIdx],
          status: 'used',
          usedBy: OPENID,
          usedByName: user.name,
          usedAt: now
        };
      } else {
        // 兼容旧版未启用 invites 数组的团队：首次使用后即标记为已使用
        if (team.inviteCode !== code) {
          throw new Error('邀请码无效或已被使用');
        }
        nextInvites = [
          {
            code,
            status: 'used',
            createdBy: team.creatorId || '',
            createdByName: team.creatorName || '管理员',
            createdAt: team.createdAt || now,
            usedBy: OPENID,
            usedByName: user.name,
            usedAt: now
          }
        ];
      }

      const nextMembers = [
        ...(team.members || []),
        {
          id: OPENID,
          name: user.name,
          role: 'member',
          roleLabel: '成员',
          avatarUrl: user.avatarUrl || '',
          avatarText: user.avatarText
        }
      ];
      const nextActiveCode = getFirstActiveCode(nextInvites);
      const casCondition =
        team.inviteVersion !== undefined
          ? { _id: team._id, inviteVersion: team.inviteVersion }
          : { _id: team._id, inviteVersion: _.exists(false) };

      const updateRes = await db
        .collection('teams')
        .where(casCondition)
        .update({
          data: {
            members: nextMembers,
            invites: nextInvites,
            inviteCode: nextActiveCode,
            inviteVersion: (team.inviteVersion || 0) + 1
          }
        });

      if (!updateRes.stats || updateRes.stats.updated === 0) {
        throw new Error('该邀请码已被他人抢先使用，请重新获取');
      }

      return { id: team._id };
    }

    case 'deleteTeam': {
      const teamRes = await db.collection('teams').doc(payload.teamId).get();
      const team = teamRes.data;
      if (!team) throw new Error('团队不存在');
      if (!isTeamAdmin(team, OPENID)) {
        throw new Error('仅团队创建者或管理员可删除团队');
      }

      await db.collection('tasks').where({ scope: 'team', teamId: team._id }).remove();
      await db.collection('teams').doc(team._id).remove();
      return { ok: true };
    }

    case 'leaveTeam': {
      const teamRes = await db.collection('teams').doc(payload.teamId).get();
      const team = teamRes.data;
      if (!team) throw new Error('团队不存在');
      if (team.creatorId === OPENID) {
        throw new Error('团队创建者不可退出，请使用解散团队');
      }
      const isMember = (team.members || []).some((m) => m.id === OPENID);
      if (!isMember) throw new Error('您不在该团队中');

      const nextMembers = (team.members || []).filter((m) => m.id !== OPENID);
      await db.collection('teams').doc(team._id).update({
        data: { members: nextMembers }
      });

      if (team.creatorId) {
        const now = Date.now();
        const assignedTasks = await db.collection('tasks').where({
          scope: 'team', teamId: team._id, assigneeId: OPENID, status: _.neq('done')
        }).get();
        const creator = (team.members || []).find((member) => member.id === team.creatorId);
        for (const task of assignedTasks.data || []) {
          const history = Array.isArray(task.assignmentHistory) ? [...task.assignmentHistory] : [];
          const activeIndex = history.findIndex((item) => !item.endedAt);
          if (activeIndex !== -1) {
            const active = history[activeIndex];
            history[activeIndex] = {
              ...active, endedAt: now,
              durationMs: Math.max(0, now - active.assignedAt),
              endReason: 'reassigned'
            };
          }
          history.push({
            assigneeId: team.creatorId,
            assigneeName: creator ? creator.name : team.creatorName || '团队创建者',
            assignedBy: OPENID,
            assignedAt: now,
            endedAt: 0,
            durationMs: 0,
            endReason: ''
          });
          await db.collection('tasks').doc(task._id).update({
            data: {
              assigneeId: team.creatorId,
              firstAssignedAt: task.firstAssignedAt || now,
              assignmentHistory: history,
              updatedAt: now
            }
          });
        }
      }

      return { ok: true };
    }

    case 'saveSubscriptionRecords': {
      const allowedKeys = new Set(['taskAssignment', 'taskCompleted', 'taskMention', 'taskReminder', 'taskOverdue']);
      const allowedStatuses = new Set(['accept', 'reject', 'ban', 'acceptWithAudio', 'unknown']);
      const records = Array.isArray(payload.records) ? payload.records : [];
      const source = ['profile', 'notification-guide'].includes(payload.source) ? payload.source : 'unknown';
      const requestId = typeof payload.requestId === 'string' ? payload.requestId.slice(0, 80) : '';
      const requestedAt = Number(payload.requestedAt) || Date.now();
      const recordedAt = Date.now();
      const cleanRecords = records.filter((item) =>
        item && allowedKeys.has(item.key) && allowedStatuses.has(item.status) &&
        typeof item.templateId === 'string' && item.templateId
      ).map((item) => ({
        key: item.key,
        templateId: item.templateId,
        status: item.status,
        updatedAt: recordedAt
      }));
      if (!cleanRecords.length) return { ok: true, saved: 0, eventsSaved: 0 };
      const userRes = await db.collection('users').where({ openid: OPENID }).limit(1).get();
      const existing = userRes.data[0] || null;
      const previous = existing && Array.isArray(existing.subscriptionRecords) ? existing.subscriptionRecords : [];
      const next = [...previous];
      cleanRecords.forEach((record) => {
        const index = next.findIndex((item) => item.key === record.key);
        if (index >= 0) next[index] = { ...next[index], ...record };
        else next.push(record);
      });
      const previousEvents = existing && Array.isArray(existing.subscriptionAuthorizationEvents)
        ? existing.subscriptionAuthorizationEvents : [];
      const newEvents = cleanRecords.map((record) => ({
        requestId,
        source,
        requestedAt,
        recordedAt,
        key: record.key,
        templateId: record.templateId,
        status: record.status
      }));
      const authorizationEvents = [...previousEvents, ...newEvents].slice(-100);
      if (existing) {
        await db.collection('users').doc(existing._id).update({
          data: { subscriptionRecords: next, subscriptionAuthorizationEvents: authorizationEvents, updatedAt: recordedAt }
        });
      } else {
        const user = buildDefaultUser(OPENID);
        await db.collection('users').add({
          data: { ...user, subscriptionRecords: cleanRecords, subscriptionAuthorizationEvents: authorizationEvents }
        });
      }
      console.info('[订阅授权诊断] 授权事件已保存', {
        recipient: maskOpenid(OPENID), requestId, source,
        requestedAt, eventsSaved: newEvents.length,
        results: newEvents.map((item) => ({ key: item.key, status: item.status }))
      });
      return { ok: true, saved: cleanRecords.length, eventsSaved: newEvents.length };
    }

    case 'listNotifications': {
      const PAGE_SIZE = 100;
      const allNotifications = [];
      let offset = 0;
      while (true) {
        const res = await db
          .collection('notifications')
          .where({ userId: OPENID })
          .orderBy('createdAt', 'desc')
          .skip(offset)
          .limit(PAGE_SIZE)
          .get();
        const page = res.data || [];
        allNotifications.push(...page);
        if (page.length < PAGE_SIZE) break;
        offset += page.length;
      }
      return {
        notifications: allNotifications.map((n) => ({ ...n, id: n._id }))
      };
    }

    case 'markNotificationRead': {
      if (payload.id) {
        await db
          .collection('notifications')
          .where({ _id: payload.id, userId: OPENID })
          .update({ data: { read: true } });
      }
      return { ok: true };
    }

    case 'markAllNotificationsRead': {
      await db
        .collection('notifications')
        .where({ userId: OPENID, read: false })
        .update({ data: { read: true } });
      return { ok: true };
    }

    case 'deleteNotification': {
      if (!payload.id) throw new Error('缺少通知 ID');
      const result = await db.collection('notifications')
        .where({ _id: payload.id, userId: OPENID })
        .remove();
      return { ok: true, deleted: result.stats ? result.stats.removed : 0 };
    }

    case 'deleteReadNotifications': {
      const result = await db.collection('notifications')
        .where({ userId: OPENID, read: true })
        .remove();
      return { ok: true, deleted: result.stats ? result.stats.removed : 0 };
    }

    default:
      throw new Error(`Unknown action: ${action}`);
  }
};
