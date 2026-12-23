const taskService = require('../../services/taskService');

const { withTeamAvatars } = require('../../services/avatarService');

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
    try {
      const [team, tasks] = await Promise.all([
        taskService.getTeamById(this.data.teamId),
        taskService.listTasks({ teamId: this.data.teamId })
      ]);
      if (!team) {
        wx.showToast({ title: '团队不存在或已解散', icon: 'none' });
        setTimeout(() => {
          wx.navigateBack();
        }, 500);
        return;
      }
      const [displayTeam] = await withTeamAvatars([team]);
      this.setData({ team: displayTeam, tasks });
    } catch (err) {
      wx.showToast({ title: err.message || '加载失败', icon: 'none' });
    }
  },

  onAvatarError(e) {
    const { memberIndex, src } = e.currentTarget.dataset;
    const member = this.data.team && this.data.team.members[memberIndex];
    if (member && member.avatarSrc === src) {
      this.setData({ [`team.members[${memberIndex}].avatarSrc`]: '' });
    }
  },

  onMemberAvatarError(e) {
    const { index } = e.currentTarget.dataset;
    if (index === undefined) return;
    this.setData({
      [`team.members[${index}].avatarUrl`]: ''
    });
  },

  onCopyInviteCode(e) {
    const code =
      (e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.code) ||
      (this.data.team && this.data.team.activeInviteCode);
    if (!code) {
      wx.showToast({ title: '暂无可用邀请码，请先生成', icon: 'none' });
      return;
    }
    wx.setClipboardData({
      data: code,
      success() {
        wx.showToast({ title: '一次性邀请码已复制', icon: 'success' });
      }
    });
  },

  async onGenerateInvite() {
    try {
      const res = await taskService.createTeamInvite(this.data.teamId);
      wx.showToast({ title: `已生成: ${res.inviteCode}`, icon: 'success' });
      this.loadDetail();
    } catch (err) {
      wx.showToast({ title: err.message || '生成失败', icon: 'none' });
    }
  },

  onRevokeInvite(e) {
    const { code } = e.currentTarget.dataset;
    wx.showModal({
      title: '作废邀请码',
      content: `确定作废邀请码 ${code} 吗？作废后不可再用于加入团队。`,
      confirmColor: '#DC2626',
      success: async (res) => {
        if (!res.confirm) return;
        try {
          await taskService.revokeTeamInvite(this.data.teamId, code);
          wx.showToast({ title: '已作废', icon: 'success' });
          this.loadDetail();
        } catch (err) {
          wx.showToast({ title: err.message || '操作失败', icon: 'none' });
        }
      }
    });
  },

  onDeleteTeam() {
    const teamName = (this.data.team && this.data.team.name) || '该团队';
    wx.showModal({
      title: '解散并删除团队',
      content: `删除「${teamName}」将同时删除该团队下的所有团队任务，且无法恢复。确定继续吗？`,
      confirmColor: '#DC2626',
      success: async (res) => {
        if (!res.confirm) return;
        try {
          await taskService.deleteTeam(this.data.teamId);
          wx.showToast({ title: '团队已解散', icon: 'success' });
          setTimeout(() => {
            wx.navigateBack();
          }, 500);
        } catch (err) {
          wx.showToast({ title: err.message || '删除失败', icon: 'none' });
        }
      }
    });
  },

  onLeaveTeam() {
    const teamName = (this.data.team && this.data.team.name) || '该团队';
    wx.showModal({
      title: '退出团队',
      content: `确定退出「${teamName}」吗？您未完成的团队任务将移交团队创建者。`,
      confirmColor: '#DC2626',
      success: async (res) => {
        if (!res.confirm) return;
        try {
          await taskService.leaveTeam(this.data.teamId);
          wx.showToast({ title: '已退出团队', icon: 'success' });
          setTimeout(() => {
            wx.navigateBack();
          }, 500);
        } catch (err) {
          wx.showToast({ title: err.message || '退出失败', icon: 'none' });
        }
      }
    });
  },

  onCreateTeamTask() {
    if (!this.data.team || !this.data.team.canManage) {
      wx.showToast({ title: '仅团队创建者或管理员可以创建团队任务', icon: 'none' });
      return;
    }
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
    const { id, allowed } = e.currentTarget.dataset;
    if (allowed === false) {
      wx.showToast({ title: '仅负责人、创建者或管理员可修改状态', icon: 'none' });
      return;
    }
    try {
      await taskService.toggleTaskDone(id);
      this.loadDetail();
    } catch (err) {
      wx.showToast({ title: err.message || '操作失败', icon: 'none' });
    }
  }
});
