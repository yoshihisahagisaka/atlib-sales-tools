import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {createHash} from 'node:crypto';
import {mkdtemp,chmod,writeFile,readFile,rm,lstat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import type {AssessmentPdfConverter} from '../../src/services/assessmentStandalonePdf';

const exec=promisify(execFile);
const max=32*1024*1024;
const sha=(b:Uint8Array)=>createHash('sha256').update(b).digest('hex');
// Test-only host-side adapter. Never import into src/ or run a production
// application with Docker access. No shell, no caller-selected paths/options,
// no host credentials or Docker socket inside the converter.
export async function createIsolatedAssessmentPdfConverter():Promise<AssessmentPdfConverter>{
 const image=process.env.ASSESSMENT_ISOLATED_CONVERTER_IMAGE_ID??'';
 if(process.platform!=='linux'||!/^sha256:[0-9a-f]{64}$/.test(image))throw Error('ISOLATED_CONVERTER_FIXED_LOCAL_IMAGE_REQUIRED');
 const docker=async(args:string[],timeout=120000)=>exec('docker',args,{timeout,maxBuffer:1024*1024,encoding:'utf8'});
 const inspected=await docker(['image','inspect','--format','{{.Id}}',image]);
 if(inspected.stdout.trim()!==image)throw Error('ISOLATED_CONVERTER_IMAGE_MISMATCH');
 const flags=['--rm','--pull=never','--network=none','--read-only','--cap-drop=ALL','--security-opt=no-new-privileges',
  '--user=65532:65532','--cpus=1','--memory=1g','--memory-swap=1g','--pids-limit=128',
  '--tmpfs','/tmp:rw,nosuid,nodev,noexec,size=128m,mode=1777','--env','HOME=/tmp','--env','LANG=C.UTF-8'];
 const ver=await docker(['run',...flags,image,'--version']);
 const version=ver.stdout.trim();
 if(!version.includes('26.8.3.1'))throw Error('ISOLATED_CONVERTER_VERSION_MISMATCH');
 const fonts=await docker(['run',...flags,'--entrypoint','/usr/bin/fc-list',image,'--format','%{family}|%{style}|%{file}\\n']);
 const fontLines=fonts.stdout.split(/\r?\n/).filter(Boolean).sort();
 if(!fontLines.some(x=>x.includes('Noto Sans CJK JP')))throw Error('ISOLATED_CONVERTER_JP_FONT_REQUIRED');
 const identity={imageDigest:image,version,fontManifestHash:sha(Buffer.from(fontLines.join('\n'),'utf8'))};
 return {identity,async convert(input){
  const bytes=Buffer.from(input);
  if(bytes.length<5||bytes.length>max)throw Error('ISOLATED_CONVERTER_INPUT_SIZE');
  const root=await mkdtemp(path.join(tmpdir(),'assessment-pdf-e2e-'));
  const output=path.join(root,'out'),inputPath=path.join(root,'source.docx');
  const name='assessment-convert-'+path.basename(root);
  try{
   const {mkdir}=await import('node:fs/promises');
   await mkdir(output,{mode:0o700});
   // Only the disposable output directory is writable by the isolated UID.
   // Host temp root remains 0700; converter sees only the two bound paths.
   await chmod(output,0o777);
   await writeFile(inputPath,bytes,{mode:0o444,flag:'wx'});
   await chmod(inputPath,0o444);
   await docker(['run',...flags,'--name',name,
    '--mount','type=bind,src='+inputPath+',dst=/input.docx,readonly',
    '--mount','type=bind,src='+output+',dst=/out',
    image,'-env:UserInstallation=file:///tmp/assessment-profile','--convert-to','pdf:writer_pdf_Export','--outdir','/out','/input.docx']);
   const file=path.join(output,'input.pdf'),stat=await lstat(file);
   if(!stat.isFile()||stat.isSymbolicLink()||stat.size<5||stat.size>max)throw Error('ISOLATED_CONVERTER_OUTPUT_INVALID');
   const result=await readFile(file);
   if(sha(await readFile(inputPath))!==sha(bytes)||result.subarray(0,5).toString('ascii')!=='%PDF-')throw Error('ISOLATED_CONVERTER_BYTES_MISMATCH');
   return {bytes:result,sourceSha256:sha(bytes),identity};
  }finally{
   // A timed-out docker CLI can leave the named container alive.
   // Remove only this run's server-generated name and temporary files.
   await docker(['rm','-f',name],15000).catch(()=>undefined);
   await rm(root,{recursive:true,force:true});
  }
 }};
}
