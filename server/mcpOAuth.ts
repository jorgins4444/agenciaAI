import crypto from 'node:crypto';
import express, { type Express, type Request, type Response } from 'express';
import { ensureAuthUsersLoaded, ensureRuntimeConfigLoaded } from './runtimeConfig.ts';
import { DEFAULT_COMPANY_ID, isSupabaseMode, loadDb, logActivity, verifyPassword } from './store.ts';

const EPHEMERAL_OAUTH_SIGNING_KEY = crypto.randomBytes(32);
const AUTH_CODE_TTL_MS = 5 * 60 * 1000; // 5 minutos
const ACCESS_TOKEN_TTL_SEC = 60 * 60; // 1 hora
const REFRESH_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 dias

// Proteção contra replay de código de autorização nesta instância
const USED_AUTH_CODES = new Map<string, number>();

let lastOAuthRefreshAt = 0;
const REFRESH_COOLDOWN_MS = 5_000;

interface OAuthTokenPayload {
  typ: 'code' | 'access' | 'refresh';
  cid: string; // client_id
  sub: string; // user id ou client_id (client_credentials)
  scope: string;
  redirect_uri?: string;
  code_challenge?: string;
  code_challenge_method?: string;
  iat: number;
  exp: number;
  jti: string;
}

function getOAuthSigningKey(): Buffer {
  // Usa apenas variáveis fixas de infraestrutura para manter tokens válidos
  // entre todas as instâncias e cold starts da Vercel.
  const secret =
    process.env.APP_CONFIG_ENCRYPTION_KEY?.trim() ||
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    '';
  if (secret.length >= 8) {
    return crypto.createHash('sha256').update(`agencia-mcp-oauth-v1:${secret}`).digest();
  }
  return EPHEMERAL_OAUTH_SIGNING_KEY;
}

function timingSafeEqualStr(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function signToken(prefix: string, payload: OAuthTokenPayload): string {
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sigB64 = crypto
    .createHmac('sha256', getOAuthSigningKey())
    .update(`${prefix}.${payloadB64}`)
    .digest('base64url');
  return `${prefix}.${payloadB64}.${sigB64}`;
}

function verifyToken(token: string, expectedPrefix: string, expectedType: OAuthTokenPayload['typ']): OAuthTokenPayload | null {
  if (!token || !token.startsWith(`${expectedPrefix}.`)) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [prefix, payloadB64, sigB64] = parts;
  if (prefix !== expectedPrefix || !payloadB64 || !sigB64) return null;

  const expectedSig = crypto
    .createHmac('sha256', getOAuthSigningKey())
    .update(`${prefix}.${payloadB64}`)
    .digest('base64url');
  if (!timingSafeEqualStr(sigB64, expectedSig)) return null;

  try {
    const payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as OAuthTokenPayload;
    if (payload.typ !== expectedType) return null;
    if (typeof payload.exp !== 'number' || payload.exp <= Date.now()) return null;
    if (!payload.cid || !payload.jti) return null;
    return payload;
  } catch {
    return null;
  }
}

export function isMcpOAuthEnabled(): boolean {
  const raw = (process.env.MCP_OAUTH_ENABLED ?? 'true').trim().toLowerCase();
  return raw !== 'false' && raw !== '0' && raw !== 'no';
}

export function getConfiguredOAuthClient(): { clientId: string; clientSecret: string } | null {
  const clientId = (process.env.MCP_OAUTH_CLIENT_ID || '').trim();
  const clientSecret = (process.env.MCP_OAUTH_CLIENT_SECRET || '').trim();
  if (clientId.length < 8 || clientSecret.length < 16) return null;
  return { clientId, clientSecret };
}

export function parseIssuerUrls(raw: string): string[] {
  const trimmed = (raw || '').trim();
  if (!trimmed) return [];
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (!Array.isArray(parsed)) return [];
    const valid: string[] = [];
    for (const entry of parsed) {
      if (typeof entry !== 'string') continue;
      const clean = entry.trim().replace(/\/+$/, '');
      if (!clean) continue;
      try {
        const u = new URL(clean);
        const isLoopback = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
        if ((u.protocol === 'https:' || (u.protocol === 'http:' && isLoopback)) && !u.hash && !u.search) {
          if (!valid.includes(clean)) valid.push(clean);
        }
      } catch {
        // ignora URL inválida
      }
    }
    return valid;
  } catch {
    return [];
  }
}

