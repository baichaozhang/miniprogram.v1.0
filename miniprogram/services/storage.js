const env = require('../config/env');

const KEYS = {
  USER: 'tp_current_user',
  TEAMS: 'tp_teams',
  TASKS: 'tp_tasks',
  NOTIFICATIONS: 'tp_notifications',
  SEEDED: 'tp_seeded_v1'
};

function createSeedData() {
  const now = Date.now();
  const MIN = 60 * 1000;
  const HOUR = 60 * MIN;
  const DAY = 24 * HOUR;

  const currentUser = {
    id: 'u_me',
    name: '林深',
    role: '产品研发负责人',
    avatarText: '林'
  };

  const teams = [
    {
      id: 'team_1',
      name: '核心产品研发组',
      description: '负责小程序迭代、需求评审与线上稳定性保障',
      inviteCode: 'DEV2026',
      creatorId: 'u_me',
      creatorName: '林深',
      invites: [
        {
          code: 'DEV2026',
          status: 'active',
          createdBy: 'u_me',
          createdByName: '林深',
          createdAt: now - 15 * DAY
        }
      ],
      createdAt: now - 15 * DAY,
      members: [
        { id: 'u_me', name: '林深', role: 'admin', roleLabel: '管理员', avatarText: '林' },
        { id: 'u_2', name: '陈雨桐', role: 'member', roleLabel: '前端开发', avatarText: '陈' },
        { id: 'u_3', name: '周子轩', role: 'member', roleLabel: '后端开发', avatarText: '周' }
      ]
    },
    {
      id: 'team_2',
      name: '市场运营协作组',
      description: '活动策划、内容排期与用户增长追踪',
      inviteCode: 'MKT8888',
      creatorId: 'u_4',
      creatorName: '苏婉清',
      invites: [
        {
          code: 'MKT8888',
          status: 'active',
          createdBy: 'u_4',
          createdByName: '苏婉清',
          createdAt: now - 8 * DAY
        }
      ],
      createdAt: now - 8 * DAY,
      members: [
        { id: 'u_me', name: '林深', role: 'member', roleLabel: '协作顾问', avatarText: '林' },
        { id: 'u_4', name: '苏婉清', role: 'admin', roleLabel: '管理员', avatarText: '苏' }
      ]
    }
  ];

  const tasks = [
    {
      id: 'task_1',
      title: '提交本周项目进度周报与风险清单',
      description: '汇总各模块研发进度、阻塞点及下周里程碑安排，同步给核心干系人。',
      scope: 'personal',
      teamId: '',
      assigneeId: 'u_me',
      creatorId: 'u_me',
      priority: 'high',
      status: 'todo',
      dueAt: now - 2 * HOUR - 15 * MIN, // 已逾期 2小时15分
      remindMinutes: 30,
      overdueRemind: true,
      reminded: true,
      overdueNotified: false,
      comments: [
        { id: 'c_1', authorName: '林深', content: '已完成数据统计部分，待补充风险应对方案。', createdAt: now - 4 * HOUR }
      ],
      createdAt: now - 2 * DAY,
      updatedAt: now - 4 * HOUR
    },
    {
      id: 'task_2',
      title: '准备下午 15:00 迭代需求评审会资料',
      description: '整理任务提醒模块原型图与订阅消息字段说明文档。',
      scope: 'personal',
      teamId: '',
      assigneeId: 'u_me',
      creatorId: 'u_me',
      priority: 'high',
      status: 'doing',
      dueAt: now + 25 * MIN, // 25分钟后到期（触发即将到期提醒）
      remindMinutes: 30,
      overdueRemind: true,
      reminded: false,
      overdueNotified: false,
      comments: [],
      createdAt: now - 1 * DAY,
      updatedAt: now - 1 * HOUR
    },
    {
      id: 'task_3',
      title: '完成微信云函数定时触发器压测验证',
      description: '验证每 5 分钟扫描一次逾期任务并推送订阅消息的稳定性与幂等性。',
      scope: 'team',
      teamId: 'team_1',
      assigneeId: 'u_me',
      creatorId: 'u_3',
      priority: 'high',
      status: 'todo',
      dueAt: now - 45 * MIN, // 团队任务已逾期 45分钟
      remindMinutes: 15,
      overdueRemind: true,
      reminded: true,
      overdueNotified: false,
      comments: [
        { id: 'c_2', authorName: '周子轩', content: '云函数代码已上传测试环境，麻烦林深帮忙一起核对日志。', createdAt: now - 3 * HOUR }
      ],
      createdAt: now - 1 * DAY,
      updatedAt: now - 3 * HOUR
    },
    {
      id: 'task_4',
      title: '优化任务卡片在 iOS 小屏下的排版间距',
      description: '调整状态标签与截止时间倒计时的换行表现，确保单屏信息清晰。',
      scope: 'team',
      teamId: 'team_1',
      assigneeId: 'u_2',
      creatorId: 'u_me',
      priority: 'medium',
      status: 'doing',
      dueAt: now + 5 * HOUR,
      remindMinutes: 60,
      overdueRemind: true,
      reminded: false,
      overdueNotified: false,
      comments: [],
      createdAt: now - 12 * HOUR,
      updatedAt: now - 2 * HOUR
    },
    {
      id: 'task_5',
      title: '撰写新版本上线推广公众号推文初稿',
      description: '突出“个人+团队双轨管理”与“智能逾期提醒”两大核心卖点。',
      scope: 'team',
      teamId: 'team_2',
      assigneeId: 'u_4',
      creatorId: 'u_4',
      priority: 'medium',
      status: 'todo',
      dueAt: now + 1 * DAY + 3 * HOUR,
      remindMinutes: 1440,
      overdueRemind: true,
      reminded: false,
      overdueNotified: false,
      comments: [],
      createdAt: now - 1 * DAY,
      updatedAt: now - 1 * DAY
    },
    {
      id: 'task_6',
      title: '整理本月个人读书笔记与复盘总结',
      description: '归档《高效能人士的七个习惯》实践记录。',
      scope: 'personal',
      teamId: '',
      assigneeId: 'u_me',
      creatorId: 'u_me',
      priority: 'low',
      status: 'done',
      dueAt: now - 1 * DAY,
      remindMinutes: 60,
      overdueRemind: false,
      reminded: true,
      overdueNotified: false,
      comments: [],
      createdAt: now - 5 * DAY,
      updatedAt: now - 1 * DAY - 2 * HOUR
    }
  ];

  const notifications = [
    {
      id: 'notif_seed_1',
      type: 'team',
      title: '收到新的团队任务指派',
      content: '周子轩在「核心产品研发组」指派给你：完成微信云函数定时触发器压测验证',
      taskId: 'task_3',
      read: false,
      createdAt: now - 3 * HOUR
    }
  ];

  return { currentUser, teams, tasks, notifications };
}

