import { getSecret } from './lib/secrets';

export interface Config {
  nodeEnv: string;
  port: number;
  gcpProjectId: string;
  db: {
    host: string;
    port: number;
    name: string;
    user: string;
    password: string;
    socketPath?: string;
  };
  smtp: {
    host: string;
    port: number;
    user: string;
    password: string;
    from: string;
  };
  staffAuth: {
    googleClientId: string;
    googleClientSecret: string;
    jwtSecret: string;
  };
  diagnosticNotifyEmail: string; // ISMS診断フォーム: 新規回答の通知先（カンマ区切りで複数可）
  portalBaseUrl: string; // 例: https://sales-tools.atlib.jp（通知メール内の管理画面リンク生成用）
  slack: {
    // Slack Incoming Webhook URL。任意項目(undefinedなら送信をスキップするだけでメール通知には影響しない)。
    webhookDiagnostic?: string;
  };
  aiAssist: {
    // 原価見積ツールのAI提案機能用。任意項目(undefinedならaiAssistServiceが503を返すだけで他機能には影響しない)。
    // 本番はSecret Manager (sales-tools-anthropic-api-key) をCloud Runの--set-secretsで環境変数に注入する運用とする。
    anthropicApiKey?: string;
  };
  /** Public Design v2 intake is opt-in; absent or malformed values fail closed. */
  publicIntakeEnabled: boolean;
  /** Fail-closed allowlist for test-case designation. Deletion is never a runtime capability. */
  testCaseAdminEmails: string[];
  businessKaizenAnonymousKpi: {enabled:boolean;secret:string;environment:'PRODUCTION'|'TEST';allowedOrigins:string[];allowedHostnames:string[]};
  /** PIRA administrators may export and maintain initiatives; other authenticated staff are viewers. */
  piraAdminEmails: string[];
}

export function resolveBusinessKaizenAnonymousKpiConfig(env:NodeJS.ProcessEnv):Config['businessKaizenAnonymousKpi']{
 const list=(value:string|undefined)=>[...new Set((value??'').split(',').map(x=>x.trim()).filter(Boolean))];
 const secret=env.BUSINESS_KAIZEN_ANONYMOUS_KPI_TURNSTILE_SECRET??'';
 const allowedOrigins=list(env.BUSINESS_KAIZEN_ANONYMOUS_KPI_ALLOWED_ORIGINS).filter(x=>{try{const u=new URL(x);return u.protocol==='https:'&&u.origin===x&&!u.username&&!u.password;}catch{return false;}});
 const allowedHostnames=list(env.BUSINESS_KAIZEN_ANONYMOUS_KPI_ALLOWED_HOSTNAMES).map(x=>x.toLowerCase()).filter(x=>/^[a-z0-9.-]+$/.test(x)&&!x.startsWith('.')&&!x.endsWith('.'));
 const raw=env.BUSINESS_KAIZEN_ANONYMOUS_KPI_ENVIRONMENT,environment=raw==='PRODUCTION'?'PRODUCTION' as const:'TEST' as const;
 return {enabled:env.BUSINESS_KAIZEN_ANONYMOUS_KPI_ENABLED==='true'&&(raw==='PRODUCTION'||raw==='TEST')&&Boolean(secret&&allowedOrigins.length&&allowedHostnames.length),secret,environment,allowedOrigins,allowedHostnames};
}

/**
 * 環境変数を優先し、値が無ければ Secret Manager から取得する。
 * Cloud Run本番では `--set-secrets` で環境変数に直接注入されるため通常はSecret Manager呼び出しは発生しない。
 * ハードコードは一切しない（値がどちらの手段でも取得できなければ起動時に例外で落とす）。
 */
async function resolveSecret(
  projectId: string,
  envValue: string | undefined,
  secretId: string,
): Promise<string> {
  if (envValue) return envValue;
  return getSecret(projectId, secretId);
}

/** Runtime and migration credentials are deliberately separate production contracts. */
export async function loadDatabaseConfig(role: 'runtime' | 'migration' = 'runtime'): Promise<Config['db']> {
  const required=(name:string,value:string|undefined)=>{if(!value?.trim())throw new Error(`Missing required config value: ${name}`);return value;};
  const userVar=role==='migration'?'DB_MIGRATION_USER':'DB_USER';
  const passwordVar=role==='migration'?'DB_MIGRATION_PASSWORD':'DB_PASSWORD';
  const secretId=role==='migration'?'sales-tools-production-migration-db-password':'sales-tools-db-password';
  const name=required('DB_NAME',process.env.DB_NAME),user=required(userVar,process.env[userVar]);
  const password=required(passwordVar,await resolveSecret(process.env.GCP_PROJECT_ID??'msp-zabbix',process.env[passwordVar],secretId));
  return {name,user,password,host:process.env.DB_HOST??'127.0.0.1',port:Number(process.env.DB_PORT??5432),socketPath:process.env.DB_SOCKET_PATH||undefined};
}

/**
 * Dedicated SECU:MIE administration database used only by the PIRA admin repository.
 * The password is injected as an environment-backed Secret Manager reference in Cloud Run.
 * It deliberately does not fall back to the Sales Tools business database credentials.
 */