export function getOAuthIssuerUrls(req?: Request): string[] {
  const configured = parseIssuerUrls(process.env.MCP_OAUTH_ISSUER_URLS || '');
  if (configured.length > 0) return configured;
  if (req) return [getBaseOrigin(req)];
  const appUrl = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
  return appUrl ? [appUrl] : [];
}

export function getMcpOAuthPublicStatus() {
  const client = getConfiguredOAuthClient();
  const rawUris = (process.env.MCP_OAUTH_ALLOWED_REDIRECT_URIS || '').trim();
  const issuerUrls = getOAuthIssuerUrls();
  return {
    enabled: isMcpOAuthEnabled(),
    configured: Boolean(client),
    client_id: client?.clientId || '',
    has_client_secret: Boolean(client?.clientSecret),
    allowed_redirect_uris: rawUris,
    issuer_urls: issuerUrls,
    issuer_urls_json: issuerUrls.length > 0 ? JSON.stringify(issuerUrls) : '',
  };
}

export function getBaseOrigin(req: Request): string {
  const configured = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
  if (configured) return configured;
  const protoHeader = (req.headers['x-forwarded-proto'] as string | undefined)?.split(',')[0]?.trim();
  const protocol = protoHeader === 'https' || req.secure ? 'https' : 'http';
  const host = (req.headers['x-forwarded-host'] as string | undefined)?.split(',')[0]?.trim() || req.headers.host || 'localhost:3000';
  return `${protocol}://${host}`;
}

export function verifyMcpOAuthAccessToken(token: string): OAuthTokenPayload | null {
  if (!isMcpOAuthEnabled()) return null;
  const payload = verifyToken(token, 'mcp_at', 'access');
  if (!payload) return null;
  const client = getConfiguredOAuthClient();
  if (!client || !timingSafeEqualStr(payload.cid, client.clientId)) return null;
  return payload;
}

function isRedirectUriAllowed(uri: string): boolean {
  if (!uri) return false;
  let parsed: URL;
  try {
    parsed = new URL(uri);
  } catch {
    return false;
  }
  const isLoopback = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLoopback)) {
    return false;
  }
  if (parsed.hash) return false;

  const allowlist = (process.env.MCP_OAUTH_ALLOWED_REDIRECT_URIS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (allowlist.length === 0) return true;
  return allowlist.includes(uri);
}

function extractClientCredentials(req: Request): { clientId: string; clientSecret: string } {
  const auth = req.headers.authorization || '';
  if (/^Basic\s+/i.test(auth)) {
    try {
      const decoded = Buffer.from(auth.replace(/^Basic\s+/i, '').trim(), 'base64').toString('utf8');
      const idx = decoded.indexOf(':');
      if (idx > 0) {
        return {
          clientId: decodeURIComponent(decoded.slice(0, idx)),
          clientSecret: decodeURIComponent(decoded.slice(idx + 1)),
        };
      }
    } catch {
      // ignora header Basic malformado
    }
  }
  const body = (req.body || {}) as Record<string, unknown>;
  return {
    clientId: typeof body.client_id === 'string' ? body.client_id.trim() : '',
    clientSecret: typeof body.client_secret === 'string' ? body.client_secret.trim() : '',
  };
}

async function ensureFreshOAuthClient(providedClientId?: string, providedSecret?: string): Promise<{ clientId: string; clientSecret: string } | null> {
  let client = getConfiguredOAuthClient();
  const matches =
    client &&
    providedClientId &&
    timingSafeEqualStr(providedClientId, client.clientId) &&
    (!providedSecret || timingSafeEqualStr(providedSecret, client.clientSecret));

  if ((!client || !matches) && Date.now() - lastOAuthRefreshAt >= REFRESH_COOLDOWN_MS) {
    lastOAuthRefreshAt = Date.now();
    await ensureRuntimeConfigLoaded(true);
    client = getConfiguredOAuthClient();
  }
  return client;
}

