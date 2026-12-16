const taskService = require('../../services/taskService');
const userService = require('../../services/userService');

const { withTeamAvatars } = require('../../services/avatarService');

Page({
  data: {
    teams: [],
    showCreateModal: false,
    showJoinModal: false,
    newTeamName: '',
    newTeamDesc: '',
    inviteCode: ''
  },

  async onShow() {
    await userService.ensureUser().catch(() => null);
    this.loadTeams();
  },

  onPullDownRefresh() {
    this.loadTeams().finally(() => {
      wx.stopPullDownRefresh();
    });
  },

  async loadTeams() {
    try {
      const teams = await taskService.listTeams();
      this.setData({ teams: await withTeamAvatars(teams) });
    } catch (err) {
      console.error('加载团队失败:', err);
      wx.showToast({ title: err.message || '加载团队失败', icon: 'none' });
    }
  },

  onAvatarError(e) {
    const { teamIndex, memberIndex, src } = e.currentTarget.dataset;
    const team = this.data.teams[teamIndex];
    const member = team && team.members[memberIndex];
    if (member && member.avatarSrc === src) {
      this.setData({ [`teams[${teamIndex}].members[${memberIndex}].avatarSrc`]: '' });
    }
  },

  onOpenCreate() {
    this.setData({ showCreateModal: true, newTeamName: '', newTeamDesc: '' });
  },

  onOpenJoin() {
    this.setData({ showJoinModal: true, inviteCode: '' });
  },

  onCloseModals() {
    this.setData({ showCreateModal: false, showJoinModal: false });
  },

  onInputName(e) {
    this.setData({ newTeamName: e.detail.value });
  },

  onInputDesc(e) {
    this.setData({ newTeamDesc: e.detail.value });
  },

  onInputCode(e) {
    this.setData({ inviteCode: e.detail.value });
  },

  async onSubmitCreate() {
    const name = this.data.newTeamName.trim();
    if (!name) {
      wx.showToast({ title: '请输入团队名称', icon: 'none' });
      return;
    }
    try {
      await userService.ensureUser();
      await taskService.createTeam(name, this.data.newTeamDesc.trim());
      this.setData({ showCreateModal: false });
      wx.showToast({ title: '团队创建成功', icon: 'success' });
      this.loadTeams();
    } catch (err) {
      wx.showToast({ title: err.message || '创建失败', icon: 'none' });
    }
  },

  async onSubmitJoin() {
    const code = this.data.inviteCode.trim();
    if (!code) {
      wx.showToast({ title: '请输入团队邀请码', icon: 'none' });
      return;
    }
    try {
      await userService.ensureUser();
      await taskService.joinTeamByCode(code);
      this.setData({ showJoinModal: false });
      wx.showToast({ title: '已加入团队', icon: 'success' });
      this.loadTeams();
    } catch (err) {
      wx.showToast({ title: err.message || '加入失败', icon: 'none' });
    }
  },

  onDeleteTeam(e) {
    const { id, name } = e.currentTarget.dataset;
    wx.showModal({
      title: '解散并删除团队',
      content: `删除「${name || '该团队'}」将同步清理该团队下的全部团队任务，且不可恢复，确定继续吗？`,
      confirmColor: '#DC2626',
      success: async (res) => {
        if (!res.confirm) return;
        try {
          await taskService.deleteTeam(id);
          wx.showToast({ title: '团队已删除', icon: 'success' });
          this.loadTeams();
        } catch (err) {
          wx.showToast({ title: err.message || '删除失败', icon: 'none' });
        }
      }
    });
  },

  onMemberAvatarError(e) {
    const { teamindex, memberindex } = e.currentTarget.dataset;
    if (teamindex === undefined || memberindex === undefined) return;
    this.setData({
      [`teams[${teamindex}].members[${memberindex}].avatarUrl`]: ''
    });
  },

  onGoTeamDetail(e) {
    const id = e.currentTarget.dataset.id;
    wx.navigateTo({
      url: `/pages/team-detail/team-detail?id=${id}`
    });
  }
});
