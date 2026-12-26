const env = require('../config/env');
const storage = require('./storage');
const { getDueMeta, formatDateTime } = require('../utils/date');

const PRIORITY_MAP = {
  high: { label: '高优先级', short: '高', className: 'badge-danger' },
  medium: { label: '中优先级', short: '中', className: 'badge-warning' },
  low: { label: '低优先级', short: '低', className: 'badge-muted' }
};

const STATUS_MAP = {
  todo: { label: '待办', className: 'badge-primary' },
  doing: { label: '进行中', className: 'badge-warning' },
  done: { label: '已完成', className: 'badge-success' }
};

const REMINDER_LABELS = {
  '-1': '不提醒',
  '0': '截止时提醒',
  '15': '提前15分钟',
  '30': '提前30分钟',
  '60': '提前1小时',
  '1440': '提前1天'
};

function formatDuration(durationMs) {
  const totalMinutes = Math.max(0, Math.floor((Number(durationMs) || 0) / 60000));
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) return minutes ? `${days}天${hours}小时${minutes}分钟` : hours ? `${days}天${hours}小时` : `${days}天`;
  if (hours > 0) return minutes ? `${hours}小时${minutes}分钟` : `${hours}小时`;
  return `${minutes}分钟`;
}

function buildTaskDurationStats(task) {
  if (task.scope !== 'team') return null;
  const history = Array.isArray(task.assignmentHistory) ? task.assignmentHistory : [];
  const completions = Array.isArray(task.completionHistory) ? task.completionHistory : [];
  const firstAssignedAt = Number(task.firstAssignedAt) || 0;
  const endAt = task.status === 'done'
    ? (Number(task.completedAt) || (completions.length ? completions[completions.length - 1].completedAt : 0))
    : Date.now();
  const totalDurationMs = firstAssignedAt && endAt >= firstAssignedAt ? endAt - firstAssignedAt : 0;
  let changeCount = 0;
  for (let i = 1; i < history.length; i += 1) {
    if (history[i].assigneeId !== history[i - 1].assigneeId) changeCount += 1;
  }
  const records = history.map((item) => {
    const durationMs = Number(item.durationMs) || (item.endedAt ? Math.max(0, item.endedAt - item.assignedAt) : Math.max(0, Date.now() - item.assignedAt));
    return {
      ...item,
      durationText: formatDuration(durationMs),
      timeRangeText: `${formatDateTime(item.assignedAt)} - ${item.endedAt ? formatDateTime(item.endedAt) : '进行中'}`,
      isActive: !item.endedAt
    };
  }).reverse();
  return {
    totalDurationText: firstAssignedAt ? formatDuration(totalDurationMs) : '暂无历史数据',
    changeCount,
    records,
    hasHistory: Boolean(firstAssignedAt || history.length || completions.length)
  };
}

