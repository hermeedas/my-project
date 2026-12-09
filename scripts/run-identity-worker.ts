import pg from "pg";
import { managedPgConfig, safePgCode } from "./managed-postgres.mjs";
import { managedTargetQuery, matchesManagedEndpoint, parseManagedTargetId } from "./managed-target.mjs";
import { apiIrForStaging, apiIrGrant, parseGenderCodes } from "../src/services/identity/apiir";
import { IdentityAssurance } from "../src/services/identity/assurance";
import { identityTargetAttested,pilotEnvironment,pilotFingerprintKey } from "../src/services/identity/pilot-config";
import { IdentityBilling } from "../src/services/identity/billing";
import { changeKey } from "../src/services/identity/sealed";

// Private scheduler invocation, not an HTTP endpoint. Target enrollment and TLS
// are required even when running cleanup without live Provider authorization.
async function main() {
  const [mode,...args]=process.argv.slice(2);
  const paid=mode==="billing";
  if(args.length || (mode!=="cleanup" && mode!=="deliver" && !paid) || !pilotEnvironment(process.env) || process.env.NODE_ENV!=="production" || (paid ? (process.env.IDENTITY_BILLING_MODE!=="approved-staging" || process.env.KARIXO_MANAGED_RUNTIME!=="true") : process.env.IDENTITY_BUSINESS_WORKER!=="staging-only") || process.env.DATABASE_SSL!=="verify-full" || process.env.NODE_TLS_REJECT_UNAUTHORIZED==="0") throw Error("IDENTITY_WORKER_DISABLED");
  const target=parseManagedTargetId(process.env.KARIXO_MANAGED_TARGET_ID);
  const config=managedPgConfig(process.env.DATABASE_URL??"");
  const key=pilotFingerprintKey(process.env);
  const secret=key && changeKey(process.env,key);
  if(!target || !config.database || !/^[\w-]*staging[\w-]*$/i.test(config.database) || !matchesManagedEndpoint(config,process.env.KARIXO_MANAGED_TARGET_ENDPOINT) || !key || !secret) throw Error("IDENTITY_WORKER_TARGET_REQUIRED");
  if(mode==="deliver" && !( ["CompanyInfo","CompanyMembers","CompanySignatories","CompanyNewspapers"] as const).every((op)=>apiIrGrant(process.env,op))) throw Error("BUSINESS_PROVIDER_NOT_APPROVED");
  const ready=!!(apiIrGrant(process.env,"Shahkar") && apiIrGrant(process.env,"PersonInfo") && parseGenderCodes(process.env.APIIR_PERSONINFO_GENDER_CODES).length &&
    (process.env.APIIR_STAGING_FIXTURE_HMACS??"").split(",").some(x=>/^[a-f0-9]{64}$/.test(x.trim())));
  const pool=new pg.Pool({...config,max:1,statement_timeout:12000,query_timeout:16000});
  pool.on("error",()=>console.error("[identity-worker] connection lost"));
  try {
    const proof=await pool.query(managedTargetQuery(target,config.database,config.user));
    const privilege=await pool.query(`SELECT current_user AS name,
      NOT (r.rolsuper OR r.rolbypassrls OR r.rolreplication OR r.rolcreaterole OR r.rolcreatedb)
      AND d.datdba<>r.oid
      AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_namespace n WHERE n.nspname IN ('public','karixo_ops') AND n.nspowner=r.oid)
      AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname IN ('public','karixo_ops') AND c.relowner=r.oid)
      AND NOT has_database_privilege(current_user,current_database(),'CREATE')
      AND NOT has_schema_privilege(current_user,'public','CREATE')
      AND CASE WHEN to_regnamespace('karixo_ops') IS NULL THEN true
        ELSE NOT has_schema_privilege(current_user,'karixo_ops','CREATE') END
      AS non_owner FROM pg_catalog.pg_roles r JOIN pg_catalog.pg_database d ON d.datname=current_database()
      WHERE r.rolname=current_user`);
    if(proof.rows[0]?.matched!==true || privilege.rows[0]?.non_owner!==true) throw Error("IDENTITY_WORKER_TARGET_REFUSED");
    if(paid && !(await pool.query(`SELECT CASE WHEN to_regrole('karixo_identity_job') IS NOT NULL THEN
      pg_has_role(current_user,'karixo_identity_job','USAGE')
      AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_auth_members m WHERE m.member=(SELECT oid FROM pg_catalog.pg_roles WHERE rolname=current_user)
        AND m.roleid<>to_regrole('karixo_identity_job'))
      AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_auth_members m WHERE m.member=to_regrole('karixo_identity_job'))
      ELSE false END AS allowed`)).rows[0]?.allowed) throw Error("IDENTITY_BILLING_ROLE_REQUIRED");
    const attest=()=>identityTargetAttested(process.env,(query)=>pool.query(query.text,query.values));
    if(paid){
      const outcome=await new IdentityBilling(pool,key,secret).workOne(apiIrForStaging(attest,true),ready);
      console.log(JSON.stringify({status:outcome?"PROCESSED":"IDLE"}));
      return;
    }
    const identity=new IdentityAssurance(pool,key,apiIrForStaging(attest),secret);
    if(mode==="cleanup") console.log(JSON.stringify(await identity.cleanupAbandoned()));
    else { const output=await identity.workOneBusiness(); console.log(JSON.stringify(output??{status:"IDLE"})); }
  } finally { await pool.end(); }
}
main().catch((e)=>{console.error("[identity-worker] refused",safePgCode(e));process.exitCode=1;});
