import {z} from 'zod/v3';
import type {WorkspaceReviewInput} from './paidAssessmentWorkspaceReviewBridge';
// Strict HTTP shape only; existing domain rules and actual source resolution
// remain authoritative. No actor/approval/release fields from browser.
const uuid=z.string().uuid(),hash=z.string().regex(/^[0-9a-f]{64}$/);
const id=z.string().trim().min(1).max(200),text=z.string().trim().min(1).max(4000),texts=z.array(text).max(100),ids=z.array(id).max(300);
const source=z.object({kind:z.enum(['FREE_DIAGNOSIS_REPORT','MANAGEMENT_FEEDBACK','CUSTOMER_STATEMENT','ASSESSMENT_VERIFIED_REFERENCE']),
 id,version:z.number().int().positive(),hash:hash.optional()}).strict().superRefine((v,ctx)=>{
 if(v.kind==='ASSESSMENT_VERIFIED_REFERENCE'&&(!uuid.safeParse(v.id).success||!v.hash))ctx.addIssue({code:z.ZodIssueCode.custom,message:'Local source identity/hash required'});
});
const statementSource=z.object({statement:text,source}).strict();
const verification=z.enum(['VERIFIED_REFERENCE','UNVERIFIED_STATEMENT','UNKNOWN']);
const gap=z.object({id,area:z.enum(['TECHNOLOGY','OPERATION','MANAGEMENT']),futureCriterion:statementSource,
 current:statementSource.extend({verification}).strict(),
 comparison:z.object({statement:text,rationale:text,sourceIds:ids,assessment:z.enum(['DIFFERENCE','NO_DIFFERENCE','UNDETERMINED'])}).strict()}).strict();
const cause=z.object({id,gapId:id,statement:text,rationale:text,evidence:z.array(z.object({source,relation:z.enum(['SUPPORTS','CONTRADICTS']),
 verification,note:text}).strict()).max(300),openQuestions:texts}).strict();
const option=z.object({optionId:id,gapIds:ids,rootCauseHypothesisIds:ids,assumptions:texts,dependencies:texts,
 actorCandidates:z.array(z.enum(['CUSTOMER','EXISTING_VENDOR','OTHER_VENDOR','ATLIB','COMBINATION'])).max(5)}).strict();
const year=z.object({title:text,purpose:text,activities:texts,expectedChange:text,verificationApproach:text,prerequisites:texts,
 risks:texts,reassessmentTrigger:text,openQuestions:texts}).strict();
const scenario=z.object({scenarioId:id,managementPriority:statementSource,rationale:text,expectedDirection:text,tradeoffs:texts,
 risks:texts,assumptions:texts,years:z.tuple([year,year,year]),budgetReview:z.object({source,note:text}).strict().optional()}).strict();
const statement=z.object({id,kind:z.enum(['FUTURE','VERIFIED_FACT_REFERENCE','CUSTOMER_STATEMENT','UNKNOWN','OBSERVATION','RISK_IMPACT','HYPOTHESIS','PROPOSAL','DECISION_CANDIDATE','EXPECTED_CHANGE']),
 text,sourceRefs:z.array(source).max(300),relatedRefs:z.array(z.object({kind:z.enum(['GAP','ROOT_CAUSE','ACT_OPTION','SCENARIO','DECISION_CANDIDATE','INITIAL_ACTION','ROADMAP','STATEMENT']),id}).strict()).max(300)}).strict();
const comparison=z.object({criteria:z.array(z.object({id,futureStatementId:id,title:text,rationale:text}).strict()).max(300),scenarioIds:ids,
 evaluations:z.array(z.object({criterionId:id,scenarioId:id,rating:z.enum(['HIGH','SUFFICIENT','PARTIAL','DIFFICULT','NEEDS_CONFIRMATION']),rationale:text,sourceRefs:z.array(source).max(300)}).strict()).max(3000),
 recommendation:z.object({scenarioId:id,rationale:text,conditions:texts,alternativeConditions:texts}).strict().optional()}).strict();
export const standaloneReviewCommandSchema=z.object({
 source:z.object({selectionId:uuid,selectionVersion:z.number().int().positive(),workspaceVersion:z.number().int().positive(),workspaceHash:hash}).strict(),
 input:z.object({caseId:uuid,workspaceHash:hash,gaps:z.array(gap).max(300),causes:z.array(cause).max(300),
 options:z.array(option).max(300),scenarios:z.array(scenario).max(40),scope:text,taxBasis:z.enum(['EXCLUDING_TAX','INCLUDING_TAX']),
 report:z.object({reportId:id,customerLabel:id,purpose:text,statements:z.array(statement).max(1000),
 sections:z.array(z.object({id,title:text,narrative:text,statementIds:ids}).strict()).max(200),futureComparison:comparison}).strict()}).strict(),
 editorial:z.object({summary:text,decisionQuestions:texts.min(1).max(20)}).strict()
}).strict();
export type StandaloneReviewCommand=z.infer<typeof standaloneReviewCommandSchema>;
// Compile-time compatibility of the public shape with existing domain input.
export function standaloneReviewInput(command:StandaloneReviewCommand):WorkspaceReviewInput{return command.input;}
