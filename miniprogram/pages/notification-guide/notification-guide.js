const reminderService = require('../../services/reminderService');
const userService = require('../../services/userService');

function getSubscribeBatchKey() {
  const user = userService.getCurrentUser();
  return `taskpulse_subscribe_batch2_${(user && user.id) || 'guest'}`;
}

Page({
  data: { submitting: false, subscribeNextBatch: false },

  onLoad() {
    this.setData({ subscribeNextBatch: !!wx.getStorageSync(getSubscribeBatchKey()) });
  },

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
      const batchKey = getSubscribeBatchKey();
      const isSecondBatch = !!wx.getStorageSync(batchKey);
      const keys = isSecondBatch
        ? ['taskReminder', 'taskOverdue']
        : ['taskAssignment', 'taskCompleted', 'taskMention'];
      const result = await reminderService.requestSubscribe(keys);
      if (result.mock) {
        wx.showModal({
          title: '订阅消息说明',
          content: result.message,
          showCancel: false,
          complete: () => this.finishGuide()
        });
        return;
      }
      const expectedCount = keys.filter((key) => {
        const item = result.results && result.results.find((entry) => entry.key === key);
        return item && ['accept', 'reject', 'ban', 'acceptWithAudio'].includes(item.status);
      }).length;
      const batchCompleted = expectedCount === keys.length;
      if (batchCompleted && !isSecondBatch) {
        wx.setStorageSync(batchKey, true);
        this.setData({ subscribeNextBatch: true });
      } else if (batchCompleted && isSecondBatch) {
        wx.removeStorageSync(batchKey);
        this.setData({ subscribeNextBatch: false });
      }
      const statusText = {
        accept: '已允许',
        reject: '未允许',
        ban: '已被微信限制',
        unknown: '状态未知',
        filter: '当前模板不在本次授权范围内',
        acceptWithAudio: '已允许（带声音提醒）'
      };
      const lines = (result.results || []).map((item) =>
        `${item.label}：${statusText[item.status] || item.status}`
      );
      wx.showModal({
        title: '授权结果',
        content: lines.length
          ? lines.join(String.fromCharCode(10)) + (isSecondBatch ? '' : '\n\n第二批是任务进度提醒：任务临近截止时提醒你及时安排，任务逾期时提醒你尽快处理，避免遗漏重要任务。准备好后再次点击下方按钮即可开启。')
          : '本次没有完成授权，你仍然可以正常使用任务脉搏。',
        showCancel: false,
        complete: () => { if (isSecondBatch || !result.results || !result.results.length) this.finishGuide(); }
      });
    } catch (err) {
      wx.showModal({
        title: '授权暂未完成',
        content: '你仍然可以正常使用小程序，之后可在个人中心再次开启通知。',
        showCancel: false
      });
    } finally {
      this.setData({ submitting: false });
    }
  },


  onSkip() {
    this.finishGuide();
  }
});