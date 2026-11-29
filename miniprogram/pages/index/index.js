const taskService = require('../../services/taskService');
const reminderService = require('../../services/reminderService');

Page({
  data: {
    userName: '林深',
    activeTab: 'all',
    keyword: '',
    tabs: [
      { key: 'all', label: '全部' },
      { key: 'personal', label: '个人' },
      { key: 'team', label: '团队' },
      { key: 'overdue', label: '已逾期' },
      { key: 'done', label: '已完成' }
    ],
    stats: {
      totalActive: 0,
      overdueCount: 0,
      dueSoonCount: 0,
      doneCount: 0
    },
    tasks: [],
    loading: false
  },

  onShow() {
    const app = getApp();
    if (app.globalData.currentUser) {
      this.setData({ userName: app.globalData.currentUser.name });
    }
    reminderService.scanAndNotifyLocal();
    app.refreshReminderBadge();
    this.loadData();
  },

  onPullDownRefresh() {
    reminderService.scanAndNotifyLocal();
    getApp().refreshReminderBadge();
    this.loadData().finally(() => {
      wx.stopPullDownRefresh();
    });
  },

  async loadData() {
    this.setData({ loading: true });
    try {
      const [stats, tasks] = await Promise.all([
        taskService.getDashboardStats(),
        taskService.listTasks({
          tab: this.data.activeTab,
          keyword: this.data.keyword
        })
      ]);
      this.setData({ stats, tasks });
    } finally {
      this.setData({ loading: false });
    }
  },

  onTabChange(e) {
    const key = e.currentTarget.dataset.key;
    if (key === this.data.activeTab) return;
    this.setData({ activeTab: key }, () => {
      this.loadData();
    });
  },

  onFilterOverdue() {
    this.setData({ activeTab: 'overdue' }, () => {
      this.loadData();
    });
  },

  onSearchInput(e) {
    this.setData({ keyword: e.detail.value }, () => {
      this.loadData();
    });
  },

  onClearSearch() {
    this.setData({ keyword: '' }, () => {
      this.loadData();
    });
  },

  async onToggleDone(e) {
    const id = e.currentTarget.dataset.id;
    await taskService.toggleTaskDone(id);
    getApp().refreshReminderBadge();
    this.loadData();
  },

  onGoDetail(e) {
    const id = e.currentTarget.dataset.id;
    wx.navigateTo({
      url: `/pages/task-detail/task-detail?id=${id}`
    });
  },

  onGoCreate() {
    wx.navigateTo({
      url: '/pages/task-form/task-form'
    });
  }
});
