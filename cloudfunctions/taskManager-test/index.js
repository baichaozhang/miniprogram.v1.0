const cloud = require('wx-server-sdk');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

exports.main = async () => ({
  ok: true,
  functionName: 'taskManager-test',
  message: 'Cloud function runtime initialized successfully'
});
