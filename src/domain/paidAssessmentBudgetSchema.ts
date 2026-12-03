import {z} from 'zod/v3';
const yen=z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).nullable();
export const budgetInputSchema=z.object({title:z.string().trim().min(1).max(200),taxBasis:z.enum(['EXCLUDING_TAX','INCLUDING_TAX']),
  firstYearMonths:z.number().int().min(0).max(12).nullable(),
  lines:z.array(z.object({id:z.string().trim().min(1).max(100),catalogId:z.string().nullable(),
    name:z.string().trim().min(1).max(200),initialYen:yen,monthlyYen:yen}).strict()).max(200)}).strict();
export const budgetSaveSchema=z.object({expectedVersion:z.number().int().positive().max(2147483646),input:budgetInputSchema}).strict();
