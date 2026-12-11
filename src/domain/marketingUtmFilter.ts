import {z} from 'zod';
const utm=z.string().trim().min(1).max(200).optional();
export const initiativeFilterShape={utmSource:utm,utmMedium:utm,utmCampaign:utm,utmContent:utm,utmTerm:utm,receivedBefore:z.string().datetime({offset:true}).optional()};
export type InitiativeUtm={source:string|null;medium:string|null;campaign:string|null;content:string|null;term:string|null;receivedBefore?:string};
export function toInitiativeUtm(p:z.infer<z.ZodObject<typeof initiativeFilterShape>>):InitiativeUtm|undefined {
 const {utmSource,utmMedium,utmCampaign,utmContent,utmTerm,receivedBefore}=p;
 if(![utmSource,utmMedium,utmCampaign,utmContent,utmTerm].some(Boolean))return undefined;
 return {source:utmSource??null,medium:utmMedium??null,campaign:utmCampaign??null,content:utmContent??null,term:utmTerm??null,...(receivedBefore?{receivedBefore}:{})};
}
export function appendInitiativeConditions(clauses:string[],values:unknown[],utm:InitiativeUtm,prefix:string,dateColumn:string){
 const columns=['utm_source','utm_medium','utm_campaign','utm_content','utm_term'];
 [utm.source,utm.medium,utm.campaign,utm.content,utm.term].forEach((value,index)=>{values.push(value);clauses.push(prefix+columns[index]+' IS NOT DISTINCT FROM $'+values.length);});
 if(utm.receivedBefore){values.push(utm.receivedBefore);clauses.push(dateColumn+' < $'+values.length+'::timestamptz');}
}
