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

function enrichTask(task, teams) {
  const team = task.scope === 'team' ? teams.find((t) => t.id === task.teamId) : null;
  let assigneeName = '我';
  if (team && task.assigneeId) {
    const member = (team.members || []).find((m) => m.id === task.assigneeId);
    if (member) assigneeName = member.name;
  } else if (task.assigneeId === 'u_me') {
    assigneeName = storage.getCurrentUser().name;
  }

  const dueMeta = getDueMeta(task.dueAt, task.status);
  const priorityInfo = PRIORITY_MAP[task.priority] || PRIORITY_MAP.medium;
  const statusInfo = STATUS_MAP[task.status] || STATUS_MAP.todo;

  return {
    ...task,
    teamName: team ? team.name : '个人任务',
    assigneeName,
    dueMeta,
    dueAtFormatted: formatDateTime(task.dueAt, true),
    priorityLabel: priorityInfo.label,
    priorityShort: priorityInfo.short,
    priorityClass: priorityInfo.className,
    statusLabel: statusInfo.label,
    statusClass: statusInfo.className,
    reminderLabel: REMINDER_LABELS[String(task.remindMinutes)] || '提前30分钟'
  };
}

async function callCloud(action, payload = {}) {
  const res = await wx.cloud.callFunction({
    name: 'taskManager',
    data: { action, payload }
  });
  return res.result;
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

  // 排序：已逾期置顶 -> 未完成按截止时间升序 -> 已完成置底
  list.sort((a, b) => {
    if (a.status === 'done' && b.status !== 'done') return 1;
    if (a.status !== 'done' && b.status === 'done') return -1;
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
  if (env.useCloud) {
    return callCloud('saveTask', taskData);
  }

  const tasks = storage.getTasks();
  const currentUser = storage.getCurrentUser();
  const now = Date.now();

  if (taskData.id) {
    const idx = tasks.findIndex((t) => t.id === taskData.id);
    if (idx !== -1) {
      const dueChanged = tasks[idx].dueAt !== taskData.dueAt || tasks[idx].remindMinutes !== taskData.remindMinutes;
      tasks[idx] = {
        ...tasks[idx],
        ...taskData,
        reminded: dueChanged ? false : tasks[idx].reminded,
        overdueNotified: dueChanged ? false : tasks[idx].overdueNotified,
        updatedAt: now
      };
      storage.saveTasks(tasks);
      return tasks[idx];
    }
  }

  const newTask = {
    id: `task_${now}`,
    title: taskData.title,
    description: taskData.description || '',
    scope: taskData.scope || 'personal',
    teamId: taskData.scope === 'team' ? taskData.teamId : '',
    assigneeId: taskData.scope === 'team' ? (taskData.assigneeId || currentUser.id) : currentUser.id,
    creatorId: currentUser.id,
    priority: taskData.priority || 'medium',
    status: taskData.status || 'todo',
    dueAt: taskData.dueAt,
    remindMinutes: taskData.remindMinutes !== undefined ? taskData.remindMinutes : 30,
    overdueRemind: taskData.overdueRemind !== undefined ? taskData.overdueRemind : true,
    reminded: false,
    overdueNotified: false,
    comments: [],
    createdAt: now,
    updatedAt: now
  };

  tasks.unshift(newTask);
  storage.saveTasks(tasks);

  // 如果是团队任务且指派给他人，生成团队通知
  if (newTask.scope === 'team') {
    const teams = storage.getTeams();
    const team = teams.find((t) => t.id === newTask.teamId);
    const notifs = storage.getNotifications();
    notifs.unshift({
      id: `notif_${now}`,
      type: 'team',
      title: '新建团队协作任务',
      content: `在「${team ? team.name : '团队'}」中创建了任务：${newTask.title}`,
      taskId: newTask.id,
      read: false,
      createdAt: now
    });
    storage.saveNotifications(notifs);
  }

  return newTask;
}

async function updateTaskStatus(id, status) {
  if (env.useCloud) {
    return callCloud('updateStatus', { id, status });
  }
  const tasks = storage.getTasks();
  const idx = tasks.findIndex((t) => t.id === id);
  if (idx !== -1) {
    tasks[idx].status = status;
    tasks[idx].updatedAt = Date.now();
    storage.saveTasks(tasks);
    return tasks[idx];
  }
  return null;
}

async function toggleTaskDone(id) {
  const task = await getTaskById(id);
  if (!task) return null;
  const nextStatus = task.status === 'done' ? 'todo' : 'done';
  return updateTaskStatus(id, nextStatus);
}

async function addTaskComment(id, content) {
  if (env.useCloud) {
    return callCloud('addComment', { id, content });
  }
  const tasks = storage.getTasks();
  const currentUser = storage.getCurrentUser();
  const idx = tasks.findIndex((t) => t.id === id);
  if (idx !== -1) {
    const comments = tasks[idx].comments || [];
    comments.push({
      id: `c_${Date.now()}`,
      authorName: currentUser.name,
      content,
      createdAt: Date.now()
    });
    tasks[idx].comments = comments;
    tasks[idx].updatedAt = Date.now();
    storage.saveTasks(tasks);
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

async function listTeams() {
  let teams = [];
  let tasks = [];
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
    return {
      ...team,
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
  const code = `TM${String(now).slice(-4)}`;
  const newTeam = {
    id: `team_${now}`,
    name,
    description: description || '高效协作，准时交付',
    inviteCode: code,
    createdAt: now,
    members: [
      {
        id: currentUser.id,
        name: currentUser.name,
        role: 'admin',
        roleLabel: '管理员',
        avatarText: currentUser.avatarText || currentUser.name.slice(0, 1)
      }
    ]
  };
  teams.unshift(newTeam);
  storage.saveTeams(teams);
  return newTeam;
}

async function joinTeamByCode(inviteCode) {
  if (env.useCloud) {
    return callCloud('joinTeam', { inviteCode });
  }
  const teams = storage.getTeams();
  const currentUser = storage.getCurrentUser();
  const code = (inviteCode || '').trim().toUpperCase();
  const idx = teams.findIndex((t) => t.inviteCode.toUpperCase() === code);

  if (idx === -1) {
    throw new Error('未找到对应邀请码的团队');
  }

  const exists = teams[idx].members.some((m) => m.id === currentUser.id);
  if (exists) {
    throw new Error('您已在该团队中');
  }

  teams[idx].members.push({
    id: currentUser.id,
    name: currentUser.name,
    role: 'member',
    roleLabel: '成员',
    avatarText: currentUser.avatarText || currentUser.name.slice(0, 1)
  });
  storage.saveTeams(teams);
  return teams[idx];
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
  joinTeamByCode,
  getDashboardStats
};
