const taskService = require('../../services/taskService');

Page({
  data: {
    teamId: '',
    team: null,
    tasks: []
  },

  onLoad(options) {
    this.setData({ teamId: options.id || '' });
  },

  onShow() {
    this.loadDetail();
  },

  async loadDetail() {
    if (!this.data.teamId) return;
    const [team, tasks] = await Promise.all([
      taskService.getTeamById(this.data.teamId),
      taskService.listTasks({ teamId: this.data.teamId })
    ]);
    this.setData({ team, tasks });
  },

  onCopyInviteCode() {
    if (!this.data.team) return;
    wx.setClipboardData({
      data: this.data.team.inviteCode,
      success() {
        wx.showToast({ title: '邀请码已复制', icon: 'success' });
      }
    });
  },

  onCreateTeamTask() {
    wx.navigateTo({
      url: `/pages/task-form/task-form?scope=team&teamId=${this.data.teamId}`
    });
  },

  onGoTaskDetail(e) {
    const id = e.currentTarget.dataset.id;
    wx.navigateTo({
      url: `/pages/task-detail/task-detail?id=${id}`
    });
  },

  async onToggleDone(e) {
    const id = e.currentTarget.dataset.id;
    await taskService.toggleTaskDone(id);
    this.loadDetail();
  }
});
