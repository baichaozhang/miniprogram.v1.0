const taskService = require('../../services/taskService');
const { formatDateTime } = require('../../utils/date');

Page({
  data: {
    taskId: '',
    task: null,
    commentText: '',
    submittingComment: false,
    showMentionPicker: false,
    showDurationStats: false,
    selectedMentions: [],
    statusOptions: [
      { key: 'todo', label: '待办' },
      { key: 'doing', label: '进行中' },
      { key: 'done', label: '已完成' }
    ]
  },

  onLoad(options) {
    this.setData({ taskId: options.id || '' });
  },

  onShow() {
    this.loadTask();
  },

  onPullDownRefresh() {
    this.loadTask().finally(() => {
      wx.stopPullDownRefresh();
    });
  },

  async loadTask() {
    if (!this.data.taskId) return;
    const task = await taskService.getTaskById(this.data.taskId);
    if (!task) {
      wx.showToast({ title: '任务不存在', icon: 'none' });
      return;
    }
    const comments = (task.comments || []).map((c) => ({
      ...c,
      timeText: formatDateTime(c.createdAt)
    }));
    this.setData({
      task: { ...task, comments },
      showDurationStats: false
    });
  },

  onToggleDurationStats() {
    this.setData({ showDurationStats: !this.data.showDurationStats });
  },

  async onChangeStatus(e) {
    if (this.data.task && this.data.task.canUpdateStatus === false) {
      wx.showToast({ title: '仅任务负责人、创建者或团队管理员可修改', icon: 'none' });
      return;
    }
    const status = e.currentTarget.dataset.status;
    try {
      await taskService.updateTaskStatus(this.data.taskId, status);
      wx.showToast({ title: '状态已更新', icon: 'success' });
      this.loadTask();
    } catch (err) {
      wx.showToast({ title: err.message || '状态更新失败', icon: 'none' });
    }
  },

  onCommentInput(e) {
    this.setData({ commentText: e.detail.value });
  },

  onToggleMentionPicker() {
    this.setData({ showMentionPicker: !this.data.showMentionPicker });
  },

  onSelectMention(e) {
    const { id, name } = e.currentTarget.dataset;
    if (!id || !name) return;
    const tag = `@${name} `;
    const current = this.data.commentText || '';
    const nextText = current.includes(tag) ? current : `${current}${tag}`;
    const exists = (this.data.selectedMentions || []).some((m) => m.id === id);
    const nextMentions = exists
      ? this.data.selectedMentions
      : [...(this.data.selectedMentions || []), { id, name }];
    this.setData({
      commentText: nextText,
      selectedMentions: nextMentions,
      showMentionPicker: false
    });
  },

  async onSubmitComment() {
    if (this.data.submittingComment) return;
    const content = this.data.commentText.trim();
    if (!content) {
      wx.showToast({ title: '请输入协作备注', icon: 'none' });
      return;
    }
    const activeMentions = (this.data.selectedMentions || []).filter((m) =>
      content.includes(`@${m.name}`)
    );
    this.setData({ submittingComment: true });
    try {
      await taskService.addTaskComment(this.data.taskId, content, activeMentions);
      this.setData({ commentText: '', selectedMentions: [], showMentionPicker: false });
      await this.loadTask();
    } catch (err) {
      wx.showToast({ title: err.message || '发送失败，请重试', icon: 'none' });
    } finally {
      this.setData({ submittingComment: false });
    }
  },

  onEditTask() {
    wx.navigateTo({
      url: `/pages/task-form/task-form?id=${this.data.taskId}`
    });
  },

  onDeleteTask() {
    wx.showModal({
      title: '确认删除',
      content: '删除后无法恢复，确定要删除该任务吗？',
      confirmColor: '#DC2626',
      success: async (res) => {
        if (res.confirm) {
          await taskService.deleteTask(this.data.taskId);
          wx.showToast({ title: '已删除', icon: 'success' });
          setTimeout(() => {
            wx.navigateBack();
          }, 500);
        }
      }
    });
  }
});