function enrichTask(task, teams) {
  const currentUser = storage.getCurrentUser();
  const team = task.scope === 'team' ? teams.find((t) => t.id === task.teamId) : null;
  let assigneeName = currentUser.name || '我';
  if (team && task.assigneeId) {
    const member = (team.members || []).find((m) => m.id === task.assigneeId);
    if (member) {
      assigneeName = member.name;
    } else if (task.assigneeId === currentUser.id) {
      assigneeName = currentUser.name;
    }
  } else if (
    task.scope === 'personal' ||
    (currentUser.id && task.assigneeId === currentUser.id) ||
    task.assigneeId === 'u_me'
  ) {
    assigneeName = currentUser.name || '我';
  }

  let creatorName = task.creatorName || '';
  if (currentUser.id && task.creatorId === currentUser.id) {
    creatorName = currentUser.name;
  } else if (team && task.creatorId) {
    const creatorMember = (team.members || []).find((m) => m.id === task.creatorId);
    if (creatorMember) {
      creatorName = creatorMember.name;
    }
  }
  if (!creatorName) {
    creatorName = task.scope === 'personal' ? currentUser.name || '我' : '团队成员';
  }

  const dueMeta = getDueMeta(task.dueAt, task.status, task.completedAt);
  const priorityInfo = PRIORITY_MAP[task.priority] || PRIORITY_MAP.medium;
  const statusInfo = STATUS_MAP[task.status] || STATUS_MAP.todo;

  let canUpdateStatus = true;
  let canEdit = true;
  let canDelete = true;
  if (task.scope === 'team') {
    const isAdmin = currentUser.id && team
      ? team.creatorId === currentUser.id ||
        (team.members || []).some((m) => m.id === currentUser.id && m.role === 'admin')
      : false;
    canUpdateStatus = Boolean(currentUser.id && (task.assigneeId === currentUser.id || task.creatorId === currentUser.id || isAdmin));
    canEdit = Boolean(currentUser.id && (isAdmin || task.creatorId === currentUser.id));
    canDelete = Boolean(currentUser.id && (isAdmin || task.creatorId === currentUser.id));
  }

  const enrichedComments = (task.comments || []).map((c) => {
    let roleLabel = '';
    let roleClass = '';
    if (task.scope === 'team') {
      if (c.authorId && c.authorId === task.assigneeId) {
        roleLabel = '负责人';
        roleClass = 'badge-primary';
      } else if (c.authorId && c.authorId === task.creatorId) {
        roleLabel = '创建者';
        roleClass = 'badge-team';
      } else {
        roleLabel = '成员';
        roleClass = 'badge-muted';
      }
    }
    return {
      ...c,
      roleLabel,
      roleClass
    };
  });

  return {
    ...task,
    teamName: team ? team.name : '个人任务',
    teamMembers: team ? team.members || [] : [],
    assigneeName,
    creatorName,
    canUpdateStatus,
    canEdit,
    canDelete,
    comments: enrichedComments,
    dueMeta,
    dueAtFormatted: formatDateTime(task.dueAt, true),
    priorityLabel: priorityInfo.label,
    priorityShort: priorityInfo.short,
    priorityClass: priorityInfo.className,
    statusLabel: statusInfo.label,
    statusClass: statusInfo.className,
    reminderLabel: REMINDER_LABELS[String(task.remindMinutes)] || '提前30分钟',
    durationStats: buildTaskDurationStats(task)
  };
}

async function callCloud(action, payload = {}) {
  try {
    const res = await wx.cloud.callFunction({
      name: 'taskManager',
      data: { action, payload }
    });
    if (res && res.result && res.result.error) {
      throw new Error(res.result.error);
    }
    return res.result;
  } catch (err) {
    const raw = (err && (err.message || err.errMsg)) || '云服务调用失败';
    const match = raw.match(/Error:\s*([^\r\n]+?)(?:\s+at\s|$)/);
    throw new Error(match ? match[1].trim() : raw);
  }
}

async function listTasks(filters = {}) {
  let rawTasks = [];
  let teams = [];

  if (env.useCloud) {
    const res = await callCloud('listTasks', filters);
    rawTasks = res.tasks || [];
    teams = res.teams || [];
  } else {
    rawTasks = storage.getTasks();
    teams = storage.getTeams();
  }

  let list = rawTasks.map((t) => enrichTask(t, teams));

  const { tab = 'all', keyword = '', teamId = '' } = filters;
  if (teamId) {
    list = list.filter((t) => t.teamId === teamId);
  }
  if (tab === 'personal') {
    list = list.filter((t) => t.scope === 'personal' && t.status !== 'done');
  } else if (tab === 'team') {
    list = list.filter((t) => t.scope === 'team' && t.status !== 'done');
  } else if (tab === 'overdue') {
    list = list.filter((t) => t.dueMeta.isOverdue);
  } else if (tab === 'done') {
    list = list.filter((t) => t.status === 'done');
  }

  if (keyword && keyword.trim()) {
    const kw = keyword.trim().toLowerCase();
    list = list.filter(
      (t) =>
        t.title.toLowerCase().includes(kw) ||
        (t.description && t.description.toLowerCase().includes(kw)) ||
        t.teamName.toLowerCase().includes(kw)
    );
  }

  // 排序：未完成任务置顶；未完成任务按逾期和截止时间排序；已完成任务按完成时间倒序
  list.sort((a, b) => {
    if (a.status !== 'done' && b.status === 'done') return -1;
    if (a.status === 'done' && b.status !== 'done') return 1;
    if (a.status === 'done' && b.status === 'done') {
      const completedA = Number(a.completedAt) || 0;
      const completedB = Number(b.completedAt) || 0;
      return completedB - completedA;
    }
    if (a.dueMeta.isOverdue && !b.dueMeta.isOverdue) return -1;
    if (!a.dueMeta.isOverdue && b.dueMeta.isOverdue) return 1;
    return a.dueAt - b.dueAt;
  });

  return list;
}

