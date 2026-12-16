const env = require('./config/env');
const storage = require('./services/storage');
const reminderService = require('./services/reminderService');
const userService = require('./services/userService');

App({
  globalData: {
    useCloud: env.useCloud,
    currentUser: null,
    unreadCount: 0
  },

  onLaunch() {
    if (env.useCloud) {
      if (!wx.cloud) {
        console.error('请使用 2.2.3 或以上的基础库以使用云能力');
      } else {
        wx.cloud.init({
          env: env.cloudEnvId,
          traceUser: true
        });
        userService.ensureUser().catch((err) => {
          console.error('微信登录用户信息初始化失败:', err);
        });
      }
    } else {
      // 本地 Mock 模式：初始化示例数据（仅首次启动）
      storage.ensureSeedData();
    }

    this.globalData.currentUser = storage.getCurrentUser();
    this.refreshReminderBadge();
  },

  onShow() {
    // 每次切回前台时扫描即将到期与已逾期任务
    reminderService.scanAndNotifyLocal();
    this.refreshReminderBadge();
    if (env.useCloud) {
      reminderService
        .listNotifications()
        .then(() => this.refreshReminderBadge())
        .catch(() => {});
    }
  },

  refreshReminderBadge() {
    const notifications = storage.getNotifications();
    const unreadCount = notifications.filter((item) => !item.read).length;
    this.globalData.unreadCount = unreadCount;

    if (unreadCount > 0) {
      wx.setTabBarBadge({
        index: 2,
        text: unreadCount > 99 ? '99+' : String(unreadCount)
      }).catch(() => {});
    } else {
      wx.removeTabBarBadge({ index: 2 }).catch(() => {});
    }
  }
});
