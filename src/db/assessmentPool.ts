import {Pool} from 'pg';

export interface AssessmentDatabaseConfig{
  host:string;
  port:number;
  name:string;
  user:'sales_tools_assessment_runtime';
  password:string;
  socketPath?:string;
}

/** Reads only the dedicated Assessment variables. Deliberately no DB_USER,
 * DB_PASSWORD or legacy Secret fallback. The caller supplies an individually
 * approved Secret binding before mounting formal routes. */
export function loadAssessmentDatabaseConfig(env:NodeJS.ProcessEnv=process.env):AssessmentDatabaseConfig{
  const required=(name:string)=>{const value=env[name]?.trim();if(!value)throw new TypeError('ASSESSMENT_DATABASE_CONFIG_INVALID');return value;};
  const user=required('ASSESSMENT_DB_USER');
  if(user!=='sales_tools_assessment_runtime')throw new TypeError('ASSESSMENT_DATABASE_CONFIG_INVALID');
  const socketPath=env.ASSESSMENT_DB_SOCKET_PATH?.trim()||undefined;
  const port=Number(env.ASSESSMENT_DB_PORT??5432);
  return {host:socketPath?'':required('ASSESSMENT_DB_HOST'),port,name:required('ASSESSMENT_DB_NAME'),
    user,password:required('ASSESSMENT_DB_PASSWORD'),socketPath};
}

/** Candidate-only dedicated Assessment connection boundary.
 * It deliberately has no fallback to the legacy Sales Tools credentials and
 * does not alter the existing shared pool. Mount only after the P2 role,
 * Secret and route cut-over are individually approved. */
export function createAssessmentPool(config:AssessmentDatabaseConfig):Pool{
  if(config.user!=='sales_tools_assessment_runtime'||!config.password.trim()||!config.name.trim()||
    !Number.isInteger(config.port)||config.port<1||config.port>65535||(!config.socketPath&&!config.host.trim()))
    throw new TypeError('ASSESSMENT_DATABASE_CONFIG_INVALID');
  return new Pool({host:config.socketPath||config.host,port:config.socketPath?undefined:config.port,database:config.name,
    user:config.user,password:config.password,max:1,connectionTimeoutMillis:10000,
    application_name:'sales-tools-assessment'});
}
