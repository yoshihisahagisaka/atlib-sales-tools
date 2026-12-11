const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const root=path.resolve(process.argv[2]||'/app');
const read=file=>fs.readFileSync(path.join(root,file),'utf8');
for(const file of [
 'dist/config.js',
 'dist/middleware/diagnosisLogging.js',
 'dist/routes/adminMarketingInitiative.js',
 'dist/routes/adminBusinessKaizenAnonymousKpi.js',
 'dist/routes/businessKaizenAnonymousEvents.js',
 'dist/services/businessKaizenAnonymousKpiService.js',
 'dist/services/hardenedPdfRenderer.js',
 'dist/services/wscHtmlService.js',
 'dist/services/wscSalesService.js',
 'dist/services/freeDiagnosisDesignV2ReportPdf.js',
 'dist/domain/marketingUtmFilter.js','dist/routes/adminBusinessWebConsultationLead.js','dist/routes/adminSecumieGeneral.js',
 'dist/runtime/secumieGeneralRuntime.js','dist/server.js','dist/services/businessWebConsultationLeadRepo.js',
 'dist/services/marketingInitiativeRepo.js','dist/services/secumieGeneralAdminRepo.js','dist/services/secumieGeneralLeadRepo.js',
 'public/admin/business-web-consultation-leads.html','public/admin/marketing-initiatives.html',
 'public/admin/secumie-general-leads.html','public/admin/secumie-general-leads.js'
])assert.ok(fs.statSync(path.join(root,file)).isFile(),file);
assert.match(read('dist/server.js'),/BUSINESS_KAIZEN_ANONYMOUS_KPI_PUBLIC_READY/);
assert.match(read('dist/services/marketingInitiativeRepo.js'),/serviceKpi/);
assert.match(read('dist/services/marketingInitiativeRepo.js'),/SECUMIE_WEB/);
assert.match(read('dist/services/marketingInitiativeRepo.js'),/INSIGHT/);
assert.match(read('dist/services/secumieGeneralLeadRepo.js'),/utm_source/);
assert.match(read('dist/services/secumieGeneralAdminRepo.js'),/lead_kind_utm_idx|utm_source/);
assert.match(read('public/admin/marketing-initiatives.html'),/SECUMIE_WEB/);
assert.match(read('public/admin/marketing-initiatives.html'),/SECUMIE_INSIGHT/);
assert.doesNotMatch(read('dist/server.js'),/common.?kpi|common.?crm/i);
// Resolve and load the actual copied modules using the final image dependencies.
const {createRequire}=require('node:module');
const {execFileSync}=require('node:child_process');
const load=createRequire(path.join(root,'dist/server.js'));
for(const file of ["dist/config.js","dist/middleware/diagnosisLogging.js","dist/routes/adminMarketingInitiative.js","dist/routes/adminBusinessKaizenAnonymousKpi.js","dist/routes/businessKaizenAnonymousEvents.js","dist/services/businessKaizenAnonymousKpiService.js","dist/services/hardenedPdfRenderer.js","dist/services/wscHtmlService.js","dist/services/wscSalesService.js","dist/services/freeDiagnosisDesignV2ReportPdf.js","dist/domain/marketingUtmFilter.js","dist/services/marketingInitiativeRepo.js","dist/services/secumieGeneralAdminRepo.js","dist/services/secumieGeneralLeadRepo.js"]) {
 const target=path.join(root,file);
 execFileSync(process.execPath,['--check',target]);
 load(target);
}
execFileSync(process.execPath,['--check',path.join(root,'dist/server.js')]);
assert.equal(typeof load(path.join(root,'dist/config.js')).resolveBusinessKaizenAnonymousKpiConfig,'function');
assert.equal(typeof load(path.join(root,'dist/services/businessKaizenAnonymousKpiService.js')).BusinessKaizenAnonymousKpiService,'function');
assert.equal(typeof load(path.join(root,'dist/routes/businessKaizenAnonymousEvents.js')).createBusinessKaizenAnonymousEventsRouter,'function');
assert.equal(typeof load(path.join(root,'dist/routes/adminBusinessKaizenAnonymousKpi.js')).createAdminBusinessKaizenAnonymousKpiRouter,'function');
assert.equal(typeof load(path.join(root,'dist/routes/adminMarketingInitiative.js')).createAdminMarketingInitiativeRouter,'function');
assert.equal(typeof load(path.join(root,'dist/services/hardenedPdfRenderer.js')).withHardenedPdfPage,'function');
const logging=load(path.join(root,'dist/middleware/diagnosisLogging.js'));
assert.ok(!Object.hasOwn(logging.safeAccessRequest({method:'POST',url:'/api/public/business-kaizen/anonymous-events',remoteAddress:'192.0.2.1'}),'remoteAddress'));
assert.match(read('dist/routes/adminMarketingInitiative.js'),/SECUMIE_WEB/);
assert.match(read('dist/routes/adminMarketingInitiative.js'),/SECUMIE_INSIGHT/);
assert.ok(typeof process.getuid==='function'&&process.getuid()!==0,'nonroot runtime required');
console.log('MARKETING_UTM_R2_STAFF_OVERLAY_MODULE_LOAD=PASS');