function issueTokenPair(clientId: string, sub: string, scope: string) {
  const now = Date.now();
  const accessPayload: OAuthTokenPayload = {
    typ: 'access',
    cid: clientId,
    sub,
    scope,
    iat: now,
    exp: now + ACCESS_TOKEN_TTL_SEC * 1000,
    jti: crypto.randomBytes(12).toString('hex'),
  };
  const refreshPayload: OAuthTokenPayload = {
    typ: 'refresh',
    cid: clientId,
    sub,
    scope,
    iat: now,
    exp: now + REFRESH_TOKEN_TTL_MS,
    jti: crypto.randomBytes(12).toString('hex'),
  };
  return {
    access_token: signToken('mcp_at', accessPayload),
    token_type: 'Bearer',
    expires_in: ACCESS_TOKEN_TTL_SEC,
    refresh_token: signToken('mcp_rt', refreshPayload),
    scope,
  };
}

function verifyPkce(verifier: string, challenge: string, method?: string): boolean {
  if (!verifier || !challenge) return false;
  if ((method || 'S256').toUpperCase() === 'S256') {
    const computed = crypto.createHash('sha256').update(verifier).digest('base64url');
    return timingSafeEqualStr(computed, challenge);
  }
  return false;
}

function pruneUsedCodes(): void {
  const now = Date.now();
  for (const [jti, exp] of USED_AUTH_CODES.entries()) {
    if (exp <= now) USED_AUTH_CODES.delete(jti);
  }
}

function renderAuthorizePage(params: {
  clientId: string;
  redirectUri: string;
  state: string;
  scope: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  error?: string;
}): string {
  const appHost = (() => {
    try {
      return new URL(params.redirectUri).host;
    } catch {
      return 'aplicação externa';
    }
  })();

  const errorBlock = params.error
    ? `<div style="padding:10px 12px;border-radius:8px;background:rgba(244,63,94,0.12);border:1px solid rgba(244,63,94,0.3);color:#fda4af;font-size:13px;margin-bottom:16px;">${escapeHtml(params.error)}</div>`
    : '';

  return `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Autorizar conexão MCP — Agência Digital IA</title>
</head>
<body style="margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#07090D;color:#E2E8F0;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;padding:24px;box-sizing:border-box;">
  <div style="width:100%;max-width:420px;background:#0E1117;border:1px solid rgba(255,255,255,0.08);border-radius:16px;padding:28px;box-shadow:0 24px 60px rgba(0,0,0,0.5);">
    <div style="font-size:12px;color:#34d399;font-weight:600;letter-spacing:0.04em;text-transform:uppercase;margin-bottom:8px;">Autorização OAuth 2.0 • MCP</div>
    <h1 style="margin:0 0 8px;font-size:20px;color:#fff;font-weight:600;">Conectar cliente de IA</h1>
    <p style="margin:0 0 20px;font-size:13px;color:#94a3b8;line-height:1.5;">
      O cliente <strong style="color:#fff;">${escapeHtml(params.clientId)}</strong> solicita acesso às ferramentas MCP da Agência Digital IA com retorno para <strong style="color:#e2e8f0;">${escapeHtml(appHost)}</strong>.
    </p>
    ${errorBlock}
    <form method="POST" action="/oauth/authorize" style="display:flex;flex-direction:column;gap:12px;">
      <input type="hidden" name="client_id" value="${escapeHtml(params.clientId)}" />
      <input type="hidden" name="redirect_uri" value="${escapeHtml(params.redirectUri)}" />
      <input type="hidden" name="state" value="${escapeHtml(params.state)}" />
      <input type="hidden" name="scope" value="${escapeHtml(params.scope)}" />
      <input type="hidden" name="code_challenge" value="${escapeHtml(params.codeChallenge)}" />
      <input type="hidden" name="code_challenge_method" value="${escapeHtml(params.codeChallengeMethod)}" />
      <input type="hidden" name="response_type" value="code" />
      <label style="font-size:12px;color:#cbd5e1;display:flex;flex-direction:column;gap:6px;">
        E-mail do administrador
        <input type="email" name="email" required autocomplete="email" placeholder="admin@agencia.com" style="padding:10px 12px;border-radius:8px;background:rgba(0,0,0,0.35);border:1px solid rgba(255,255,255,0.1);color:#fff;font-size:13px;" />
      </label>
      <label style="font-size:12px;color:#cbd5e1;display:flex;flex-direction:column;gap:6px;">
        Senha do administrador
        <input type="password" name="password" required autocomplete="current-password" placeholder="••••••••" style="padding:10px 12px;border-radius:8px;background:rgba(0,0,0,0.35);border:1px solid rgba(255,255,255,0.1);color:#fff;font-size:13px;" />
      </label>
      <div style="display:flex;flex-direction:row-reverse;gap:10px;margin-top:8px;">
        <button type="submit" name="decision" value="allow" style="flex:1.4;padding:10px 14px;border-radius:8px;background:#10b981;border:none;color:#052e16;font-size:13px;font-weight:600;cursor:pointer;">Autorizar acesso</button>
        <button type="submit" name="decision" value="deny" formnovalidate style="flex:1;padding:10px 14px;border-radius:8px;background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.1);color:#cbd5e1;font-size:13px;font-weight:500;cursor:pointer;">Negar</button>
      </div>
    </form>
  </div>
</body>
</html>`;
}

