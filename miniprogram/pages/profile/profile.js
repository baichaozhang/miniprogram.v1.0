const env = require('../../config/env');
const storage = require('../../services/storage');
const reminderService = require('../../services/reminderService');
const userService = require('../../services/userService');
const { formatDateTime } = require('../../utils/date');

const { resolveAvatarSources } = require('../../services/avatarService');

function getSubscribeBatchKey() {
  const user = userService.getCurrentUser();
  return `taskpulse_subscribe_batch2_${(user && user.id) || 'guest'}`;
}

Page({
  data: {
    user: null,
    avatarSrc: '',
    useCloud: env.useCloud,
    notifications: [],
    unreadCount: 0,
    readCount: 0,
    showProfileModal: false,
    editName: '',
    editRole: '',
    editAvatarUrl: '',
    editAvatarSrc: '',
    editAvatarText: '微',
    savingProfile: false,
    subscribeNextBatch: false,
    subscribeSubmitting: false
  },

  async onShow() {
    reminderService.scanAndNotifyLocal();
    this.loadData();
    try {
      const user = await userService.ensureUser();
      await this.showUser(user);
      this.setData({ subscribeNextBatch: !!wx.getStorageSync(getSubscribeBatchKey()) });
    } catch (err) {
      console.error('获取用户信息失败:', err);
    }
  },

  async loadData() {
    try {
      const rawList = await reminderService.listNotifications();
      const list = rawList.map((n) => ({
        ...n,
        timeText: formatDateTime(n.createdAt),
        typeLabel: n.type === 'overdue' ? '逾期提醒' : n.type === 'reminder' ? '到期提醒' : n.type === 'taskCompleted' ? '任务完成' : '团队动态'
      }));
      const unreadCount = list.filter((n) => !n.read).length;
      const readCount = list.length - unreadCount;

      this.setData({ notifications: list, unreadCount, readCount });
      getApp().refreshReminderBadge();
    } catch (err) {
      console.error('加载提醒中心失败:', err);
    }
  },

  async showUser(user) {
    const request = (this.avatarRequest || 0) + 1;
    this.avatarRequest = request;
    const avatarUrl = user.avatarUrl;
    this.setData({ user, avatarSrc: '' });
    const sourceFor = await resolveAvatarSources([avatarUrl]);
    if (this.avatarRequest !== request) return;

    const avatarSrc = sourceFor(avatarUrl);
    const update = { avatarSrc };
    if (this.data.showProfileModal && this.data.editAvatarUrl === (avatarUrl || '')) {
      update.editAvatarSrc = avatarSrc;
    }
    this.setData(update);
  },

  onAvatarError(e) {
    if (this.data.avatarSrc === e.currentTarget.dataset.src) {
      this.setData({ avatarSrc: '' });
    }
  },

  onEditAvatarError(e) {
    if (this.data.editAvatarSrc === e.currentTarget.dataset.src) {
      this.setData({ editAvatarSrc: '' });
    }
  },

  onUserAvatarError() {
    this.setData({ 'user.avatarUrl': '' });
  },

  onOpenProfileModal() {
    const user = this.data.user || userService.getCurrentUser();
    const editName = user.name === '微信用户' ? '' : (user.name || '');
    this.setData({
      showProfileModal: true,
      editName,
      editRole: user.role || '',
      editAvatarUrl: user.avatarUrl || '',
      editAvatarSrc: this.data.avatarSrc,
      editAvatarText: (editName || user.avatarText || '微').slice(0, 1)
    });
  },

  onCloseProfileModal() {
    this.setData({ showProfileModal: false });
  },

  onChooseAvatar(e) {
    const { avatarUrl } = e.detail || {};
    if (avatarUrl) {
      this.setData({ editAvatarUrl: avatarUrl, editAvatarSrc: avatarUrl });
    }
  },

  onEditNameInput(e) {
    const editName = e.detail.value || '';
    const fallbackText = (this.data.user && this.data.user.avatarText) || '微';
    this.setData({
      editName,
      editAvatarText: editName.trim() ? editName.trim().slice(0, 1) : fallbackText
    });
  },

  onEditRoleInput(e) {
    this.setData({ editRole: e.detail.value });
  },

  async onSaveProfile() {
    const name = (this.data.editName || '').trim();
    if (!name) {
      wx.showToast({ title: '请输入或选择微信昵称', icon: 'none' });
      return;
    }

    this.setData({ savingProfile: true });
    try {
      const updated = await userService.updateProfile({
        name,
        role: (this.data.editRole || '').trim() || '任务协作者',
        avatarUrl: this.data.editAvatarUrl
      });
      this.setData({ showProfileModal: false });
      await this.showUser(updated);
      wx.showToast({ title: '资料已更新', icon: 'success' });
    } catch (err) {
      wx.showToast({ title: err.message || '保存失败，请重试', icon: 'none' });
    } finally {
      this.setData({ savingProfile: false });
    }
  },

  async onTapNotification(e) {
    const { id, taskid } = e.currentTarget.dataset;
    try {
      await reminderService.markAsRead(id);
      await this.loadData();
    } catch (err) {
      console.error('标记已读失败:', err);
    }
    if (taskid) {
      wx.navigateTo({
        url: `/pages/task-detail/task-detail?id=${taskid}`
      });
    }
  },

  async onDeleteNotification(e) {
    const { id } = e.currentTarget.dataset;
    if (!id) return;
    wx.showModal({
      title: '删除通知',
      content: '确定删除这条通知吗？删除后无法恢复。',
      success: async (res) => {
        if (!res.confirm) return;
        try {
          await reminderService.deleteNotification(id);
          await this.loadData();
          wx.showToast({ title: '通知已删除', icon: 'success' });
        } catch (err) {
          wx.showToast({ title: err.message || '删除失败，请重试', icon: 'none' });
        }
      }
    });
  },

  async onClearReadNotifications() {
    if (!this.data.readCount) return;
    wx.showModal({
      title: '清空已读通知',
      content: `确定删除全部 ${this.data.readCount} 条已读通知吗？未读通知会保留，删除后无法恢复。`,
      success: async (res) => {
        if (!res.confirm) return;
        try {
          await reminderService.deleteReadNotifications();
          await this.loadData();
          wx.showToast({ title: '已读通知已清空', icon: 'success' });
        } catch (err) {
          wx.showToast({ title: err.message || '清空失败，请重试', icon: 'none' });
        }
      }
    });
  },

  async onMarkAllRead() {
    try {
      await reminderService.markAllAsRead();
      await this.loadData();
      wx.showToast({ title: '已全部标为已读', icon: 'success' });
    } catch (err) {
      wx.showToast({ title: '操作失败，请重试', icon: 'none' });
    }
  },

  async onRequestSubscribe() {
    if (this.data.subscribeSubmitting) return;
    this.setData({ subscribeSubmitting: true });
    try {
      const batchKey = getSubscribeBatchKey();
      const isSecondBatch = !!wx.getStorageSync(batchKey);
      const keys = reminderService.getSubscribeBatchKeys(isSecondBatch);
      const res = await reminderService.requestSubscribe(keys, 'profile');
      if (res.mock) {
        wx.showModal({
          title: '订阅消息授权说明',
          content: res.message,
          showCancel: false
        });
        return;
      }

      if (res.busy) {
        wx.showToast({ title: '上一笔授权尚未结束，请稍后再试', icon: 'none' });
        return;
      }

      if (res.results && res.results.length > 0) {
        const batchCompleted = reminderService.isSubscribeBatchCompleted(keys, res.results);
        if (batchCompleted && isSecondBatch) {
          wx.removeStorageSync(batchKey);
          this.setData({ subscribeNextBatch: false });
        } else if (batchCompleted) {
          wx.setStorageSync(batchKey, true);
          this.setData({ subscribeNextBatch: true });
        }
        const statusText = {
          accept: '已授权',
          reject: '未授权（已拒绝）',
          ban: '已被微信限制接收',
          unknown: '开发者工具未返回状态，请真机核验',
          filter: '当前模板不在本次授权范围内',
          acceptWithAudio: '已授权（带声音提醒）'
        };
        const lines = res.results.map((item) =>
          `${item.label}：${statusText[item.status] || item.status}`
        );
        wx.showModal({
          title: '订阅授权结果',
          content: lines.join(String.fromCharCode(10)) + (isSecondBatch ? '' : '\n\n第二批是任务进度提醒：任务临近截止时提醒你及时安排，任务逾期时提醒你尽快处理，避免遗漏重要任务。准备好后再次点击按钮即可开启。'),
          showCancel: false
        });
        return;
      }

      const message = res.error && (res.error.errMsg || res.error.message)
        ? (res.error.errMsg || res.error.message)
        : '请稍后重试，或检查小程序订阅消息配置。';
      wx.showModal({
        title: '未完成订阅授权',
        content: message,
        showCancel: false
      });
    } catch (err) {
      wx.showToast({ title: '授权操作失败，请重试', icon: 'none' });
      console.error('订阅消息授权失败:', err);
    } finally {
      this.setData({ subscribeSubmitting: false });
    }
  },

  async onScanNow() {
    try {
      const { newAlerts } = await reminderService.scanNow();
      await this.loadData();
      wx.showToast({
        title: newAlerts > 0 ? `发现 ${newAlerts} 条新提醒` : '暂无新的到期/逾期任务',
        icon: 'none'
      });
    } catch (err) {
      wx.showToast({ title: '检查失败，请确认云函数已部署', icon: 'none' });
    }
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
