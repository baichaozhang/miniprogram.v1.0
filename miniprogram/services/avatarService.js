const isCloudFile = (url) => typeof url === 'string' && url.startsWith('cloud://');

async function resolveAvatarSources(urls) {
  const sources = new Map();
  const files = [...new Set(urls.filter(isCloudFile))];

  for (let offset = 0; offset < files.length; offset += 50) {
    try {
      const { fileList } = await wx.cloud.getTempFileURL({
        fileList: files.slice(offset, offset + 50)
      });
      for (const file of fileList) {
        if (file.status === 0 && file.tempFileURL) {
          sources.set(file.fileID, file.tempFileURL);
        } else {
          console.warn('获取头像链接失败:', file.status, file.errMsg);
        }
      }
    } catch (err) {
      console.warn('获取头像链接失败:', err);
    }
  }

  return (url) => isCloudFile(url) ? sources.get(url) || '' : url || '';
}

async function withTeamAvatars(teams) {
  const urls = teams.flatMap((team) => (team.members || [])
    .filter((member) => typeof member.avatarSrc !== 'string')
    .map((member) => member.avatarUrl));
  const sourceFor = await resolveAvatarSources(urls);
  return teams.map((team) => ({
    ...team,
    members: (team.members || []).map((member) => ({
      ...member,
      avatarSrc: typeof member.avatarSrc === 'string' ? member.avatarSrc : sourceFor(member.avatarUrl)
    }))
  }));
}

module.exports = { resolveAvatarSources, withTeamAvatars };
