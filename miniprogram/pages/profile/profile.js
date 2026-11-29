const env = require('../../config/env');
const storage = require('../../services/storage');
const reminderService = require('../../services/reminderService');
const { formatDateTime } = require('../../utils/date');

Page({
  data: {
    user: null,
    useCloud: env.useCloud,
    notifications: [],
    unreadCount: 0
  },

  onShow() {
    reminderService.scanAndNotifyLocal();
    this.loadData();
  },

  loadData() {
    const user = storage.getCurrentUser();
    const list = reminderService.listNotifications().map((n) => ({
      ...n,
      timeText: formatDateTime(n.createdAt),
      typeLabel: n.type === 'overdue' ? '逾期提醒' : n.type === 'reminder' ? '到期提醒' : '团队动态'
    }));
    const unreadCount = list.filter((n) => !n.read).length;

    this.setData({ user, notifications: list, unreadCount });
    getApp().refreshReminderBadge();
  },

  onTapNotification(e) {
    const { id, taskid } = e.currentTarget.dataset;
    reminderService.markAsRead(id);
    this.loadData();
    if (taskid) {
      wx.navigateTo({
        url: `/pages/task-detail/task-detail?id=${taskid}`
      });
    }
  },

  onMarkAllRead() {
    reminderService.markAllAsRead();
    this.loadData();
    wx.showToast({ title: '已全部标为已读', icon: 'success' });
  },

  async onRequestSubscribe() {
    const res = await reminderService.requestSubscribe();
    if (res.mock) {
      wx.showModal({
        title: '订阅消息授权说明',
        content: res.message,
        showCancel: false
      });
    } else if (res.accepted) {
      wx.showToast({ title: '订阅提醒已授权', icon: 'success' });
    } else {
      wx.showToast({ title: '未完成授权', icon: 'none' });
    }
  },

  onScanNow() {
    const { newAlerts } = reminderService.scanAndNotifyLocal();
    this.loadData();
    wx.showToast({
      title: newAlerts > 0 ? `发现 ${newAlerts} 条新提醒` : '暂无新的到期/逾期任务',
      icon: 'none'
    });
  },

  onResetDemoData() {
    wx.showModal({
      title: '重置演示数据',
      content: '将恢复初始的个人任务、团队任务及逾期提醒示例数据，确认继续吗？',
      success: (res) => {
        if (res.confirm) {
          storage.resetSeedData();
          reminderService.scanAndNotifyLocal();
          this.loadData();
          wx.showToast({ title: '已重置演示数据', icon: 'success' });
        }
      }
    });
  }
});
