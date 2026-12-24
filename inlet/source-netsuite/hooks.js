'use strict';
// Code the NetSuite config cannot say on its own.
//
// netsuiteAuth, NetSuite's OAuth 2.0 machine-to-machine sign-in (client
// credentials with a certificate): a JWT naming the integration's client ID
// (iss), the token endpoint (aud) and the scope rest_webservices, signed with
// the private key of a certificate uploaded to NetSuite (PS256 for an RSA key,
// ES256 for an EC key; the header's kid is the certificate ID NetSuite gave
// it), is exchanged for an access token at
// https://<account>.suitetalk.api.netsuite.com/services/rest/auth/oauth2/v1/token
// (grant_type=client_credentials, client_assertion_type=...jwt-bearer,
// client_assertion=<JWT>). The access token (an hour) is kept until a minute
// before it runs out and shared by every sync with the same settings.

const crypto = require('node:crypto');

const sessions = new Map();

// 1234567_SB1 → host 1234567-sb1.suitetalk.api.netsuite.com
const hostOf = (account) => `${String(account || '').trim().toLowerCase().replace(/_/g, '-')}.suitetalk.api.netsuite.com`;
const tokenUrlOf = (account) => `https://${hostOf(account)}/services/rest/auth/oauth2/v1/token`;
const b64url = (v) => Buffer.from(typeof v === 'string' ? v : JSON.stringify(v)).toString('base64url');

const configError = (message) => {
  const out = new Error(message);
  // No status on purpose: the check's messages for API answers do not apply.
  out.failureType = 'config_error';
  return out;
};

// The signed client assertion; exported for the tests.
const clientAssertion = (config, now = Date.now()) => {
  let key;
  try {
    key = crypto.createPrivateKey(String(config.private_key || '').replace(/\\n/g, '\n').trim());
  } catch (error) {
    throw configError(`The private key could not be read (${error.message}). Paste the whole PEM file, from -----BEGIN PRIVATE KEY----- to -----END PRIVATE KEY-----.`);
  }
  const ec = key.asymmetricKeyType === 'ec';
  if (!ec && key.asymmetricKeyType !== 'rsa') throw configError('The private key must be an RSA or EC key.');
  const iat = Math.floor(now / 1000);
  const header = { alg: ec ? 'ES256' : 'PS256', typ: 'JWT', kid: String(config.certificate_id || '').trim() };
  const payload = { iss: String(config.client_id || '').trim(), scope: ['rest_webservices'], aud: tokenUrlOf(config.account_id), iat, exp: iat + 3600 };
  const input = `${b64url(header)}.${b64url(payload)}`;
  const signature = ec
    ? crypto.sign('sha256', Buffer.from(input), { key, dsaEncoding: 'ieee-p1363' })
    : crypto.sign('sha256', Buffer.from(input), { key, padding: crypto.constants.RSA_PKCS1_PSS_PADDING, saltLength: 32 });
  return `${input}.${signature.toString('base64url')}`;
};

// auth hook: { headers } with a Bearer access token.
const netsuiteAuth = async (scope, { http }) => {
  const { config } = scope;
  const name = crypto.createHash('sha256').update([config.account_id, config.client_id, config.certificate_id, config.private_key].map((v) => String(v || '').trim()).join('|')).digest('hex').slice(0, 32);
  const session = sessions.get(name);
  if (session && Date.now() < session.until) return { headers: { authorization: `Bearer ${session.token}` } };
  let res;
  try {
    res = await http.request({
      method: 'POST',
      url: tokenUrlOf(config.account_id),
      form: { grant_type: 'client_credentials', client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer', client_assertion: clientAssertion(config) },
      retries: 2,
      errorText: (status, body) => (body && (body.error_description || body.error)) || '',
    });
  } catch (error) {
    if (error.status === 400 || error.status === 401 || error.status === 403) {
      const detail = error.body && (error.body.error_description || error.body.error);
      throw configError(`NetSuite refused the sign-in${detail ? ` (${detail})` : ''}. Check the account ID, the client ID of the integration, the certificate ID and private key, and that the certificate is mapped to an entity and role on the OAuth 2.0 client credentials setup page.`);
    }
    throw error;
  }
  const body = res.body || {};
  if (!body.access_token) throw configError('NetSuite sent no access token.');
  sessions.set(name, { token: body.access_token, until: Date.now() + Math.max(60, Number(body.expires_in || 3600) - 60) * 1000 });
  return { headers: { authorization: `Bearer ${body.access_token}` } };
};

// Not a hook: tests forget access tokens.
const forgetAccessTokens = () => sessions.clear();

module.exports = { netsuiteAuth, clientAssertion, forgetAccessTokens };
