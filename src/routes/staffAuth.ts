import crypto from 'crypto';
import type { Request } from 'express';
import { Router } from 'express';
import { CodeChallengeMethod, OAuth2Client } from 'google-auth-library';
import type { Config } from '../config';
import type { StaffAuthService,StaffVerifiedIdentity } from '../services/staffAuthService';
import { clearStaffSessionCookie, setStaffSessionCookie } from '../middleware/staffAuth';

const STATE_COOKIE_NAME = 'staff_oauth_state';
const DEFAULT_RETURN_TO = '/admin/estimates.html';
const ALLOWED_HOSTED_DOMAIN = 'atlib.jp';

/**
 * Google Workspaceアカウントによる社内スタッフ用ログイン（Authorization Code + PKCE）。
 * msp-customer-portalのsrc/routes/staffAuth.tsと同じ構成・同じGoogle OAuthクライアント
 * （msp-zabbixプロジェクト、リダイレクトURIにsales.atlib.jp/auth/callbackを追加登録して共用）を使う。
 * sales-toolsにはロール区分が無いため、msp-customer-portal側にあるresolveStaffRole相当の処理はない。
 */
export function createStaffAuthRouter(
  staffAuthService: StaffAuthService,
  config: Pick<Config, 'staffAuth'>,
  isProduction: boolean,
  dedicated?: {origin:string;workspacePath:string},
): Router {
  const router = Router();
  const { googleClientId, googleClientSecret } = config.staffAuth;

  // portal.atlib.jp/*.run.appの両対応と同じ理由で、redirect_uriはリクエストのHostから動的に組み立てる
  // （固定値だと、sales.atlib.jpと*.run.appのどちらでログイン開始したかでコールバック先がずれ、
  // state Cookieが別ドメインに置かれたことになって検証できなくなる。msp-customer-portalで
  // 2026-08-25に発覚した不具合と同じ問題を最初から回避する）。
  const fixedOrigin=dedicated ? new URL(dedicated.origin) : undefined;
  if(dedicated&&(!isProduction||fixedOrigin!.protocol!=='https:'||fixedOrigin!.origin!==dedicated.origin||
    dedicated.workspacePath!=='/admin/assessment-workspace.html'))throw new TypeError('ASSESSMENT_OAUTH_CONFIG_INVALID');
  const defaultReturnTo=dedicated?.workspacePath??DEFAULT_RETURN_TO;
  const dedicatedReturnTo=(input:unknown):string=>{
    if(typeof input!=='string'||!dedicated||!input.startsWith(dedicated.workspacePath)||/[\\\r\n]/.test(input))return defaultReturnTo;
    try{
      const url=new URL(input,fixedOrigin);
      if(url.origin!==fixedOrigin!.origin||url.pathname!==dedicated.workspacePath||url.hash)return defaultReturnTo;
      const keys=[...url.searchParams.keys()];
      const id=url.searchParams.get('caseId');
      if(keys.length===0)return defaultReturnTo;
      if(keys.length!==1||keys[0]!=='caseId'||!id||!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id))return defaultReturnTo;
      return dedicated.workspacePath+'?caseId='+id;
    }catch{return defaultReturnTo;}
  };
  const resolveRedirectUri = (req: Request): string => dedicated ? dedicated.origin+'/auth/callback' : `${req.protocol}://${req.get('host')}/auth/callback`;

  const createOAuthClient = (redirectUri: string): OAuth2Client =>
    new OAuth2Client({ clientId: googleClientId, clientSecret: googleClientSecret, redirectUri });

  router.get('/login', async (req, res) => {
    const returnToParam = req.query.returnTo;
    // オープンリダイレクト対策: サイト内の絶対パス（'/'始まり、'//'は除く=プロトコル相対URL対策）のみ許容
    const returnTo = dedicated ? dedicatedReturnTo(returnToParam) :
      typeof returnToParam === 'string' && returnToParam.startsWith('/admin/') && !/[\\\r\n]/.test(returnToParam)
        ? returnToParam
        : DEFAULT_RETURN_TO;

    const oauth2Client = createOAuthClient(resolveRedirectUri(req));
    const nonce = crypto.randomBytes(16).toString('hex');
    const { codeVerifier, codeChallenge } = await oauth2Client.generateCodeVerifierAsync();

    const stateToken = staffAuthService.issueOauthStateToken({ nonce, codeVerifier, returnTo });
    res.cookie(STATE_COOKIE_NAME, stateToken, {
      httpOnly: true,
      secure: isProduction,
      sameSite: 'lax',
      maxAge: 10 * 60 * 1000,
    });

    const authUrl = oauth2Client.generateAuthUrl({
      access_type: 'online',
      scope: ['openid', 'email', 'profile'],
      state: nonce,
      code_challenge: codeChallenge,
      code_challenge_method: CodeChallengeMethod.S256,
      hd: 'atlib.jp', // Workspaceドメイン候補を絞るUIヒント。認可の必須チェックにはしない（emailはserver側で別途照合する）
    });
    res.redirect(authUrl);
  });

  router.get('/callback', async (req, res) => {
    const stateCookie = req.cookies?.[STATE_COOKIE_NAME];
    const code = req.query.code;
    const state = req.query.state;
    res.clearCookie(STATE_COOKIE_NAME);

    if (!stateCookie || typeof code !== 'string' || typeof state !== 'string') {
      res.status(400).send(errorPage('ログイン処理が正しく開始されませんでした。もう一度お試しください。'));
      return;
    }

    let statePayload;
    try {
      statePayload = staffAuthService.verifyOauthStateToken(stateCookie);
    } catch {
      res.status(400).send(errorPage('ログインセッションの有効期限が切れました。もう一度お試しください。'));
      return;
    }
    if (statePayload.nonce !== state) {
      res.status(400).send(errorPage('ログイン処理が正しく開始されませんでした。もう一度お試しください。'));
      return;
    }

    const oauth2Client = createOAuthClient(resolveRedirectUri(req));
    let idToken: string | null | undefined;
    try {
      const { tokens } = await oauth2Client.getToken({ code, codeVerifier: statePayload.codeVerifier });
      idToken = tokens.id_token;
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error(JSON.stringify({event:'staff_oauth_token_exchange_failed'}));
      res.status(400).send(errorPage('Googleログインに失敗しました。もう一度お試しください。'));
      return;
    }
    if (!idToken) {
      res.status(400).send(errorPage('Googleログインに失敗しました。もう一度お試しください。'));
      return;
    }

    let email: string | undefined;
    let hostedDomain: string | undefined;
    let identity:StaffVerifiedIdentity|undefined;
    try {
      const ticket = await oauth2Client.verifyIdToken({ idToken, audience: googleClientId });
      const payload = ticket.getPayload();
      if (payload?.email && payload.email_verified) {
        email = payload.email;
        hostedDomain = payload.hd;
        // Use only the issuer/subject of the ID token already verified by the
        // Google OAuth client. No email-domain inference or JIT enrollment.
        if((payload.iss==='accounts.google.com'||payload.iss==='https://accounts.google.com')&&typeof payload.sub==='string'&&payload.sub.trim()&&payload.sub.length<=255)
          identity={issuer:'https://accounts.google.com',subject:payload.sub};
      }
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error(JSON.stringify({event:'staff_id_token_verification_failed'}));
    }
    if (!email) {
      res.status(400).send(errorPage('Googleログインに失敗しました。もう一度お試しください。'));
      return;
    }
    if (hostedDomain !== ALLOWED_HOSTED_DOMAIN) {
      res.status(403).send(errorPage(`このアカウント（${escapeHtml(email)}）はatlib.jpのGoogle Workspaceアカウントではないため、管理画面へアクセスできません。`));
      return;
    }

    if(dedicated&&!identity){
      res.status(403).send(errorPage('確認済みGoogleアカウントが必要です。'));
      return;
    }
    const sessionToken = staffAuthService.issueSessionToken({ email,...(identity?{identity}:{}) });
    setStaffSessionCookie(res, sessionToken, isProduction);
    res.redirect(dedicated ? dedicatedReturnTo(statePayload.returnTo) : statePayload.returnTo || DEFAULT_RETURN_TO);
  });

  router.get('/logout', (_req, res) => {
    clearStaffSessionCookie(res);
    res.redirect(defaultReturnTo);
  });

  return router;
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

function errorPage(message: string): string {
  return `<!DOCTYPE html>
<html lang="ja"><head><meta charset="UTF-8"><title>ログインエラー</title></head>
<body style="font-family: sans-serif; padding: 2em;">
<p>${message}</p>
<p><a href="/auth/login">ログイン画面に戻る</a></p>
</body></html>`;
}
