'use strict';
// Code the Slack config cannot say on its own. Slack's Web API answers most
// errors with HTTP 200 and { ok: false, error }, so every stream reads its
// records through slackOk, which turns such an answer into an error instead
// of an empty page.

const slackOk = (response) => {
  if (response && response.ok === false) {
    const error = new Error(`Slack answered: ${response.error || 'unknown error'}${response.needed ? ` (the app needs the scope ${response.needed})` : ''}`);
    if (['invalid_auth', 'not_authed', 'account_inactive', 'token_revoked', 'token_expired', 'missing_scope', 'not_in_channel'].includes(response.error)) error.failureType = 'config_error';
    throw error;
  }
  return response || {};
};

module.exports = { slackOk };