async function getTaskById(id) {
  if (env.useCloud) {
    const res = await callCloud('getTask', { id });
    return res.task ? enrichTask(res.task, res.teams || []) : null;
  }
  const tasks = storage.getTasks();
  const teams = storage.getTeams();
  const found = tasks.find((t) => t.id === id);
  return found ? enrichTask(found, teams) : null;
}

async function saveTask(taskData) {
  if (env.useCloud) return callCloud('saveTask', taskData);
  const tasks = storage.getTasks();
  const currentUser = storage.getCurrentUser();
  const teams = storage.getTeams();
  const now = Date.now();
  const scope = taskData.scope || 'personal';
  const assigneeId = scope === 'team' ? (taskData.assigneeId || currentUser.id) : currentUser.id;
  const team = scope === 'team' ? teams.find((item) => item.id === taskData.teamId) : null;
  const assigneeName = team
    ? ((team.members || []).find((member) => member.id === assigneeId) || {}).name || '团队成员'
    : currentUser.name;

  if (taskData.id) {
    const idx = tasks.findIndex((item) => item.id === taskData.id);
    if (idx !== -1) {
      const existing = tasks[idx];
      const dueChanged = existing.dueAt !== taskData.dueAt || existing.remindMinutes !== taskData.remindMinutes;
      const overdueSettingChanged = existing.overdueRemind !== taskData.overdueRemind;
      const scheduleChanged = dueChanged || overdueSettingChanged;
      let firstAssignedAt = existing.firstAssignedAt || 0;
      let assignmentHistory = Array.isArray(existing.assignmentHistory) ? [...existing.assignmentHistory] : [];
      if (scope === 'team') {
        const changed = existing.scope !== 'team' || existing.assigneeId !== assigneeId;
        if (!firstAssignedAt && existing.status !== 'done') firstAssignedAt = now;
        if (changed) {
          const activeIndex = assignmentHistory.findIndex((item) => !item.endedAt);
          if (activeIndex !== -1) {
            const active = assignmentHistory[activeIndex];
            assignmentHistory[activeIndex] = { ...active, endedAt: now, durationMs: Math.max(0, now - active.assignedAt), endReason: 'reassigned' };
          }
          if (existing.status !== 'done') {
            assignmentHistory.push({ assigneeId, assigneeName, assignedBy: currentUser.id, assignedAt: now, endedAt: 0, durationMs: 0, endReason: '' });
          }
        } else if (!assignmentHistory.length && existing.status !== 'done') {
          assignmentHistory.push({ assigneeId, assigneeName, assignedBy: currentUser.id, assignedAt: now, endedAt: 0, durationMs: 0, endReason: '' });
        }
      }
      const reopeningCompletedTask = scope === 'team' && existing.status === 'done';
      if (reopeningCompletedTask && !changed) {
        assignmentHistory.push({ assigneeId, assigneeName, assignedBy: currentUser.id, assignedAt: now, endedAt: 0, durationMs: 0, endReason: '' });
      }
      tasks[idx] = {
        ...existing, ...taskData, assigneeId,
        status: reopeningCompletedTask ? 'todo' : (taskData.status || existing.status),
        completedAt: reopeningCompletedTask ? null : existing.completedAt || null,
        firstAssignedAt: scope === 'team' ? (firstAssignedAt || (reopeningCompletedTask ? now : 0)) : 0,
        assignmentHistory: scope === 'team' ? assignmentHistory : [],
        reminded: dueChanged || reopeningCompletedTask ? false : existing.reminded,
        overdueNotified: scheduleChanged || reopeningCompletedTask ? false : existing.overdueNotified,
        reminderNotificationSent: dueChanged || reopeningCompletedTask ? false : existing.reminderNotificationSent,
        overdueNotificationSent: scheduleChanged || reopeningCompletedTask ? false : existing.overdueNotificationSent,
        reminderSubscribeSent: dueChanged || reopeningCompletedTask ? false : existing.reminderSubscribeSent,
        overdueSubscribeSent: scheduleChanged || reopeningCompletedTask ? false : existing.overdueSubscribeSent,
        reminderCycle: (existing.reminderCycle || 0) + (scheduleChanged || reopeningCompletedTask ? 1 : 0),
        reminderLockUntil: scheduleChanged || reopeningCompletedTask ? 0 : existing.reminderLockUntil || 0,
        updatedAt: now
      };
      storage.saveTasks(tasks);
      if (reopeningCompletedTask && assigneeId !== currentUser.id) {
        const notifs = storage.getNotifications();
        notifs.unshift({ id: `notif_reopen_${now}_${assigneeId}`, userId: assigneeId, type: 'team', title: '任务已重新指派给你', content: `${currentUser.name} 更新了已完成任务，请重新处理：${taskData.title}`, taskId: taskData.id, read: false, createdAt: now });
        storage.saveNotifications(notifs);
      }
      return tasks[idx];
    }
  }

  const newTask = {
    id: `task_${now}`, title: taskData.title, description: taskData.description || '',
    scope, teamId: scope === 'team' ? taskData.teamId : '', assigneeId,
    firstAssignedAt: scope === 'team' ? now : 0,
    assignmentHistory: scope === 'team' ? [{
      assigneeId, assigneeName, assignedBy: currentUser.id,
      assignedAt: now, endedAt: 0, durationMs: 0, endReason: ''
    }] : [],
    completionHistory: [],
    creatorId: currentUser.id, creatorName: currentUser.name,
    priority: taskData.priority || 'medium', status: taskData.status || 'todo',
    dueAt: taskData.dueAt,
    remindMinutes: taskData.remindMinutes !== undefined ? taskData.remindMinutes : 30,
    overdueRemind: taskData.overdueRemind !== undefined ? taskData.overdueRemind : true,
    reminded: false, overdueNotified: false, comments: [], createdAt: now, updatedAt: now
  };
  tasks.unshift(newTask);
  storage.saveTasks(tasks);
  if (newTask.scope === 'team') {
    const notifs = storage.getNotifications();
    notifs.unshift({
      id: `notif_${now}`, type: 'team', title: '新建团队协作任务',
      content: `在「${team ? team.name : '团队'}」中创建了任务：${newTask.title}`,
      taskId: newTask.id, read: false, createdAt: now
    });
    storage.saveNotifications(notifs);
  }
  return newTask;
}

