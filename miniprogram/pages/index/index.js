const taskService = require('../../services/taskService');
const reminderService = require('../../services/reminderService');
const userService = require('../../services/userService');
const env = require('../../config/env');

Page({
  data: {
    userName: '微信用户',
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

  async onShow() {
    const app = getApp();
    try {
      const user = await userService.ensureUser();
      if (user && user.name) {
        this.setData({ userName: user.name });
      }
      // 首次进入时展示通知授权引导；跳过后不再阻挡首页使用。
      if (env.useCloud && user && user.id) {
        const guideKey = `taskpulse_subscribe_guide_${user.id}`;
        if (!wx.getStorageSync(guideKey)) {
          wx.navigateTo({ url: '/pages/notification-guide/notification-guide' });
          return;
        }
      }
    } catch (err) {
      const cached = userService.getCurrentUser();
      if (cached && cached.name) {
        this.setData({ userName: cached.name });
      }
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
    } catch (err) {
      console.error('加载任务失败:', err);
      wx.showToast({ title: '数据加载失败，请检查云环境配置', icon: 'none' });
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
    const { id, allowed } = e.currentTarget.dataset;
    if (allowed === false) {
      wx.showToast({ title: '仅任务负责人可修改团队任务状态', icon: 'none' });
      return;
    }
    try {
      await taskService.toggleTaskDone(id);
      getApp().refreshReminderBadge();
      this.loadData();
    } catch (err) {
      wx.showToast({ title: err.message || '操作失败', icon: 'none' });
    }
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
