const env = require('../config/env');
const storage = require('./storage');

let pendingLoginPromise = null;
let hasSyncedThisLaunch = false;

function isLocalTempFile(path) {
  if (!path) return false;
  if (/^cloud:\/\//i.test(path)) return false;
  if (/^(wxfile:\/\/|http:\/\/tmp\/|https:\/\/tmp\/|http:\/\/usr\/|https:\/\/usr\/|http:\/\/127\.0\.0\.1)/i.test(path)) {
    return true;
  }
  return !/^https?:\/\//i.test(path);
}

function syncUserToGlobal(user) {
  try {
    const app = getApp();
    if (app && app.globalData) {
      app.globalData.currentUser = user;
    }
  } catch (e) {
    // App 初始化早期可能尚未就绪
  }
}

async function ensureUser(forceRefresh = false) {
  if (!env.useCloud) {
    storage.ensureSeedData();
    const localUser = storage.getCurrentUser();
    syncUserToGlobal(localUser);
    return localUser;
  }

  const cached = storage.getCurrentUser();
  if (!forceRefresh && hasSyncedThisLaunch && cached && cached.id && !isLocalTempFile(cached.avatarUrl)) {
    syncUserToGlobal(cached);
    return cached;
  }

  if (pendingLoginPromise && !forceRefresh) {
    return pendingLoginPromise;
  }

  pendingLoginPromise = wx.cloud
    .callFunction({
      name: 'taskManager',
      data: { action: 'login' }
    })
    .then((res) => {
      const user = res && res.result && res.result.user;
      if (!user || !user.id) {
        throw new Error('未能获取微信登录用户信息');
      }
      hasSyncedThisLaunch = true;
      storage.saveCurrentUser(user);
      syncUserToGlobal(user);
      return user;
    })
    .finally(() => {
      pendingLoginPromise = null;
    });

  return pendingLoginPromise;
}

function getCurrentUser() {
  return storage.getCurrentUser();
}

async function uploadAvatarIfNeeded(avatarUrl, userId) {
  if (!avatarUrl || !env.useCloud) return avatarUrl || '';
  if (!isLocalTempFile(avatarUrl)) {
    return avatarUrl;
  }

  const extMatch = avatarUrl.match(/\.([a-zA-Z0-9]+)$/);
  const ext = extMatch ? extMatch[1] : 'png';
  const cloudPath = `avatars/${userId || 'wx'}_${Date.now()}.${ext}`;

  const uploadRes = await wx.cloud.uploadFile({
    cloudPath,
    filePath: avatarUrl
  });
  return uploadRes.fileID;
}

async function updateProfile({ name, role, avatarUrl }) {
  const current = await ensureUser();
  const cleanName = (name || '').trim() || current.name || '微信用户';
  const cleanRole = (role || '').trim() || current.role || '任务协作者';
  const cleanAvatarText = cleanName.slice(0, 1);

  let finalAvatarUrl = avatarUrl !== undefined ? avatarUrl : current.avatarUrl || '';
  if (env.useCloud && finalAvatarUrl) {
    finalAvatarUrl = await uploadAvatarIfNeeded(finalAvatarUrl, current.id);
  }

  if (env.useCloud) {
    const res = await wx.cloud.callFunction({
      name: 'taskManager',
      data: {
        action: 'updateProfile',
        payload: {
          name: cleanName,
          role: cleanRole,
          avatarUrl: finalAvatarUrl
        }
      }
    });
    const updatedUser = res && res.result && res.result.user;
    storage.saveCurrentUser(updatedUser);
    syncUserToGlobal(updatedUser);
    return updatedUser;
  }

  const updatedUser = {
    ...current,
    name: cleanName,
    role: cleanRole,
    avatarUrl: finalAvatarUrl,
    avatarText: cleanAvatarText
  };
  storage.saveCurrentUser(updatedUser);

  // 本地模式下同步更新所属团队成员显示信息
  const teams = storage.getTeams().map((team) => ({
    ...team,
    members: (team.members || []).map((m) =>
      m.id === updatedUser.id
        ? {
            ...m,
            name: updatedUser.name,
            avatarUrl: updatedUser.avatarUrl,
            avatarText: updatedUser.avatarText
          }
        : m
    )
  }));
  storage.saveTeams(teams);
  syncUserToGlobal(updatedUser);
  return updatedUser;
}

module.exports = {
  ensureUser,
  getCurrentUser,
  updateProfile
};