async function updateTaskStatus(id, status) {
  if (env.useCloud) return callCloud('updateStatus', { id, status });
  const tasks = storage.getTasks();
  const idx = tasks.findIndex((item) => item.id === id);
  if (idx === -1) return null;
  const task = tasks[idx];
  const reopened = task.status === 'done' && status !== 'done';
  const newlyCompleted = status === 'done' && task.status !== 'done';
  const now = Date.now();
  if (task.scope === 'team') {
    task.assignmentHistory = Array.isArray(task.assignmentHistory) ? task.assignmentHistory : [];
    task.completionHistory = Array.isArray(task.completionHistory) ? task.completionHistory : [];
    if (!task.firstAssignedAt && task.status !== 'done') {
      // 旧任务从本次可确认的状态操作开始记录，不补造历史时间。
      task.firstAssignedAt = now;
      const team = storage.getTeams().find((item) => item.id === task.teamId);
      const member = team && (team.members || []).find((item) => item.id === task.assigneeId);
      task.assignmentHistory.push({
        assigneeId: task.assigneeId, assigneeName: member ? member.name : '团队成员',
        assignedBy: storage.getCurrentUser().id, assignedAt: now,
        endedAt: 0, durationMs: 0, endReason: ''
      });
    }
    if (newlyCompleted) {
      const activeIndex = task.assignmentHistory.findIndex((item) => !item.endedAt);
      if (activeIndex !== -1) {
        const active = task.assignmentHistory[activeIndex];
        task.assignmentHistory[activeIndex] = { ...active, endedAt: now, durationMs: Math.max(0, now - active.assignedAt), endReason: 'completed' };
      }
      task.completionHistory.push({
        completedAt: now, completedBy: storage.getCurrentUser().id,
        cycleStartedAt: task.firstAssignedAt || 0,
        durationMs: task.firstAssignedAt ? Math.max(0, now - task.firstAssignedAt) : 0
      });
    } else if (reopened) {
      if (!task.firstAssignedAt) task.firstAssignedAt = now;
      const team = storage.getTeams().find((item) => item.id === task.teamId);
      const member = team && (team.members || []).find((item) => item.id === task.assigneeId);
      task.assignmentHistory.push({
        assigneeId: task.assigneeId, assigneeName: member ? member.name : '团队成员',
        assignedBy: storage.getCurrentUser().id, assignedAt: now,
        endedAt: 0, durationMs: 0, endReason: ''
      });
    }
  }
  task.status = status;
  if (newlyCompleted) task.completedAt = now;
  else if (reopened) task.completedAt = null;
  if (reopened) {
    task.reminded = false;
    task.overdueNotified = false;
    task.reminderNotificationSent = false;
    task.overdueNotificationSent = false;
    task.reminderSubscribeSent = false;
    task.overdueSubscribeSent = false;
    task.reminderCycle = (task.reminderCycle || 0) + 1;
    task.reminderLockUntil = 0;
  }
  task.updatedAt = now;
  storage.saveTasks(tasks);
  return task;
}

