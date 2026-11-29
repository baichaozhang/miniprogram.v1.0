const taskService = require('../../services/taskService');

Page({
  data: {
    teams: [],
    showCreateModal: false,
    showJoinModal: false,
    newTeamName: '',
    newTeamDesc: '',
    inviteCode: ''
  },

  onShow() {
    this.loadTeams();
  },

  onPullDownRefresh() {
    this.loadTeams().finally(() => {
      wx.stopPullDownRefresh();
    });
  },

  async loadTeams() {
    const teams = await taskService.listTeams();
    this.setData({ teams });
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
    await taskService.createTeam(name, this.data.newTeamDesc.trim());
    this.setData({ showCreateModal: false });
    wx.showToast({ title: '团队创建成功', icon: 'success' });
    this.loadTeams();
  },

  async onSubmitJoin() {
    const code = this.data.inviteCode.trim();
    if (!code) {
      wx.showToast({ title: '请输入团队邀请码', icon: 'none' });
      return;
    }
    try {
      await taskService.joinTeamByCode(code);
      this.setData({ showJoinModal: false });
      wx.showToast({ title: '已加入团队', icon: 'success' });
      this.loadTeams();
    } catch (err) {
      wx.showToast({ title: err.message || '加入失败', icon: 'none' });
    }
  },

  onGoTeamDetail(e) {
    const id = e.currentTarget.dataset.id;
    wx.navigateTo({
      url: `/pages/team-detail/team-detail?id=${id}`
    });
  }
});
