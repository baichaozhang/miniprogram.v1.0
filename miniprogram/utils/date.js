function pad(n) {
  return n < 10 ? `0${n}` : `${n}`;
}

function formatDateTime(ts, withYear = false) {
  if (!ts) return '';
  const d = new Date(ts);
  const year = d.getFullYear();
  const month = pad(d.getMonth() + 1);
  const day = pad(d.getDate());
  const hour = pad(d.getHours());
  const min = pad(d.getMinutes());
  return withYear
    ? `${year}-${month}-${day} ${hour}:${min}`
    : `${month}-${day} ${hour}:${min}`;
}

function formatDateInput(ts) {
  const d = new Date(ts || Date.now());
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function formatTimeInput(ts) {
  const d = new Date(ts || Date.now());
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function combineDateTime(dateStr, timeStr) {
  const normalized = `${dateStr} ${timeStr}:00`.replace(/-/g, '/');
  return new Date(normalized).getTime();
}

function formatDuration(ms) {
  const totalMinutes = Math.max(1, Math.floor(ms / 60000));
  const days = Math.floor(totalMinutes / (24 * 60));
  const hours = Math.floor((totalMinutes % (24 * 60)) / 60);
  const minutes = totalMinutes % 60;

  if (days > 0) {
    return hours > 0 ? `${days}天${hours}小时` : `${days}天`;
  }
  if (hours > 0) {
    return minutes > 0 ? `${hours}小时${minutes}分` : `${hours}小时`;
  }
  return `${minutes}分钟`;
}

function getDueMeta(dueAt, status, completedAt) {
  if (status === 'done') {
    const hasCompletionTiming = Number.isFinite(Number(completedAt)) && Number(completedAt) > 0;
    const hasDueTime = Number.isFinite(Number(dueAt)) && Number(dueAt) > 0;
    const completedLate = hasCompletionTiming && hasDueTime && Number(completedAt) > Number(dueAt);
    return {
      isOverdue: false,
      isDueSoon: false,
      label: completedLate
        ? '已逾期完成'
        : hasCompletionTiming && hasDueTime
          ? '已于截止前完成'
          : '已完成',
      shortLabel: completedLate ? '逾期完成' : '已完成',
      level: 'success'
    };
  }

  const now = Date.now();
  const diff = dueAt - now;

  if (diff < 0) {
    const overdueText = formatDuration(Math.abs(diff));
    return {
      isOverdue: true,
      isDueSoon: false,
      label: `已逾期 ${overdueText}`,
      shortLabel: `逾期 ${overdueText}`,
      level: 'danger'
    };
  }

  if (diff <= 2 * 3600 * 1000) {
    const remainText = formatDuration(diff);
    return {
      isOverdue: false,
      isDueSoon: true,
      label: `剩余 ${remainText} 到期`,
      shortLabel: `${remainText}后到期`,
      level: 'warning'
    };
  }

  return {
    isOverdue: false,
    isDueSoon: false,
    label: `截止 ${formatDateTime(dueAt)}`,
    shortLabel: formatDateTime(dueAt),
    level: 'normal'
  };
}

module.exports = {
  formatDateTime,
  formatDateInput,
  formatTimeInput,
  combineDateTime,
  formatDuration,
  getDueMeta
};