async function toggleTaskDone(id) {
  const task = await getTaskById(id);
  if (!task) return null;
  const nextStatus = task.status === 'done' ? 'todo' : 'done';
  return updateTaskStatus(id, nextStatus);
}

async function addTaskComment(id, content, mentions = []) {
  if (env.useCloud) {
    return callCloud('addComment', { id, content, mentions });
  }
  const tasks = storage.getTasks();
  const currentUser = storage.getCurrentUser();
  const idx = tasks.findIndex((t) => t.id === id);
  if (idx !== -1) {
    const now = Date.now();
    const comments = tasks[idx].comments || [];
    comments.push({
      id: `c_${now}`,
      authorId: currentUser.id,
      authorName: currentUser.name,
      content,
      mentions,
      createdAt: now
    });
    tasks[idx].comments = comments;
    tasks[idx].updatedAt = now;
    storage.saveTasks(tasks);

    if (tasks[idx].scope === 'team' && Array.isArray(mentions) && mentions.length > 0) {
      const notifs = storage.getNotifications();
      mentions.forEach((m) => {
        if (m && m.id && m.id !== currentUser.id) {
          notifs.unshift({
            id: `notif_mention_${now}_${m.id}`,
            type: 'team',
            title: `${currentUser.name} 在任务中 @ 了你`,
            content: `「${tasks[idx].title}」：${String(content).slice(0, 60)}`,
            taskId: tasks[idx].id,
            read: false,
            createdAt: now
          });
        }
      });
      storage.saveNotifications(notifs);
    }

    return tasks[idx];
  }
  return null;
}

async function deleteTask(id) {
  if (env.useCloud) {
    return callCloud('deleteTask', { id });
  }
  const tasks = storage.getTasks().filter((t) => t.id !== id);
  storage.saveTasks(tasks);
  return true;
}

