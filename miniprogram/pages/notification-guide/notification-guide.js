const reminderService = require('../../services/reminderService');
const userService = require('../../services/userService');

Page({
  data: { submitting: false },

  finishGuide() {
    const user = userService.getCurrentUser();
    if (user && user.id) {
      wx.setStorageSync(`taskpulse_subscribe_guide_${user.id}`, true);
    }
    wx.switchTab({ url: '/pages/index/index' });
  },

  async onEnableNotifications() {
    if (this.data.submitting) return;
    this.setData({ submitting: true });
    try {
      const result = await reminderService.requestSubscribe();
      if (result.mock) {
        wx.showModal({
          title: '订阅消息说明',
          content: result.message,
          showCancel: false,
          complete: () => this.finishGuide()
        });
        return;
      }
      const statusText = {
        accept: '已允许',
        reject: '未允许',
        ban: '已被微信限制',
        unknown: '状态未知'
      };
      const lines = (result.results || []).map((item) =>
        `${item.label}：${statusText[item.status] || item.status}`
      );
      wx.showModal({
        title: '授权结果',
        content: lines.length ? lines.join(String.fromCharCode(10)) : '本次没有完成授权，你仍然可以正常使用任务脉搏，之后可在个人中心再次开启。',
        showCancel: false,
        complete: () => this.finishGuide()
      });
    } catch (err) {
      wx.showModal({
        title: '授权暂未完成',
        content: '你仍然可以正常使用小程序，之后可在个人中心再次开启通知。',
        showCancel: false,
        complete: () => this.finishGuide()
      });
    } finally {
      this.setData({ submitting: false });
    }
  },


  async onEnableCompletionNotification() {
    try {
      const result = await reminderService.requestSubscribe(['taskCompleted']);
      const item = result.results && result.results[0];
      const status = item ? (item.status === 'accept' ? '已允许' : item.status === 'reject' ? '未允许' : item.status) : '未获取到授权结果';
      wx.showModal({
        title: '任务完成通知授权',
        content: `任务完成通知：${status}`,
        showCancel: false
      });
    } catch (err) {
      wx.showToast({ title: '授权操作失败，请稍后重试', icon: 'none' });
    }
  },

  onSkip() {
    this.finishGuide();
  }
});