exports.main = async () => {
  try {
    const cloud = require('wx-server-sdk');
    cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
    return {
      ok: true,
      functionName: 'taskManager-test',
      sdkLoaded: Boolean(cloud),
      cloudInitialized: true,
      message: 'wx-server-sdk loaded and cloud.init completed'
    };
  } catch (err) {
    return {
      ok: false,
      functionName: 'taskManager-test',
      errorName: err && err.name ? err.name : 'UnknownError',
      errorMessage: err && err.message ? err.message : String(err),
      errorStack: err && err.stack ? String(err.stack).slice(0, 4000) : ''
    };
  }
};