function createLocalInviteCode(existingTeams = []) {
  const chars = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const used = new Set();
  existingTeams.forEach((t) => {
    if (t.inviteCode) used.add(t.inviteCode);
    (t.invites || []).forEach((i) => used.add(i.code));
  });
  for (let attempt = 0; attempt < 12; attempt += 1) {
    let code = '';
    for (let i = 0; i < 8; i += 1) {
      code += chars[Math.floor(Math.random() * chars.length)];
    }
    if (!used.has(code)) return code;
  }
  return `TP${String(Date.now()).slice(-6)}`;
}

function normalizeTeamInvites(team) {
  if (Array.isArray(team.invites)) {
    return team.invites;
  }
  if (team.inviteCode) {
    return [
      {
        code: team.inviteCode,
        status: 'active',
        createdBy: team.creatorId || '',
        createdByName: team.creatorName || '管理员',
        createdAt: team.createdAt || Date.now()
      }
    ];
  }
  return [];
}

function isTeamManager(team, userId) {
  if (!team || !userId) return false;
  if (team.creatorId === userId) return true;
  return (team.members || []).some((m) => m.id === userId && m.role === 'admin');
}

async function listTeams() {
  let teams = [];
  let tasks = [];
  const currentUser = storage.getCurrentUser();
  if (env.useCloud) {
    const res = await callCloud('listTeams');
    teams = res.teams || [];
    tasks = res.tasks || [];
  } else {
    teams = storage.getTeams();
    tasks = storage.getTasks();
  }

  return teams.map((team) => {
    const teamTasks = tasks.filter((t) => t.scope === 'team' && t.teamId === team.id);
    const doneCount = teamTasks.filter((t) => t.status === 'done').length;
    const overdueCount = teamTasks.filter((t) => t.status !== 'done' && t.dueAt < Date.now()).length;
    const total = teamTasks.length;
    const invites = normalizeTeamInvites(team);
    const activeInvites = invites
      .filter((i) => i.status === 'active')
      .map((i) => ({ ...i, timeText: formatDateTime(i.createdAt) }));
    const usedInvites = invites
      .filter((i) => i.status === 'used')
      .map((i) => ({ ...i, usedAtText: formatDateTime(i.usedAt) }));
    const activeInviteCode = activeInvites.length > 0 ? activeInvites[0].code : '';

    return {
      ...team,
      inviteCode: activeInviteCode,
      activeInviteCode,
      activeInvites,
      usedInvites,
      isCreator: Boolean(currentUser.id && team.creatorId === currentUser.id),
      canManage: isTeamManager(team, currentUser.id),
      memberCount: (team.members || []).length,
      taskTotal: total,
      doneCount,
      overdueCount,
      completionRate: total > 0 ? Math.round((doneCount / total) * 100) : 0
    };
  });
}

async function getTeamById(id) {
  const teams = await listTeams();
  return teams.find((t) => t.id === id) || null;
}

async function createTeam(name, description) {
  if (env.useCloud) {
    return callCloud('createTeam', { name, description });
  }
  const teams = storage.getTeams();
  const currentUser = storage.getCurrentUser();
  const now = Date.now();
  const code = createLocalInviteCode(teams);
  const firstInvite = {
    code,
    status: 'active',
    createdBy: currentUser.id,
    createdByName: currentUser.name,
    createdAt: now
  };
  const newTeam = {
    id: `team_${now}`,
    name,
    description: description || '高效协作，准时交付',
    inviteCode: code,
    invites: [firstInvite],
    creatorId: currentUser.id,
    creatorName: currentUser.name,
    createdAt: now,
    members: [
      {
        id: currentUser.id,
        name: currentUser.name,
        role: 'admin',
        roleLabel: '管理员',
        avatarUrl: currentUser.avatarUrl || '',
        avatarText: currentUser.avatarText || currentUser.name.slice(0, 1)
      }
    ]
  };
  teams.unshift(newTeam);
  storage.saveTeams(teams);
  return newTeam;
}

