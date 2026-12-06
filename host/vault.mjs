import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { protect, unprotect } from './windows.mjs';
import { AppError, DEFAULTS } from '../shared/policy.mjs';
import { KEY_PROVIDERS, maskApiKey } from '../shared/providers.mjs';
export class Vault {
  constructor(folder, crypto = { protect, unprotect }) { this.folder = folder; this.crypto = crypto; this.state = null; this.tail = Promise.resolve(); }
  async load() {
    if (this.state) return this.state;
    try { this.state = JSON.parse(await this.crypto.unprotect(await fs.readFile(path.join(this.folder, 'credentials.dpapi'), 'utf8'))); }
    catch (err) { if (err.code !== 'ENOENT') throw new AppError('vault_error', '저장된 계정 정보를 해독할 수 없습니다. 같은 Windows 사용자로 실행해 주세요.'); }
    this.state ??= { version: 1, hostId: '', active: '', accounts: [], providerSecrets: {}, settings: { ...DEFAULTS } };
    this.state.providerSecrets ??= {};
    return this.state;
  }
  async save() {
    const state = JSON.stringify(await this.load());
    const operation = this.tail.catch(() => {}).then(async () => {
      await fs.mkdir(this.folder, { recursive: true });
      const target = path.join(this.folder, 'credentials.dpapi'); const tmp = `${target}.${randomUUID()}.tmp`;
      await fs.writeFile(tmp, await this.crypto.protect(state), { mode: 0o600 });
      await fs.rename(tmp, target);
    });
    this.tail = operation; return operation;
  }
  async hostId() { const state = await this.load(); if (!state.hostId) { state.hostId = `urn:uuid:${randomUUID()}`; await this.save(); } return state.hostId; }
  async active() { const state = await this.load(); return state.accounts.find(a => a.id === state.active); }
  async settings() { return { ...DEFAULTS, ...(await this.load()).settings }; }
  async getProviderKey(provider) {
    if (!KEY_PROVIDERS.includes(provider)) return '';
    const state = await this.load();
    return typeof state.providerSecrets?.[provider] === 'string' ? state.providerSecrets[provider] : '';
  }
  async setProviderKey(provider, apiKey = '') {
    if (!KEY_PROVIDERS.includes(provider)) throw new AppError('invalid_settings', 'API 키를 저장할 수 없는 공급자입니다.');
    if (typeof apiKey !== 'string' || apiKey.length > 400 || /[\r\n\0]/.test(apiKey)) throw new AppError('invalid_settings', 'API 키 형식이 올바르지 않습니다.');
    const state = await this.load();
    const trimmed = apiKey.trim();
    if (trimmed) state.providerSecrets[provider] = trimmed;
    else delete state.providerSecrets[provider];
    await this.save();
  }
  async providerKeySummary() {
    const state = await this.load();
    const summary = {};
    for (const provider of KEY_PROVIDERS) {
      const value = state.providerSecrets?.[provider];
      summary[provider] = { configured: Boolean(value), hint: maskApiKey(value) };
    }
    return summary;
  }
  async snapshot() {
    const state = await this.load(); const account = await this.active();
    const settings = await this.settings();
    const providerKeys = await this.providerKeySummary();
    const oauthConnected = !!account?.access_token;
    const oauthPlanEnabled = account?.scopes?.includes('chatgpt.tokens.use.direct') ?? false;
    const provider = settings.provider ?? 'chatgpt_oauth';
    let connected = oauthConnected;
    let planEnabled = oauthPlanEnabled;
    if (provider !== 'chatgpt_oauth') {
      if (KEY_PROVIDERS.includes(provider) && provider !== 'local_llm') {
        connected = providerKeys[provider]?.configured ?? false;
        planEnabled = connected;
      } else if (provider === 'local_llm') {
        connected = Boolean(settings.localEndpoint);
        planEnabled = connected;
      } else if (provider === 'cli') {
        connected = Boolean(settings.cliPreset !== 'custom' || settings.cliCommand?.trim());
        planEnabled = connected;
      }
    }
    return {
      active: state.active,
      accounts: state.accounts.map(a => ({ id: a.id, label: a.label, email: a.email, connected: !!a.access_token, planEnabled: a.scopes?.includes('chatgpt.tokens.use.direct') ?? false })),
      oauthConnected,
      oauthPlanEnabled,
      providerKeys,
      connected,
      planEnabled,
      settings,
    };
  }
}
