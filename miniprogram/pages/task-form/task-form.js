const taskService = require('../../services/taskService');
const reminderService = require('../../services/reminderService');
const userService = require('../../services/userService');
const { formatDateInput, formatTimeInput, combineDateTime } = require('../../utils/date');

Page({
  data: {
    taskId: '',
    title: '',
    description: '',
    scope: 'personal',
    priority: 'medium',
    dueDate: '',
    dueTime: '',
    reminderOptions: reminderService.REMINDER_OPTIONS,
    reminderIndex: 3, // 默认提前30分钟
    overdueRemind: true,
    teams: [],
    teamIndex: 0,
    members: [],
    memberIndex: 0,
    submitting: false
  },

  async onLoad(options) {
    await userService.ensureUser().catch(() => null);
    const allTeams = await taskService.listTeams();
    // 新建时仅向管理员展示可创建任务的团队；编辑时保留原团队，允许任务创建者编辑自己创建的任务。
    const teams = options.id ? allTeams : allTeams.filter((team) => team.canManage);
    const defaultDue = Date.now() + 2 * 3600 * 1000;

    this.setData({
      teams,
      dueDate: formatDateInput(defaultDue),
      dueTime: formatTimeInput(defaultDue)
    });

    if (teams.length > 0) {
      let teamIdx = 0;
      if (options.teamId) {
        const found = teams.findIndex((t) => t.id === options.teamId);
        if (found !== -1) teamIdx = found;
      }
      this.setData({
        teamIndex: teamIdx,
        members: teams[teamIdx].members || []
      });
    }

    if (options.scope === 'team' && teams.length > 0) {
      this.setData({ scope: 'team' });
    }

    if (options.id) {
      wx.setNavigationBarTitle({ title: '编辑任务' });
      const task = await taskService.getTaskById(options.id);
      if (task) {
        const remIdx = this.data.reminderOptions.findIndex(
          (r) => r.minutes === task.remindMinutes
        );
        let tIdx = 0;
        let mIdx = 0;
        let mems = this.data.members;
        if (task.scope === 'team' && teams.length > 0) {
          const foundT = teams.findIndex((t) => t.id === task.teamId);
          if (foundT !== -1) {
            tIdx = foundT;
            mems = teams[foundT].members || [];
            const foundM = mems.findIndex((m) => m.id === task.assigneeId);
            if (foundM !== -1) mIdx = foundM;
          }
        }
        this.setData({
          taskId: task.id,
          title: task.title,
          description: task.description || '',
          scope: task.scope,
          priority: task.priority,
          dueDate: formatDateInput(task.dueAt),
          dueTime: formatTimeInput(task.dueAt),
          reminderIndex: remIdx !== -1 ? remIdx : 3,
          overdueRemind: task.overdueRemind !== false,
          teamIndex: tIdx,
          members: mems,
          memberIndex: mIdx
        });
      }
    } else {
      wx.setNavigationBarTitle({ title: '新建任务' });
    }
  },

  onInputTitle(e) {
    this.setData({ title: e.detail.value });
  },

  onInputDesc(e) {
    this.setData({ description: e.detail.value });
  },

  onSelectScope(e) {
    const scope = e.currentTarget.dataset.scope;
    if (scope === 'team' && this.data.teams.length === 0) {
      wx.showToast({ title: '仅团队创建者或管理员可创建团队任务', icon: 'none' });
      return;
    }
    this.setData({ scope });
  },

  onSelectPriority(e) {
    this.setData({ priority: e.currentTarget.dataset.priority });
  },

  onTeamChange(e) {
    const teamIndex = Number(e.detail.value);
    const members = (this.data.teams[teamIndex] && this.data.teams[teamIndex].members) || [];
    this.setData({ teamIndex, members, memberIndex: 0 });
  },

  onMemberChange(e) {
    this.setData({ memberIndex: Number(e.detail.value) });
  },

  onDateChange(e) {
    this.setData({ dueDate: e.detail.value });
  },

  onTimeChange(e) {
    this.setData({ dueTime: e.detail.value });
  },

  onReminderChange(e) {
    this.setData({ reminderIndex: Number(e.detail.value) });
  },

  onOverdueSwitch(e) {
    this.setData({ overdueRemind: e.detail.value });
  },

  async onSubmit() {
    const title = this.data.title.trim();
    if (!title) {
      wx.showToast({ title: '请输入任务标题', icon: 'none' });
      return;
    }

    const dueAt = combineDateTime(this.data.dueDate, this.data.dueTime);
    if (!dueAt || Number.isNaN(dueAt)) {
      wx.showToast({ title: '请选择有效的截止时间', icon: 'none' });
      return;
    }

    const selectedReminder = this.data.reminderOptions[this.data.reminderIndex];
    const selectedTeam = this.data.teams[this.data.teamIndex];
    const selectedMember = this.data.members[this.data.memberIndex];

    this.setData({ submitting: true });
    try {
      const currentUser = await userService.ensureUser().catch(() => userService.getCurrentUser());

      // 若开启了提醒，顺便请求微信订阅消息授权
      if (selectedReminder.minutes >= 0 || this.data.overdueRemind) {
        await reminderService.requestSubscribe();
      }

      await taskService.saveTask({
        id: this.data.taskId || undefined,
        title,
        description: this.data.description.trim(),
        scope: this.data.scope,
        teamId: this.data.scope === 'team' && selectedTeam ? selectedTeam.id : '',
        assigneeId:
          this.data.scope === 'team' && selectedMember
            ? selectedMember.id
            : (currentUser && currentUser.id) || '',
        priority: this.data.priority,
        dueAt,
        remindMinutes: selectedReminder.minutes,
        overdueRemind: this.data.overdueRemind
      });

      reminderService.scanAndNotifyLocal();
      getApp().refreshReminderBadge();
      wx.showToast({ title: '保存成功', icon: 'success' });
      setTimeout(() => {
        wx.navigateBack();
      }, 450);
    } catch (err) {
      console.error('保存任务失败:', err);
      wx.showToast({ title: err.message || '保存失败，请重试', icon: 'none' });
    } finally {
      this.setData({ submitting: false });
    }
  }
});