export function registerMcpOAuthRoutes(app: Express): void {
  const urlencodedParser = express.urlencoded({ extended: false });

  // Descoberta OAuth 2.0 (RFC 8414 & RFC 9728 — exigido por Claude.ai / MCP Inspector)
  const protectedResourceHandler = (req: Request, res: Response) => {
    const origin = getBaseOrigin(req);
    const issuers = getOAuthIssuerUrls(req);
    res.json({
      resource: `${origin}/api/mcp`,
      authorization_servers: issuers,
      scopes_supported: ['mcp:tools'],
      bearer_methods_supported: ['header'],
    });
  };

  const authServerMetadataHandler = (req: Request, res: Response) => {
    const origin = getBaseOrigin(req);
    const issuers = getOAuthIssuerUrls(req);
    const primaryIssuer = issuers[0] || origin;
    res.json({
      issuer: primaryIssuer,
      authorization_endpoint: `${origin}/oauth/authorize`,
      token_endpoint: `${origin}/oauth/token`,
      scopes_supported: ['mcp:tools'],
      response_types_supported: ['code'],
      grant_types_supported: ['authorization_code', 'client_credentials', 'refresh_token'],
      token_endpoint_auth_methods_supported: ['client_secret_basic', 'client_secret_post', 'none'],
      code_challenge_methods_supported: ['S256'],
    });
  };

  app.get('/.well-known/oauth-protected-resource', protectedResourceHandler);
  app.get('/.well-known/oauth-protected-resource/api/mcp', protectedResourceHandler);
  app.get('/.well-known/oauth-protected-resource/mcp', protectedResourceHandler);
  app.get('/.well-known/oauth-authorization-server', authServerMetadataHandler);
  app.get('/.well-known/openid-configuration', authServerMetadataHandler);

  // Endpoint de autorização (exibe tela de login/consentimento para o admin)
  app.get('/oauth/authorize', (req: Request, res: Response) => {
    void (async () => {
      await ensureRuntimeConfigLoaded();
      if (!isMcpOAuthEnabled()) {
        res.status(503).send('OAuth 2.0 para MCP está desativado nas configurações do painel.');
        return;
      }

      const clientId = typeof req.query.client_id === 'string' ? req.query.client_id.trim() : '';
      const redirectUri = typeof req.query.redirect_uri === 'string' ? req.query.redirect_uri.trim() : '';
      const responseType = typeof req.query.response_type === 'string' ? req.query.response_type.trim() : '';
      const state = typeof req.query.state === 'string' ? req.query.state : '';
      const scope = typeof req.query.scope === 'string' && req.query.scope.trim() ? req.query.scope.trim() : 'mcp:tools';
      const codeChallenge = typeof req.query.code_challenge === 'string' ? req.query.code_challenge.trim() : '';
      const codeChallengeMethod =
        typeof req.query.code_challenge_method === 'string' ? req.query.code_challenge_method.trim() : 'S256';

      const client = await ensureFreshOAuthClient(clientId);
      if (!client || !timingSafeEqualStr(clientId, client.clientId)) {
        res.status(400).send('OAuth client_id inválido ou não configurado no painel.');
        return;
      }
      if (responseType !== 'code') {
        res.status(400).send('response_type não suportado. Use "code".');
        return;
      }
      if (!isRedirectUriAllowed(redirectUri)) {
        res.status(400).send('redirect_uri inválida ou não autorizada.');
        return;
      }

      res
        .status(200)
        .setHeader('Content-Type', 'text/html; charset=utf-8')
        .setHeader('Cache-Control', 'no-store')
        .setHeader('X-Frame-Options', 'DENY')
        .send(
          renderAuthorizePage({
            clientId,
            redirectUri,
            state,
            scope,
            codeChallenge,
            codeChallengeMethod,
          }),
        );
    })();
  });

  app.post('/oauth/authorize', urlencodedParser, (req: Request, res: Response) => {
    void (async () => {
      await ensureRuntimeConfigLoaded();
      const body = (req.body || {}) as Record<string, unknown>;
      const clientId = typeof body.client_id === 'string' ? body.client_id.trim() : '';
      const redirectUri = typeof body.redirect_uri === 'string' ? body.redirect_uri.trim() : '';
      const state = typeof body.state === 'string' ? body.state : '';
      const scope = typeof body.scope === 'string' && body.scope.trim() ? body.scope.trim() : 'mcp:tools';
      const codeChallenge = typeof body.code_challenge === 'string' ? body.code_challenge.trim() : '';
      const codeChallengeMethod =
        typeof body.code_challenge_method === 'string' ? body.code_challenge_method.trim() : 'S256';
      const rawDecision = typeof body.decision === 'string' ? body.decision.trim().toLowerCase() : '';
      const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
      const password = typeof body.password === 'string' ? body.password : '';
      const decision = rawDecision || (email && password ? 'allow' : 'deny');

      const client = await ensureFreshOAuthClient(clientId);
      if (!client || !timingSafeEqualStr(clientId, client.clientId) || !isRedirectUriAllowed(redirectUri)) {
        res.status(400).send('Solicitação OAuth inválida.');
        return;
      }

      const target = new URL(redirectUri);
      if (decision !== 'allow') {
        target.searchParams.set('error', 'access_denied');
        if (state) target.searchParams.set('state', state);
        res.redirect(302, target.toString());
        return;
      }

      await ensureAuthUsersLoaded();
      let db = loadDb();
      let user = db.users.find((u) => u.email.toLowerCase() === email && u.is_active);
      if (!user && isSupabaseMode()) {
        await ensureAuthUsersLoaded(true);
        db = loadDb();
        user = db.users.find((u) => u.email.toLowerCase() === email && u.is_active);
      }

      if (
        !user ||
        (user.role !== 'super_admin' && user.role !== 'admin') ||
        !verifyPassword(password, user.password_hash)
      ) {
        res
          .status(401)
          .setHeader('Content-Type', 'text/html; charset=utf-8')
          .setHeader('Cache-Control', 'no-store')
          .send(
            renderAuthorizePage({
              clientId,
              redirectUri,
              state,
              scope,
              codeChallenge,
              codeChallengeMethod,
              error: 'E-mail ou senha de administrador inválidos.',
            }),
          );
        return;
      }

      const now = Date.now();
      const code = signToken('mcp_ac', {
        typ: 'code',
        cid: client.clientId,
        sub: user.id || DEFAULT_COMPANY_ID,
        scope,
        redirect_uri: redirectUri,
        code_challenge: codeChallenge || undefined,
        code_challenge_method: codeChallenge ? codeChallengeMethod : undefined,
        iat: now,
        exp: now + AUTH_CODE_TTL_MS,
        jti: crypto.randomBytes(12).toString('hex'),
      });

      logActivity('mcp_oauth', client.clientId, 'autorizacao', `Cliente OAuth autorizado por ${user.email}`, user.full_name);

      target.searchParams.set('code', code);
      if (state) target.searchParams.set('state', state);
      res.redirect(302, target.toString());
    })();
  });

  // Endpoint de troca de token (authorization_code + PKCE, client_credentials e refresh_token)
  app.post('/oauth/token', urlencodedParser, (req: Request, res: Response) => {
    void (async () => {
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Pragma', 'no-cache');

      await ensureRuntimeConfigLoaded();
      if (!isMcpOAuthEnabled()) {
        res.status(503).json({
          error: 'server_error',
          error_description: 'OAuth 2.0 para MCP está desativado nas configurações do painel.',
        });
        return;
      }

      const body = (req.body || {}) as Record<string, unknown>;
      const grantType = typeof body.grant_type === 'string' ? body.grant_type.trim() : '';
      const { clientId, clientSecret } = extractClientCredentials(req);
      const client = await ensureFreshOAuthClient(clientId, clientSecret);

      if (!client) {
        res.status(401).json({
          error: 'invalid_client',
          error_description: 'OAuth Client ID e Client Secret não estão configurados no painel.',
        });
        return;
      }

      if (grantType === 'client_credentials') {
        if (
          !clientId ||
          !clientSecret ||
          !timingSafeEqualStr(clientId, client.clientId) ||
          !timingSafeEqualStr(clientSecret, client.clientSecret)
        ) {
          res.status(401).json({
            error: 'invalid_client',
            error_description: 'Client ID ou Client Secret inválido.',
          });
          return;
        }
        const scope = typeof body.scope === 'string' && body.scope.trim() ? body.scope.trim() : 'mcp:tools';
        res.status(200).json(issueTokenPair(client.clientId, client.clientId, scope));
        return;
      }

      if (grantType === 'authorization_code') {
        const codeStr = typeof body.code === 'string' ? body.code.trim() : '';
        const redirectUri = typeof body.redirect_uri === 'string' ? body.redirect_uri.trim() : '';
        const codeVerifier = typeof body.code_verifier === 'string' ? body.code_verifier.trim() : '';

        const codePayload = verifyToken(codeStr, 'mcp_ac', 'code');
        if (!codePayload) {
          res.status(400).json({ error: 'invalid_grant', error_description: 'Código de autorização inválido ou expirado.' });
          return;
        }

        pruneUsedCodes();
        if (USED_AUTH_CODES.has(codePayload.jti)) {
          res.status(400).json({ error: 'invalid_grant', error_description: 'Código de autorização já utilizado.' });
          return;
        }

        // Aceita cliente confidencial (client_secret obrigatório se não usar PKCE) ou público com PKCE S256
        const idMatches = Boolean(clientId) && timingSafeEqualStr(clientId, client.clientId) && timingSafeEqualStr(codePayload.cid, client.clientId);
        const secretValid = Boolean(clientSecret) && timingSafeEqualStr(clientSecret, client.clientSecret);
        if (!idMatches) {
          res.status(401).json({ error: 'invalid_client', error_description: 'client_id inválido.' });
          return;
        }
        if (codePayload.redirect_uri && redirectUri && codePayload.redirect_uri !== redirectUri) {
          res.status(400).json({ error: 'invalid_grant', error_description: 'redirect_uri divergente.' });
          return;
        }

        if (codePayload.code_challenge) {
          if (!verifyPkce(codeVerifier, codePayload.code_challenge, codePayload.code_challenge_method)) {
            res.status(400).json({ error: 'invalid_grant', error_description: 'Falha na verificação PKCE (code_verifier inválido).' });
            return;
          }
        } else if (!secretValid) {
          res.status(401).json({ error: 'invalid_client', error_description: 'client_secret obrigatório sem PKCE.' });
          return;
        }

        USED_AUTH_CODES.set(codePayload.jti, codePayload.exp);
        res.status(200).json(issueTokenPair(client.clientId, codePayload.sub, codePayload.scope));
        return;
      }

      if (grantType === 'refresh_token') {
        const refreshStr = typeof body.refresh_token === 'string' ? body.refresh_token.trim() : '';
        const refreshPayload = verifyToken(refreshStr, 'mcp_rt', 'refresh');
        if (!refreshPayload || !timingSafeEqualStr(refreshPayload.cid, client.clientId)) {
          res.status(400).json({ error: 'invalid_grant', error_description: 'refresh_token inválido ou expirado.' });
          return;
        }
        if (clientSecret && !timingSafeEqualStr(clientSecret, client.clientSecret)) {
          res.status(401).json({ error: 'invalid_client', error_description: 'client_secret inválido.' });
          return;
        }
        res.status(200).json(issueTokenPair(client.clientId, refreshPayload.sub, refreshPayload.scope));
        return;
      }

      res.status(400).json({
        error: 'unsupported_grant_type',
        error_description: 'Use authorization_code, client_credentials ou refresh_token.',
      });
    })();
  });
}
