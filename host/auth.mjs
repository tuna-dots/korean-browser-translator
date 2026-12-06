import http from 'node:http';
import { randomBytes, randomUUID, createHash, timingSafeEqual } from 'node:crypto';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { checkedFetch } from './http.mjs';
import { openBrowser } from './windows.mjs';
import { AppError } from '../shared/policy.mjs';
const ISSUER = 'https://auth.openai.com';
const RESOURCE = 'https://api.openai.com/v1';
export function makeTransaction() {
  const verifier = randomBytes(64).toString('base64url');
  return { state: randomBytes(32).toString('base64url'), nonce: randomBytes(32).toString('base64url'), verifier, challenge: createHash('sha256').update(verifier).digest('base64url'), expires: Date.now() + 600000 };
}
export function consumeCallback(url, tx, account) {
  const incoming = Buffer.from(url.searchParams.get('state') ?? ''); const expected = Buffer.from(tx.state);
  if (tx.used || Date.now() >= tx.expires || incoming.length !== expected.length || !timingSafeEqual(incoming, expected)) throw new AppError('invalid_state', '로그인 요청을 확인할 수 없습니다. 새 로그인 요청으로 다시 시도해 주세요.');
  tx.used = true;
  if (url.searchParams.has('error')) throw new AppError('login_denied', '로그인 또는 권한 동의가 취소되었습니다.');
  const clientId = url.searchParams.get('client_id') ?? account?.client_id;
  if (!clientId || clientId === 'dynamic_agent_client' || !/^oaiapp_[\w-]+$/.test(clientId) || (account && account.client_id !== clientId)) throw new AppError('invalid_client', '발급된 로그인 클라이언트를 확인할 수 없습니다.');
  const code = url.searchParams.get('code');
  if (!code || code.length > 4096) throw new AppError('invalid_code', '로그인 응답에 유효한 코드가 없습니다.');
  return { code, clientId };
}
export async function verifyIdentity(token, keyset, clientId, nonce, previous) {
  const { payload } = await jwtVerify(token, keyset, { issuer: ISSUER, audience: clientId, requiredClaims: ['sub', 'exp', 'iat', 'nonce'], clockTolerance: 5, algorithms: ['RS256'] });
  if (payload.nonce !== nonce || typeof payload.sub !== 'string' || !payload.sub || (previous && payload.sub !== previous.subject)) throw new AppError('identity_mismatch', '계정 신원 확인에 실패했습니다.');
  return payload;
}
export class Auth {
  constructor(vault, { fetcher = fetch, opener = openBrowser, notify = () => {} } = {}) { this.vault = vault; this.fetcher = fetcher; this.opener = opener; this.notify = notify; this.pending = null; this.refreshes = new Map(); }
  async metadata() {
    if (this.config) return this.config;
    const value = await (await checkedFetch(`${ISSUER}/.well-known/openid-configuration`, {}, this.fetcher)).json();
    if (value.issuer !== ISSUER) throw new AppError('discovery_error', '인증 서버 정보를 확인할 수 없습니다.');
    for (const field of ['authorization_endpoint', 'token_endpoint', 'jwks_uri', 'revocation_endpoint']) if (value[field]) {
      const url = new URL(value[field]); if (url.origin !== ISSUER || url.username || url.password) throw new AppError('discovery_error', '인증 서버 주소가 올바르지 않습니다.');
    }
    if (!value.authorization_endpoint || !value.token_endpoint || !value.jwks_uri) throw new AppError('discovery_error', '인증 서버 정보가 불완전합니다.');
    this.keyset = createRemoteJWKSet(new URL(value.jwks_uri)); this.config = value; return value;
  }
  async start(accountId = '') {
    if (this.pending) throw new AppError('login_pending', '브라우저에서 진행 중인 로그인을 완료하거나 취소해 주세요.');
    const state = await this.vault.load(); const previous = accountId ? state.accounts.find(a => a.id === accountId) : null;
    if (accountId && !previous) throw new AppError('unknown_account', '저장된 계정이 없습니다.');
    const config = await this.metadata(); const hostId = await this.vault.hostId(); const tx = makeTransaction(); const registeredClient=previous?.client_id??this.retryClient;
    const server = http.createServer();
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
    tx.redirectUri = `http://127.0.0.1:${server.address().port}/auth/callback`;
    const close = () => { clearTimeout(tx.timer); server.close(); server.closeAllConnections(); if (this.pending?.tx === tx) this.pending = null; };
    tx.timer = setTimeout(() => { close(); this.notify({ type: 'auth', ok: false, error: { code: 'login_timeout', message: '로그인 시간이 초과되었습니다. 다시 시작해 주세요.' } }); }, 600000);
    this.pending = { tx, close };
    server.on('request', async (req, res) => {
      const callback = new URL(req.url, tx.redirectUri);
      if (req.method !== 'GET' || callback.pathname !== '/auth/callback') { res.writeHead(404); res.end(); return; }
      res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.setHeader('Cache-Control', 'no-store'); res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'"); res.setHeader('Referrer-Policy', 'no-referrer');
      try {
        const { code, clientId } = consumeCallback(callback, tx, registeredClient?{client_id:registeredClient}:null);
        let tokens;
        try { tokens = await (await checkedFetch(config.token_endpoint, { method: 'POST', body: new URLSearchParams({ grant_type: 'authorization_code', code, client_id: clientId, code_verifier: tx.verifier, redirect_uri: tx.redirectUri, resource: RESOURCE }), headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }, this.fetcher)).json(); }
        catch(error){if(error.code==='invalid_grant'&&!previous)this.retryClient=clientId;throw error;}
        const identity = await verifyIdentity(tokens.id_token, this.keyset, clientId, tx.nonce, previous);
        const scopes = typeof tokens.scope === 'string' ? tokens.scope.split(/\s+/) : [];
        if (scopes.includes('chatgpt.tokens.use.direct') && (typeof tokens.access_token !== 'string' || tokens.token_type?.toLowerCase() !== 'bearer')) throw new AppError('token_error', '구독 사용 토큰을 확인할 수 없습니다.');
        const account = previous ?? { id: randomUUID(), label: `연결 ${state.accounts.length + 1}` };
        Object.assign(account, { subject: identity.sub, issuer: ISSUER, email: typeof identity.email === 'string' ? identity.email : '', client_id: clientId, id_token: tokens.id_token, access_token: tokens.access_token ?? '', refresh_token: tokens.refresh_token ?? '', scopes, expiresAt: Date.now() + (Number(tokens.expires_in) || 3600) * 1000 });
        if (!previous) state.accounts.push(account); state.active = account.id; state.settings.model = '';
        await this.vault.save();this.retryClient=null;
        res.end('<!doctype html><html lang="ko"><meta charset="utf-8"><title>계정 연결 완료</title><body><h1>ChatGPT 계정 연결 완료</h1><p>이 창을 닫고 한국어 번역기 설정에서 모델을 선택해 주세요.</p></body></html>');
        this.notify({ type: 'auth', ok: true });
      } catch { res.statusCode = 400; res.end('<!doctype html><html lang="ko"><meta charset="utf-8"><title>계정 연결 실패</title><body><h1>계정 연결에 실패했습니다</h1><p>한국어 번역기 설정으로 돌아가 다시 로그인해 주세요.</p></body></html>'); this.notify({ type: 'auth', ok: false, error: { code: 'login_failed', message: '계정 연결을 확인할 수 없습니다. 다시 로그인해 주세요.' } }); }
      finally { close(); }
    });
    const params = { client_id: registeredClient ?? 'dynamic_agent_client', ext_agent_host_id: hostId, response_type: 'code', redirect_uri: tx.redirectUri, scope: 'openid profile email offline_access resource.invoke chatgpt.tokens.use.direct', resource: RESOURCE, state: tx.state, nonce: tx.nonce, code_challenge_method: 'S256', code_challenge: tx.challenge };
    if (!registeredClient) params.agent_name_hint = '한국어 번역기';
    if (previous?.id_token) params.id_token_hint = previous.id_token;
    if (previous?.email) params.login_hint = previous.email;
    const url = new URL(config.authorization_endpoint); url.search = new URLSearchParams(params).toString();
    try { await this.opener(url.href); } catch (error) { close(); throw error; }
    return { pending: true };
  }
  cancel() { this.pending?.close(); return { pending: false }; }
  async token(account) {
    if (!account?.access_token || account.signingOut) throw new AppError('not_connected', '설정 화면에서 ChatGPT 계정을 연결해 주세요.');
    if (!account.scopes.includes('chatgpt.tokens.use.direct')) throw new AppError('plan_disabled', 'ChatGPT 구독 사용 권한을 허용한 뒤 다시 로그인해 주세요.');
    if (account.expiresAt > Date.now() + 60000) return account.access_token;
    if (this.refreshes.has(account.id)) return this.refreshes.get(account.id);
    const task = this.refresh(account).finally(() => this.refreshes.delete(account.id)); this.refreshes.set(account.id, task); return task;
  }
  async refresh(account) {
    if (!account.refresh_token) throw new AppError('invalid_grant', '설정 화면에서 계정을 다시 연결해 주세요.');
    const config = await this.metadata();
    const tokens = await (await checkedFetch(config.token_endpoint, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'refresh_token', client_id: account.client_id, refresh_token: account.refresh_token, resource: RESOURCE }) }, this.fetcher)).json();
    if (typeof tokens.access_token !== 'string' || tokens.token_type?.toLowerCase() !== 'bearer') throw new AppError('token_error', '계정 갱신 응답이 올바르지 않습니다.');
    account.access_token = tokens.access_token; account.refresh_token = tokens.refresh_token ?? account.refresh_token;
    account.expiresAt = Date.now() + (Number(tokens.expires_in) || 3600) * 1000;
    if (typeof tokens.scope === 'string') account.scopes = tokens.scope.split(/\s+/);
    if (!account.scopes.includes('chatgpt.tokens.use.direct')) throw new AppError('plan_disabled', '구독 사용 권한을 다시 허용해 주세요.');
    await this.vault.save(); return account.access_token;
  }
  async logout(id) {
    const state = await this.vault.load(); const account = state.accounts.find(a => a.id === id);
    if (!account) throw new AppError('unknown_account', '계정을 찾을 수 없습니다.');
    account.signingOut=true;await this.refreshes.get(account.id)?.catch(()=>{});
    let revoked = !account.refresh_token;
    if (account.refresh_token) {
      for (let i = 0; i < 2 && !revoked; i++) {
        try { const config = await this.metadata(); if (!config.revocation_endpoint) break;
          await checkedFetch(config.revocation_endpoint, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: account.refresh_token, token_type_hint: 'refresh_token', client_id: account.client_id }) }, this.fetcher); revoked = true;
        } catch { if (!i) await new Promise(r => setTimeout(r, 500)); }
      }
    }
    account.access_token = ''; account.refresh_token = ''; account.id_token = ''; account.scopes = [];delete account.signingOut;
    if (state.active === id) state.active = ''; await this.vault.save();
    return { revoked, message: revoked ? '로그아웃했습니다.' : '로컬 로그아웃을 완료했지만 서버 권한 해제를 확인하지 못했습니다. ChatGPT 설정에서 앱 연결을 해제해 주세요.' };
  }
}