async function createTeamInvite(teamId) {
  if (env.useCloud) {
    return callCloud('createInvite', { teamId });
  }
  const teams = storage.getTeams();
  const currentUser = storage.getCurrentUser();
  const idx = teams.findIndex((t) => t.id === teamId);
  if (idx === -1) throw new Error('团队不存在');
  if (!isTeamManager(teams[idx], currentUser.id)) {
    throw new Error('仅团队创建者或管理员可生成邀请码');
  }

  const invites = normalizeTeamInvites(teams[idx]);
  if (invites.filter((i) => i.status === 'active').length >= 10) {
    throw new Error('待使用邀请码已达上限（10个），请先使用或作废旧邀请码');
  }

  const code = createLocalInviteCode(teams);
  const newInvite = {
    code,
    status: 'active',
    createdBy: currentUser.id,
    createdByName: currentUser.name,
    createdAt: Date.now()
  };
  teams[idx].invites = [newInvite, ...invites];
  teams[idx].inviteCode = code;
  storage.saveTeams(teams);
  return { invite: newInvite, inviteCode: code };
}

async function revokeTeamInvite(teamId, code) {
  if (env.useCloud) {
    return callCloud('revokeInvite', { teamId, code });
  }
  const teams = storage.getTeams();
  const currentUser = storage.getCurrentUser();
  const idx = teams.findIndex((t) => t.id === teamId);
  if (idx === -1) throw new Error('团队不存在');
  if (!isTeamManager(teams[idx], currentUser.id)) {
    throw new Error('仅团队创建者或管理员可作废邀请码');
  }

  const normalizedCode = (code || '').trim().toUpperCase();
  const nextInvites = normalizeTeamInvites(teams[idx]).filter(
    (i) => !(i.code === normalizedCode && i.status === 'active')
  );
  const nextActive = nextInvites.find((i) => i.status === 'active');
  teams[idx].invites = nextInvites;
  teams[idx].inviteCode = nextActive ? nextActive.code : '';
  storage.saveTeams(teams);
  return { ok: true, inviteCode: teams[idx].inviteCode };
}

async function joinTeamByCode(inviteCode) {
  if (env.useCloud) {
    return callCloud('joinTeam', { inviteCode });
  }
  const teams = storage.getTeams();
  const currentUser = storage.getCurrentUser();
  const code = (inviteCode || '').trim().toUpperCase();
  if (!code) throw new Error('请输入团队邀请码');

  let matchedTeamIdx = -1;
  let matchedInviteIdx = -1;

  for (let i = 0; i < teams.length; i += 1) {
    const invites = normalizeTeamInvites(teams[i]);
    const invIdx = invites.findIndex((inv) => inv.code.toUpperCase() === code);
    if (invIdx !== -1) {
      matchedTeamIdx = i;
      matchedInviteIdx = invIdx;
      break;
    }
  }

  if (matchedTeamIdx === -1) {
    throw new Error('未找到对应邀请码，请核对后重试');
  }

  const team = teams[matchedTeamIdx];
  const exists = (team.members || []).some((m) => m.id === currentUser.id);
  if (exists) {
    throw new Error('您已在该团队中');
  }

  const invites = [...normalizeTeamInvites(team)];
  if (invites[matchedInviteIdx].status !== 'active') {
    throw new Error('该邀请码已被使用，请向团队管理员获取新邀请码');
  }

  invites[matchedInviteIdx] = {
    ...invites[matchedInviteIdx],
    status: 'used',
    usedBy: currentUser.id,
    usedByName: currentUser.name,
    usedAt: Date.now()
  };

  const nextActive = invites.find((i) => i.status === 'active');
  teams[matchedTeamIdx].invites = invites;
  teams[matchedTeamIdx].inviteCode = nextActive ? nextActive.code : '';
  teams[matchedTeamIdx].members.push({
    id: currentUser.id,
    name: currentUser.name,
    role: 'member',
    roleLabel: '成员',
    avatarUrl: currentUser.avatarUrl || '',
    avatarText: currentUser.avatarText || currentUser.name.slice(0, 1)
  });
  storage.saveTeams(teams);
  return teams[matchedTeamIdx];
}

