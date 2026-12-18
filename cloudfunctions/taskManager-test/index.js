const cloud = require('wx-server-sdk');

exports.main = async () => ({
  ok: true,
  functionName: 'taskManager-test',
  sdkLoaded: Boolean(cloud),
  message: 'wx-server-sdk module loaded without cloud initialization'
});