export async function loadSecumieAdminDatabaseConfig(): Promise<Config['db']> {
  const required=(name:string,value:string|undefined)=>{if(!value?.trim())throw new Error(`Missing required config value: ${name}`);return value;};
  const name=required('SECUMIE_DB_NAME',process.env.SECUMIE_DB_NAME);
  const user=required('SECUMIE_DB_ADMIN_USER',process.env.SECUMIE_DB_ADMIN_USER);
  const password=required('SECUMIE_DB_ADMIN_PASSWORD',process.env.SECUMIE_DB_ADMIN_PASSWORD);
  const port=Number(process.env.SECUMIE_DB_PORT??5432);
  if(!Number.isInteger(port)||port<1||port>65535)throw new Error('Invalid SECUMIE_DB_PORT');
  return {
    name,user,password,port,
    host:process.env.SECUMIE_DB_HOST??'127.0.0.1',
    socketPath:process.env.SECUMIE_DB_SOCKET_PATH||undefined,
  };
}

/** Dedicated general lead DB; never fall back to Sales Tools or PIRA credentials. */
export function loadGeneralLeadDatabaseConfig(role:'staff'|'writer',env:NodeJS.ProcessEnv=process.env):Config['db'] {
 const required=(key:string)=>{const value=env[key];if(!value?.trim())throw Error('MISSING_GENERAL_DB_CONFIG:'+key);return value;};
 const name=required('SECUMIE_GENERAL_DB_NAME');
 if(!['secumie_general','secumie_general_staging'].includes(name))throw Error('GENERAL_DB_NAME_MISMATCH');
 const suffix=name==='secumie_general'?'prod':'staging';
 const prefix=role==='staff'?'SECUMIE_GENERAL_DB_STAFF_':'SECUMIE_GENERAL_DB_';
 const user=required(prefix+'USER');
 if(user!=='secumie_general_'+role+'_'+suffix)throw Error('GENERAL_DB_ROLE_MISMATCH');
 const port=Number(env.SECUMIE_GENERAL_DB_PORT??5432);
 if(!Number.isInteger(port)||port<1||port>65535)throw Error('GENERAL_DB_PORT_INVALID');
 return {name,user,password:required(prefix+'PASSWORD'),port,host:env.SECUMIE_GENERAL_DB_HOST??'127.0.0.1',socketPath:env.SECUMIE_GENERAL_DB_SOCKET_PATH||undefined};
}

export async function loadConfig(): Promise<Config> {
  const gcpProjectId = process.env.GCP_PROJECT_ID ?? 'msp-zabbix';

  const db = await loadDatabaseConfig();
  const smtpPassword = await resolveSecret(gcpProjectId, process.env.SMTP_PASSWORD, 'sales-tools-smtp-password');
  const googleOauthClientSecret = await resolveSecret(
    gcpProjectId,
    process.env.GOOGLE_OAUTH_CLIENT_SECRET,
    'sales-tools-google-oauth-client-secret',
  );
  const staffJwtSecret = await resolveSecret(gcpProjectId, process.env.STAFF_JWT_SECRET, 'sales-tools-staff-jwt-secret');

  const required = (name: string, value: string | undefined): string => {
    if (!value) throw new Error(`Missing required config value: ${name}`);
    return value;
  };

  const anonymousKpi=resolveBusinessKaizenAnonymousKpiConfig(process.env);
  const portalBaseUrl = required('PORTAL_BASE_URL', process.env.PORTAL_BASE_URL);
  for(const [name,value] of Object.entries({SMTP_PASSWORD:smtpPassword,GOOGLE_OAUTH_CLIENT_SECRET:googleOauthClientSecret,STAFF_JWT_SECRET:staffJwtSecret}))required(name,value.trim());
  if(process.env.NODE_ENV==='production'){
    if(new URL(portalBaseUrl).protocol!=='https:')throw new Error('Production PORTAL_BASE_URL requires HTTPS');
    if(staffJwtSecret.length<32||[db.password,smtpPassword,googleOauthClientSecret,staffJwtSecret].some(v=>v.startsWith('change-me')))throw new Error('Production secrets require non-placeholder values and a strong signing key');
  }

  return {
    nodeEnv: process.env.NODE_ENV ?? 'development',
    port: Number(process.env.PORT ?? 8080),
    gcpProjectId,
    db,
    smtp: {
      host: required('SMTP_HOST', process.env.SMTP_HOST),
      port: Number(process.env.SMTP_PORT ?? 587),
      user: required('SMTP_USER', process.env.SMTP_USER),
      password: smtpPassword,
      from: required('SMTP_FROM', process.env.SMTP_FROM),
    },
    staffAuth: {
      googleClientId: required('GOOGLE_OAUTH_CLIENT_ID', process.env.GOOGLE_OAUTH_CLIENT_ID),
      googleClientSecret: googleOauthClientSecret,
      jwtSecret: staffJwtSecret,
    },
    diagnosticNotifyEmail: required('DIAGNOSTIC_NOTIFY_EMAIL', process.env.DIAGNOSTIC_NOTIFY_EMAIL),
    portalBaseUrl,
    slack: {
      webhookDiagnostic: process.env.SLACK_WEBHOOK_DIAGNOSTIC || undefined,
    },
    aiAssist: {
      anthropicApiKey: process.env.ANTHROPIC_API_KEY || undefined,
    },
    publicIntakeEnabled: process.env.DIAGNOSIS_PUBLIC_INTAKE_ENABLED === 'true',
    testCaseAdminEmails: [...new Set((process.env.TEST_CASE_ADMIN_EMAILS ?? '').split(',')
      .map(value => value.trim().toLowerCase()).filter(Boolean))],
    businessKaizenAnonymousKpi:anonymousKpi,
    piraAdminEmails: [...new Set((process.env.PIRA_ADMIN_EMAILS ?? '').split(',')
      .map(value => value.trim().toLowerCase()).filter(Boolean))],
  };
}