async function deleteTeam(teamId) {
  if (env.useCloud) {
    return callCloud('deleteTeam', { teamId });
  }
  const teams = storage.getTeams();
  const currentUser = storage.getCurrentUser();
  const team = teams.find((t) => t.id === teamId);
  if (!team) throw new Error('团队不存在');
  if (!isTeamManager(team, currentUser.id)) {
    throw new Error('仅团队创建者或管理员可删除团队');
  }

  const nextTeams = teams.filter((t) => t.id !== teamId);
  const allTasks = storage.getTasks();
  const deletedTaskIds = new Set(
    allTasks.filter((t) => t.scope === 'team' && t.teamId === teamId).map((t) => t.id)
  );
  const nextTasks = allTasks.filter((t) => !(t.scope === 'team' && t.teamId === teamId));
  const nextNotifs = storage.getNotifications().filter((n) => !deletedTaskIds.has(n.taskId));

  storage.saveTeams(nextTeams);
  storage.saveTasks(nextTasks);
  storage.saveNotifications(nextNotifs);
  return true;
}

async function leaveTeam(teamId) {
  if (env.useCloud) {
    return callCloud('leaveTeam', { teamId });
  }
  const teams = storage.getTeams();
  const currentUser = storage.getCurrentUser();
  const idx = teams.findIndex((t) => t.id === teamId);
  if (idx === -1) throw new Error('团队不存在');
  if (teams[idx].creatorId === currentUser.id) {
    throw new Error('团队创建者不可退出，请使用解散团队');
  }

  teams[idx].members = (teams[idx].members || []).filter((m) => m.id !== currentUser.id);
  storage.saveTeams(teams);

  if (teams[idx].creatorId) {
    const now = Date.now();
    const creator = (teams[idx].members || []).find((member) => member.id === teams[idx].creatorId);
    const nextTasks = storage.getTasks().map((task) => {
      if (task.scope !== 'team' || task.teamId !== teamId || task.assigneeId !== currentUser.id || task.status === 'done') return task;
      const history = Array.isArray(task.assignmentHistory) ? [...task.assignmentHistory] : [];
      const activeIndex = history.findIndex((item) => !item.endedAt);
      if (activeIndex !== -1) {
        const active = history[activeIndex];
        history[activeIndex] = { ...active, endedAt: now, durationMs: Math.max(0, now - active.assignedAt), endReason: 'reassigned' };
      }
      history.push({
        assigneeId: teams[idx].creatorId,
        assigneeName: creator ? creator.name : teams[idx].creatorName || '团队创建者',
        assignedBy: currentUser.id, assignedAt: now, endedAt: 0, durationMs: 0, endReason: ''
      });
      return { ...task, assigneeId: teams[idx].creatorId, firstAssignedAt: task.firstAssignedAt || now, assignmentHistory: history, updatedAt: now };
    });
    storage.saveTasks(nextTasks);
  }
  return true;
}

async function getDashboardStats() {
  const tasks = await listTasks({ tab: 'all' });
  const active = tasks.filter((t) => t.status !== 'done');
  const overdue = active.filter((t) => t.dueMeta.isOverdue);
  const dueSoon = active.filter((t) => t.dueMeta.isDueSoon);
  const done = tasks.filter((t) => t.status === 'done');

  return {
    totalActive: active.length,
    overdueCount: overdue.length,
    dueSoonCount: dueSoon.length,
    doneCount: done.length,
    personalActive: active.filter((t) => t.scope === 'personal').length,
    teamActive: active.filter((t) => t.scope === 'team').length
  };
}

module.exports = {
  listTasks,
  getTaskById,
  saveTask,
  updateTaskStatus,
  toggleTaskDone,
  addTaskComment,
  deleteTask,
  listTeams,
  getTeamById,
  createTeam,
  createTeamInvite,
  revokeTeamInvite,
  joinTeamByCode,
  deleteTeam,
  leaveTeam,
  getDashboardStats
};
