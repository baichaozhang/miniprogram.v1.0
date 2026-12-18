exports.main = async () => {
  try {
    const cloud = require('wx-server-sdk');
    return {
      ok: true,
      functionName: 'taskManager-test',
      sdkLoaded: Boolean(cloud),
      message: 'wx-server-sdk module loaded'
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
