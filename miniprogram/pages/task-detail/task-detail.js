const taskService = require('../../services/taskService');
const { formatDateTime } = require('../../utils/date');

Page({
  data: {
    taskId: '',
    task: null,
    commentText: '',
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
      task: { ...task, comments }
    });
  },

  async onChangeStatus(e) {
    const status = e.currentTarget.dataset.status;
    await taskService.updateTaskStatus(this.data.taskId, status);
    wx.showToast({ title: '状态已更新', icon: 'success' });
    this.loadTask();
  },

  onCommentInput(e) {
    this.setData({ commentText: e.detail.value });
  },

  async onSubmitComment() {
    const content = this.data.commentText.trim();
    if (!content) {
      wx.showToast({ title: '请输入协作备注', icon: 'none' });
      return;
    }
    await taskService.addTaskComment(this.data.taskId, content);
    this.setData({ commentText: '' });
    this.loadTask();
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