function ensureSeedData() {
  if (wx.getStorageSync(KEYS.SEEDED)) return;
  resetSeedData();
}

function resetSeedData() {
  const seed = createSeedData();
  wx.setStorageSync(KEYS.USER, seed.currentUser);
  wx.setStorageSync(KEYS.TEAMS, seed.teams);
  wx.setStorageSync(KEYS.TASKS, seed.tasks);
  wx.setStorageSync(KEYS.NOTIFICATIONS, seed.notifications);
  wx.setStorageSync(KEYS.SEEDED, true);
}

function getCurrentUser() {
  const cached = wx.getStorageSync(KEYS.USER);
  if (cached && cached.name) return cached;
  if (env.useCloud) {
    return { id: '', name: '微信用户', role: '任务协作者', avatarText: '微', avatarUrl: '' };
  }
  return { id: 'u_me', name: '林深', role: '个人用户', avatarText: '林', avatarUrl: '' };
}

function saveCurrentUser(user) {
  wx.setStorageSync(KEYS.USER, user);
}

function clearCurrentUser() {
  wx.removeStorageSync(KEYS.USER);
}

function getTeams() {
  return wx.getStorageSync(KEYS.TEAMS) || [];
}

function saveTeams(teams) {
  wx.setStorageSync(KEYS.TEAMS, teams);
}

function getTasks() {
  return wx.getStorageSync(KEYS.TASKS) || [];
}

function saveTasks(tasks) {
  wx.setStorageSync(KEYS.TASKS, tasks);
}

function getNotifications() {
  return wx.getStorageSync(KEYS.NOTIFICATIONS) || [];
}

function saveNotifications(list) {
  wx.setStorageSync(KEYS.NOTIFICATIONS, list);
}

module.exports = {
  ensureSeedData,
  resetSeedData,
  getCurrentUser,
  saveCurrentUser,
  clearCurrentUser,
  getTeams,
  saveTeams,
  getTasks,
  saveTasks,
  getNotifications,
  saveNotifications
};
