"use strict";
const $=s=>document.querySelector(s),$$=s=>[...document.querySelectorAll(s)];
const el=(t,p={},...kids)=>{const e=Object.assign(document.createElement(t),p);e.append(...kids);return e};

/* ====== CONSTANTS ====== */
const LANGS={Hindi:'hi',Bengali:'bn',Tamil:'ta',Telugu:'te',Marathi:'mr',Kannada:'kn',Gujarati:'gu',Malayalam:'ml',Urdu:'ur',Punjabi:'pa',Odia:'or',Nepali:'ne',Assamese:'as',Bodo:'brx',Dogri:'doi','Konkani (Goan)':'gom',Kashmiri:'kas',Maithili:'mai',Manipuri:'mni',Sanskrit:'san',Santali:'sat',Sindhi:'snd'};
const EMO=['neutral','happy','excited','sarcasm','angry','sad','surprised','disgust'];
const PTAGS=['laugh','sigh','cough','breath','filler','pause','throat_clear','whisper','crying','overlap'];
const ATAGS=['crowd_murmur','music','tv','traffic','phone_ring','door','keyboard','fan_hum','wind','static'];
const FORMATS=['Spoken (unnormalised)','Written (normalised)','Paired (both)'];
const RULE_NAMES={rate:'Sample rate (Hz)',bits:'Bit depth',channels:'Channels per file',minDur:'Min duration (sec)',maxDur:'Max duration (sec)',maxSeg:'Max segment (sec)',targetMin:'Auto cut target from (sec)'};
const STATUS_CLASSES={Uploaded:'badge-uploaded','In Progress':'badge-progress',Submitted:'badge-submitted','Under Review':'badge-review',Approved:'badge-approved',Rework:'badge-rework'};

/* ====== STATE ====== */
let currentUser=null, userLanguage='', rules={rate:48000,bits:24,channels:1,minDur:180,maxDur:360,maxSeg:40,targetMin:30};
let spk=[null,null], pad=[0,0], total=0, segs=[], cur=0, quiet=[], voiced=[[],[]], peaks=[[],[]], urls={};
let meta={conv:{},spk:[{},{}],ok:{}};
let stopAt=null, focusBox=null, currentConvId=null, uploadedFileIds={};
const au=$('#au'), FR=0.02, T=s=>`${Math.floor(s/60)}:${(s%60).toFixed(1).padStart(4,'0')}`;

/* ====== API ====== */
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
// Warm up Apps Script on page load (kills cold start delay)
let _warmDone=false;
if(API_URL){fetch(API_URL,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify({action:'ping'})}).then(()=>{_warmDone=true}).catch(()=>{})}

async function api(body,tries=4){
  if(!API_URL){throw Error('Server not set up. Ask admin to follow SETUP.md.')}
  for(let i=0;;i++){let j;
    try{
      const ctrl=new AbortController();const tid=setTimeout(()=>ctrl.abort(),60000); // 60s timeout
      const r=await fetch(API_URL,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify(body),signal:ctrl.signal});
      clearTimeout(tid);j=await r.json()}
    catch(e){j={ok:false,retry:true,error:e.name==='AbortError'?'Request timed out — server busy, retrying...':'Network error — check your connection'}}
    if(j.ok)return j;if(!j.retry||i>=tries-1)throw Error(j.error||'Server error');
    await sleep(Math.min(8000,1000*2**i)*(.5+Math.random()))}}

/* ====== LOGIN ====== */
let selectedLoginLang='';

// Build searchable language dropdown
(function buildLangDropdown(){
  const list=$('#langOptionsList');if(!list)return;
  renderLangOptions('');
})();

function renderLangOptions(filter){
  const list=$('#langOptionsList');if(!list)return;
  list.innerHTML='';
  const f=filter.toLowerCase();
  Object.entries(LANGS).filter(([name,code])=>!f||name.toLowerCase().includes(f)||code.includes(f)).forEach(([name,code])=>{
    const opt=el('div',{className:'lang-opt'+(selectedLoginLang===name?' selected':'')});
    opt.innerHTML=name+' <span class="lang-code">'+code+'</span>';
    opt.onclick=()=>{
      selectedLoginLang=name;
      const btn=$('#langSelectBtn');
      $('#langSelectText').textContent=name;
      btn.classList.add('has-val');
      closeLangDropdown();
      $('#langError').style.display='none';
    };
    list.append(opt);
  });
}
function filterLangOptions(v){renderLangOptions(v)}

function toggleLangDropdown(){
  const dd=$('#langDropdown'),btn=$('#langSelectBtn');
  if(dd.classList.contains('show')){closeLangDropdown()}
  else{dd.classList.add('show');btn.classList.add('open');const si=$('#langSearchInput');si.value='';renderLangOptions('');si.focus()}
}
function closeLangDropdown(){
  const dd=$('#langDropdown');if(dd)dd.classList.remove('show');
  const btn=$('#langSelectBtn');if(btn)btn.classList.remove('open');
}
document.addEventListener('click',e=>{if(!e.target.closest('.lang-select-wrap'))closeLangDropdown()});

// Login tab switching
window.switchLoginTab=function(t){
  $('#tabAnnotator').classList.toggle('on',t==='annotator');
  $('#tabAdmin').classList.toggle('on',t==='admin');
  $('#loginTabAnnotator').style.display=t==='annotator'?'block':'none';
  $('#loginTabAdmin').style.display=t==='admin'?'block':'none';
};

// Annotator login
$('#loginBtn').onclick=async()=>{
  const uid=$('#loginId').value.trim();
  if(!uid){$('#loginErr').textContent='Please enter your centre email';return}
  if(!selectedLoginLang){$('#langError').style.display='block';return}

  if(!API_URL){$('#loginErr').textContent='Server not set up. Ask admin to follow SETUP.md.';return}
  $('#loginBtn').disabled=true;$('#loginBtn').innerHTML='<span class="spinner"></span> Logging in...';$('#loginErr').textContent='';
  try{
    const r=await api({action:'login',userId:uid,language:selectedLoginLang});
    currentUser=r.user;rules=r.rules||rules;
    userLanguage=selectedLoginLang;
    localStorage.setItem('aap_userId',uid);
    localStorage.setItem('aap_userLang',userLanguage);
    localStorage.removeItem('aap_adminCode');
    showApp();
  }catch(e){$('#loginErr').textContent=e.message}
  $('#loginBtn').disabled=false;$('#loginBtn').innerHTML='Login'};
$('#loginId').onkeydown=e=>{if(e.key==='Enter')$('#loginBtn').click()};

// Admin login
$('#adminLoginBtn').onclick=async()=>{
  const uid=$('#adminLoginId').value.trim();
  const code=$('#adminLoginCode').value.trim();
  if(!uid){$('#adminLoginErr').textContent='Please enter admin email';return}
  if(!code){$('#adminLoginErr').textContent='Please enter admin code';return}

  if(!API_URL){$('#adminLoginErr').textContent='Server not set up. Ask admin to follow SETUP.md.';return}
  $('#adminLoginBtn').disabled=true;$('#adminLoginBtn').innerHTML='<span class="spinner"></span> Logging in...';$('#adminLoginErr').textContent='';
  try{
    const r=await api({action:'login',userId:uid,adminCode:code});
    currentUser=r.user;rules=r.rules||rules;
    userLanguage=''; // Admin sees all languages
    localStorage.setItem('aap_userId',uid);
    localStorage.setItem('aap_userLang','');
    localStorage.setItem('aap_adminCode',code);
    showApp();
  }catch(e){$('#adminLoginErr').textContent=e.message}
  $('#adminLoginBtn').disabled=false;$('#adminLoginBtn').innerHTML='Login as Admin'};
$('#adminLoginCode').onkeydown=e=>{if(e.key==='Enter')$('#adminLoginBtn').click()};

// Logout
$('#logoutBtn').onclick=()=>{currentUser=null;userLanguage='';selectedLoginLang='';localStorage.removeItem('aap_userId');localStorage.removeItem('aap_userLang');localStorage.removeItem('aap_adminCode');$('#app').style.display='none';$('#loginPage').style.display='flex';$('#langSelectText').textContent='Choose your language...';$('#langSelectBtn').classList.remove('has-val')};

// Auto-login
(async()=>{const uid=localStorage.getItem('aap_userId');if(uid&&API_URL){
  try{
    const savedAdmin=localStorage.getItem('aap_adminCode')||'';
    const body={action:'login',userId:uid};
    if(savedAdmin)body.adminCode=savedAdmin;
    else body.language=localStorage.getItem('aap_userLang')||'';
    const r=await api(body);currentUser=r.user;rules=r.rules||rules;
    userLanguage=localStorage.getItem('aap_userLang')||'';showApp()}
  catch(e){}}})();

function showApp(){
  $('#loginPage').style.display='none';$('#app').style.display='block';
  $('#userName').textContent=currentUser.name||currentUser.userId;
  $('#userRole').textContent=currentUser.role;
  // Language tag in topbar
  const isAdmin=currentUser.role==='admin';
  $('#topLang').textContent=userLanguage||'All Languages';
  $('#topLang').style.display=isAdmin&&!userLanguage?'none':'';
  // Sidebar language label
  $('#sidebarLang').textContent=userLanguage?userLanguage.toUpperCase():'ALL LANGUAGES';
  // Show/hide admin nav
  if(isAdmin){$('#navUsers').style.display='';$('#navExport').style.display='';$('#navRules').style.display='';$('#adminSep').style.display=''}
  // Dashboard title
  $('#dashTitle').textContent=isAdmin&&!userLanguage?'Admin Dashboard':'Dashboard — '+userLanguage;
  // Populate lang filters
  const sel=$('#filterLang');sel.innerHTML='<option value="">All Languages</option>';
  if(isAdmin){Object.keys(LANGS).forEach(l=>sel.append(el('option',{value:l,textContent:l})))}
  else{sel.innerHTML=`<option value="${userLanguage}">${userLanguage}</option>`;sel.disabled=true}
  loadDashboard();navTo('dashboard');
}

/* ====== RESPONSIVE SIDEBAR ====== */
$('#menuToggle').onclick=()=>{$('#sidebar').classList.toggle('open')};
// Close sidebar when clicking outside on mobile
document.addEventListener('click',e=>{
  if(window.innerWidth<=900&&$('#sidebar').classList.contains('open')&&
    !$('#sidebar').contains(e.target)&&!$('#menuToggle').contains(e.target))
    $('#sidebar').classList.remove('open')});

/* ====== HELP PANEL ====== */
$('#helpToggle').onclick=()=>{const p=$('#helpPanel');p.style.display=p.style.display==='block'?'none':'block'};
document.addEventListener('click',e=>{
  if(!$('#helpPanel').contains(e.target)&&!$('#helpToggle').contains(e.target))
    $('#helpPanel').style.display='none'});

/* ====== NAVIGATION ====== */
function navTo(page){
  $$('.page').forEach(p=>p.style.display='none');
  const pg=$('#pg-'+page);if(pg)pg.style.display='';
  $$('.sidebar button').forEach(b=>b.classList.toggle('on',b.dataset.page===page));
  if(window.innerWidth<=900)$('#sidebar').classList.remove('open');
  if(page==='dashboard')loadDashboard();
  if(page==='conversations')loadConversations();
  if(page==='upload')initUpload();
  if(page==='rules')initRules();
  if(page==='users')loadUsers();
  if(page==='export')initExport();
}
$$('.sidebar button[data-page]').forEach(b=>b.onclick=()=>navTo(b.dataset.page));

/* ====== DASHBOARD ====== */
async function loadDashboard(){
  try{
    const r=await api({action:'dashboard',userId:currentUser.userId,language:userLanguage});
    const stats=r.stats||{};
    // Filter by user's language if not admin
    const langs=Object.keys(stats).filter(l=>!userLanguage||l===userLanguage);
    // Top stats
    let totalConv=0,totalApproved=0,totalSubmitted=0,totalInProg=0;
    langs.forEach(l=>{const s=stats[l];totalConv+=s.total;totalApproved+=s.approved;totalSubmitted+=s.submitted;totalInProg+=s.inProgress});
    $('#topStats').innerHTML='';
    [{num:totalConv,label:'Total Conversations'},{num:totalApproved,label:'Approved'},{num:totalSubmitted,label:'Awaiting Review'},{num:totalInProg,label:'In Progress'},
     ...(currentUser.role==='admin'?[{num:r.totalUsers||0,label:'Active Users'}]:[])]
      .forEach(s=>{$('#topStats').append(el('div',{className:'stat',innerHTML:`<div class="num">${s.num}</div><div class="label">${s.label}</div>`}))});
    // Language progress
    const lp=$('#langProgress');lp.innerHTML='';$('#langEmpty').style.display=langs.length?'none':'';
    langs.sort().forEach(l=>{const s=stats[l],pct=s.total?Math.round(s.approved/s.total*100):0;
      lp.append(el('div',{className:'lang-card',innerHTML:`<h3>${l}</h3><div style="font-size:24px;font-weight:700;color:var(--p)">${s.approved}/${s.total}</div><div class="bar"><div class="bar-fill" style="width:${pct}%"></div></div><div class="counts"><span>Approved: ${s.approved}</span><span>Pending: ${s.total-s.approved}</span></div>`}))});
    // Recent (admin or user's own)
    const recent=r.recentConversations?.filter(c=>!userLanguage||c.language===userLanguage);
    if(recent&&recent.length){
      $('#recentCard').style.display='';
      const tb=$('#recentTable tbody');tb.innerHTML='';
      recent.forEach(c=>{
        const tr=el('tr');tr.innerHTML=`<td>${esc(c.convId)}</td><td>${esc(c.language)}</td><td><span class="badge ${STATUS_CLASSES[c.status]||''}">${esc(c.status)}</span></td><td>${esc(c.annotatorId)}</td><td>${c.uploadDate?new Date(c.uploadDate).toLocaleDateString():''}</td>`;
        tb.append(tr)});
    }else{$('#recentCard').style.display='none'}
  }catch(e){$('#topStats').innerHTML=`<div class="bad">${esc(e.message)}</div>`}}
function esc(s){const d=document.createElement('div');d.textContent=s||'';return d.innerHTML}

/* ====== CONVERSATIONS LIST ====== */
async function loadConversations(){
  try{
    const langFilter=userLanguage||$('#filterLang').value;
    const r=await api({action:'myConversations',userId:currentUser.userId,language:langFilter,status:$('#filterStatus').value});
    const tb=$('#convTable tbody');tb.innerHTML='';$('#convEmpty').style.display=r.conversations.length?'none':'';
    r.conversations.forEach(c=>{
      const tr=el('tr');
      tr.innerHTML=`<td><b>${esc(c.convId)}</b></td><td>${esc(c.language)}</td><td>${esc(c.topic)}</td><td><span class="badge ${STATUS_CLASSES[c.status]||''}">${esc(c.status)}</span></td><td>${esc(c.annotatorId)}</td><td>${c.duration?T(c.duration):'-'}</td><td>${c.segCount||'-'}</td><td></td>`;
      const td=tr.lastChild;
      if(['Uploaded','In Progress','Rework'].includes(c.status)&&(currentUser.role==='admin'||c.annotatorId===currentUser.userId)){
        const btn=el('button',{className:'btn',textContent:'Annotate'});
        btn.onclick=()=>openAnnotation(c.convId);td.append(btn)}
      if(['Submitted','Under Review'].includes(c.status)&&(currentUser.role==='admin'||currentUser.role==='reviewer')){
        const btn=el('button',{className:'btn',textContent:'Review'});
        btn.onclick=()=>openReview(c.convId);td.append(btn)}
      if(c.status==='Approved'){
        const btn=el('button',{className:'btn',textContent:'View'});
        btn.onclick=()=>openAnnotation(c.convId);td.append(btn)}
      // View Data button — always show if segments exist
      if(c.segCount>0){
        const vbtn=el('button',{className:'btn',textContent:'View Data'});
        vbtn.style.cssText='background:#6366f1;color:#fff;margin-left:6px';
        vbtn.onclick=()=>openDataViewer(c.convId,c.language,c.status);td.append(vbtn)}
      if(currentUser.role==='admin'||c.annotatorId===currentUser.userId){
        const dbtn=el('button',{className:'btn btn-danger',textContent:'Delete'});
        dbtn.style.cssText='background:#e74c3c;margin-left:6px';
        dbtn.onclick=async()=>{if(!confirm('Are you sure you want to delete "'+c.convId+'"? Drive files will also be deleted.')){return}
          try{await api({action:'deleteConversation',userId:currentUser.userId,convId:c.convId});loadConversations()}catch(e){alert(e.message)}};
        td.append(dbtn)}
      tb.append(tr)});
  }catch(e){$('#convEmpty').textContent=e.message;$('#convEmpty').style.display=''}}
$('#refreshConvs').onclick=loadConversations;
$('#filterLang').onchange=$('#filterStatus').onchange=loadConversations;

/* ====== LIVE DATA VIEWER ====== */
let _viewerData=null;
async function openDataViewer(convId,language,status){
  const viewer=$('#dataViewer');viewer.style.display='';
  $('#dataViewerTitle').textContent='Stored Data: '+convId;
  $('#dataViewerSummary').innerHTML='<span style="color:var(--t3)">Loading data from server...</span>';
  $('#dataViewerTable').innerHTML='';
  viewer.scrollIntoView({behavior:'smooth'});

  try{
    const r=await api({action:'getAnnotation',userId:currentUser.userId,convId});
    const c=await api({action:'getConversation',userId:currentUser.userId,convId});
    const ann=r.annotation;
    const conv=c.conversation;
    const speakers=c.speakers||[];

    if(!ann||!ann.segments||!ann.segments.length){
      $('#dataViewerSummary').innerHTML='<div style="padding:20px;text-align:center;color:var(--t3)"><b>No annotation data saved yet.</b><br>Open this conversation, annotate the segments, and click "Save Draft" to see data here.</div>';
      _viewerData=null;return}

    // Summary bar
    let totalSegs=ann.segments.length,totalSpk=0,filledEmo=0,filledText=0,emptyText=0,emptyEmo=0;
    ann.segments.forEach(seg=>(seg.speakers||[]).forEach(sp=>{
      totalSpk++;
      if(sp.emotion)filledEmo++;else emptyEmo++;
      if(sp.text&&sp.text.trim())filledText++;else emptyText++}));

    const pctEmo=totalSpk?Math.round(filledEmo/totalSpk*100):0;
    const pctText=totalSpk?Math.round(filledText/totalSpk*100):0;
    const allDone=emptyEmo===0&&emptyText===0;

    let summaryHtml=`<div style="display:flex;gap:16px;flex-wrap:wrap;align-items:center">`;
    summaryHtml+=`<span><b>Language:</b> ${esc(language)}</span>`;
    summaryHtml+=`<span><b>Status:</b> <span class="badge ${STATUS_CLASSES[status]||''}">${esc(status)}</span></span>`;
    summaryHtml+=`<span><b>Segments:</b> ${totalSegs}</span>`;
    summaryHtml+=`<span><b>Duration:</b> ${conv.duration?T(conv.duration):'-'}</span>`;
    summaryHtml+=`</div>`;

    // Progress bars
    summaryHtml+=`<div style="display:flex;gap:20px;margin-top:10px;flex-wrap:wrap">`;
    summaryHtml+=`<div style="flex:1;min-width:200px"><div style="font-size:12px;margin-bottom:4px"><b>Emotions:</b> ${filledEmo}/${totalSpk} (${pctEmo}%)</div><div style="background:#e5e7eb;border-radius:4px;height:8px;overflow:hidden"><div style="background:${pctEmo===100?'#22c55e':'#f59e0b'};height:100%;width:${pctEmo}%;transition:width .3s"></div></div></div>`;
    summaryHtml+=`<div style="flex:1;min-width:200px"><div style="font-size:12px;margin-bottom:4px"><b>Transcripts:</b> ${filledText}/${totalSpk} (${pctText}%)</div><div style="background:#e5e7eb;border-radius:4px;height:8px;overflow:hidden"><div style="background:${pctText===100?'#22c55e':'#f59e0b'};height:100%;width:${pctText}%;transition:width .3s"></div></div></div>`;
    summaryHtml+=`</div>`;

    if(allDone)summaryHtml+=`<div style="margin-top:8px;padding:8px 12px;background:#dcfce7;border:1px solid #bbf7d0;border-radius:8px;font-size:13px;color:#166534"><b>All segments annotated!</b> This data is ready for the client.</div>`;
    else summaryHtml+=`<div style="margin-top:8px;padding:8px 12px;background:#fef9c3;border:1px solid #fde68a;border-radius:8px;font-size:13px;color:#854d0e"><b>${emptyEmo+emptyText} fields missing.</b> Fill all emotions and transcripts before submitting.</div>`;

    $('#dataViewerSummary').innerHTML=summaryHtml;

    // Build data table
    let html='<table style="width:100%;font-size:12px;border-collapse:collapse">';
    html+='<thead><tr style="background:var(--bg)">';
    ['#','Start','End','Dur','Speaker','Emotion','Transcript'].forEach(h=>{
      html+=`<th style="padding:8px;text-align:left;border:1px solid var(--border);white-space:nowrap;position:sticky;top:0;background:var(--bg)">${h}</th>`});
    html+='</tr></thead><tbody>';

    const csvRows=[['Segment','Start (sec)','End (sec)','Duration (sec)','Speaker','Emotion','Transcript']];
    ann.segments.forEach(seg=>{
      (seg.speakers||[]).forEach(sp=>{
        const dur=(seg.end-seg.start).toFixed(1);
        const hasEmo=!!sp.emotion;
        const hasText=!!(sp.text&&sp.text.trim());
        const emoCell=hasEmo?`<span style="background:#dbeafe;padding:2px 8px;border-radius:4px;font-size:11px">${esc(sp.emotion)}</span>`:`<span style="background:#fee2e2;color:#dc2626;padding:2px 8px;border-radius:4px;font-size:11px">empty</span>`;
        const textCell=hasText?`<span style="direction:auto">${esc(sp.text)}</span>`:`<span style="color:#dc2626;font-style:italic">empty</span>`;
        const rowBg=(!hasEmo||!hasText)?'background:#fef2f2':'';
        html+=`<tr style="${rowBg}">`;
        html+=`<td style="padding:6px 8px;border:1px solid var(--border);font-weight:600">${seg.segment}</td>`;
        html+=`<td style="padding:6px 8px;border:1px solid var(--border)">${T(seg.start)}</td>`;
        html+=`<td style="padding:6px 8px;border:1px solid var(--border)">${T(seg.end)}</td>`;
        html+=`<td style="padding:6px 8px;border:1px solid var(--border)">${dur}s</td>`;
        html+=`<td style="padding:6px 8px;border:1px solid var(--border)">Speaker ${sp.speaker}</td>`;
        html+=`<td style="padding:6px 8px;border:1px solid var(--border)">${emoCell}</td>`;
        html+=`<td style="padding:6px 8px;border:1px solid var(--border);max-width:350px;word-break:break-word">${textCell}</td>`;
        html+=`</tr>`;
        csvRows.push([seg.segment,seg.start,seg.end,dur,'Speaker '+sp.speaker,sp.emotion||'',sp.text||''])})});
    html+='</tbody></table>';
    $('#dataViewerTable').innerHTML=html;

    // Store for download
    _viewerData={convId,csvRows};
  }catch(e){
    $('#dataViewerSummary').innerHTML=`<div style="color:#dc2626">Error loading data: ${esc(e.message)}</div>`;
    _viewerData=null}
}

$('#dataViewerDownload').onclick=()=>{
  if(!_viewerData)return;
  const wb=XLSX.utils.book_new();
  const ws=XLSX.utils.aoa_to_sheet(_viewerData.csvRows);
  // Auto column widths
  if(_viewerData.csvRows.length){
    const colW=_viewerData.csvRows[0].map((_,i)=>{
      let max=0;_viewerData.csvRows.forEach(r=>{const v=String(r[i]??'');if(v.length>max)max=v.length});
      return{wch:Math.min(max+2,50)}});
    ws['!cols']=colW}
  XLSX.utils.book_append_sheet(wb,ws,'Segment Data');
  XLSX.writeFile(wb,_viewerData.convId+'_data.xlsx')};

$('#dataViewerClose').onclick=()=>{$('#dataViewer').style.display='none'};

/* ====== WAV PARSER ====== */
async function readWav(file){
  const buf=await file.arrayBuffer(),v=new DataView(buf),id=o=>String.fromCharCode(...new Uint8Array(buf,o,4));
  if(buf.byteLength<44||id(0)!=='RIFF'||id(8)!=='WAVE')throw Error('Not a valid WAV file');
  let o=12,fmt,off,len;
  while(o+8<=buf.byteLength){const k=id(o),n=v.getUint32(o+4,true);
    if(k==='fmt '){let tag=v.getUint16(o+8,true);if(tag===0xFFFE)tag=v.getUint16(o+32,true);
      fmt={tag,channels:v.getUint16(o+10,true),rate:v.getUint32(o+12,true),bits:v.getUint16(o+22,true)}}
    if(k==='data'){off=o+8;len=Math.min(n,buf.byteLength-o-8)}o+=8+n+(n&1)}
  if(!fmt||off===undefined)throw Error('WAV file is corrupted');
  return{file,...fmt,bytes:new Uint8Array(buf,off,len),n:Math.floor(len/(fmt.channels*fmt.bits/8))}}
function formatErrors(w){const e=[];
  if(w.tag!==1)e.push('Must be uncompressed PCM WAV');
  if(w.rate!==rules.rate)e.push(`Sample rate is ${w.rate} Hz, need ${rules.rate} Hz`);
  if(w.bits!==rules.bits)e.push(`${w.bits}-bit detected, need ${rules.bits}-bit`);
  if(w.channels!==rules.channels)e.push(`${w.channels} channel(s), need ${rules.channels}`);
  const d=w.n/w.rate;if(d<rules.minDur||d>rules.maxDur)e.push(`Length ${T(d)}, must be ${T(rules.minDur)} to ${T(rules.maxDur)}`);
  return e}
function toFloat(w){const b=w.bytes,B=w.bits/8,step=B*w.channels,x=new Float32Array(w.n);
  for(let i=0,p=0;i<w.n;i++,p+=step){let s=0;
    if(B===2)s=((b[p]|b[p+1]<<8)<<16>>16)/32768;else if(B===3)s=((b[p]|b[p+1]<<8|b[p+2]<<16)<<8>>8)/8388608;
    else if(B===4)s=(b[p]|b[p+1]<<8|b[p+2]<<16|b[p+3]<<24)/2147483648;x[i]=s}return x}
function wavHeader(len,rate,bits,ch){const h=new DataView(new ArrayBuffer(44)),s=(o,t)=>[...t].forEach((c,i)=>h.setUint8(o+i,c.charCodeAt(0)));
  s(0,'RIFF');h.setUint32(4,36+len,true);s(8,'WAVE');s(12,'fmt ');h.setUint32(16,16,true);h.setUint16(20,1,true);h.setUint16(22,ch,true);
  h.setUint32(24,rate,true);h.setUint32(28,rate*ch*bits/8,true);h.setUint16(32,ch*bits/8,true);h.setUint16(34,bits,true);s(36,'data');h.setUint32(40,len,true);return new Uint8Array(h.buffer)}

/* ====== ANALYSIS ====== */
function fft(re,im,inv){const n=re.length;for(let i=1,j=0;i<n;i++){let b=n>>1;for(;j&b;b>>=1)j^=b;j^=b;if(i<j){let t=re[i];re[i]=re[j];re[j]=t;t=im[i];im[i]=im[j];im[j]=t}}
  for(let L=2;L<=n;L<<=1){const a=(inv?2:-2)*Math.PI/L,wr=Math.cos(a),wi=Math.sin(a);for(let i=0;i<n;i+=L){let cr=1,ci=0;for(let k=0;k<L/2;k++){
    const p=i+k,q=p+L/2,tr=re[q]*cr-im[q]*ci,ti=re[q]*ci+im[q]*cr;re[q]=re[p]-tr;im[q]=im[p]-ti;re[p]+=tr;im[p]+=ti;const c=cr*wr-ci*wi;ci=cr*wi+ci*wr;cr=c}}}}

/* ====== SMART AUDIO ANALYSIS ====== */
// Frame-level energy array (dB) for combined audio — used by smart cutter
let energy=[];
// Compute per-frame RMS energy (dB) combining both speakers
function computeEnergy(){
  if(!spk[0]||!spk[1])return;
  const h=Math.round(FR*rules.rate),n=Math.floor(total/FR);
  energy=new Float32Array(n);
  for(let i=0;i<n;i++){
    let e=0,cnt=0;
    for(const k of [0,1]){
      const o=Math.round(pad[k]/h);
      if(i>=o&&(i-o)<spk[k].lv.db.length){
        // Use linear energy, not dB, for proper averaging
        e+=Math.pow(10,spk[k].lv.db[i-o]/10);cnt++}}
    energy[i]=cnt>0?10*Math.log10(e/cnt+1e-12):-80}
}

// Find the quietest point (minimum energy) within a time range [a,b] in seconds
function quietestPoint(a,b){
  const fa=Math.floor(a/FR),fb=Math.floor(b/FR);
  let minE=Infinity,minI=fa;
  for(let i=Math.max(0,fa);i<=Math.min(fb,energy.length-1);i++){
    if(energy[i]<minE){minE=energy[i];minI=i}}
  return minI*FR}

// Find zero-crossing closest to time t (in seconds) within ±50ms
function snapToZeroCrossing(t){
  if(!spk[0]&&!spk[1])return t;
  const sr=rules.rate,margin=Math.round(0.05*sr);// ±50ms
  const center=Math.round(t*sr);
  let bestDist=Infinity,bestSample=center;
  // Check both speakers, pick closest zero-crossing
  for(const k of [0,1]){
    if(!spk[k])continue;
    const x=spk[k].x,o=pad[k];
    for(let i=Math.max(1,center-o-margin);i<Math.min(x.length-1,center-o+margin);i++){
      if((x[i-1]>=0&&x[i]<0)||(x[i-1]<0&&x[i]>=0)){
        const d=Math.abs(i+o-center);
        if(d<bestDist){bestDist=d;bestSample=i+o}}}}
  return bestSample/sr}

// Smart pause detection: finds pauses with energy scoring
// Returns array of {start, end, duration, score} sorted by score (best first)
function smartPauses(a,b,minDur){
  minDur=minDur||0.15; // minimum pause duration in seconds (was 10 frames = 0.2s, now 0.15s)
  const minFrames=Math.ceil(minDur/FR);
  const fa=Math.floor(a/FR),fb=Math.floor(b/FR);
  const out=[];let ps=-1;
  for(let i=fa;i<=fb;i++){
    if(i<fb&&quiet[i]){if(ps<0)ps=i}
    else{if(ps>=0&&i-ps>=minFrames){
      // Calculate average energy during this pause
      let avgE=0;for(let j=ps;j<i;j++)avgE+=energy[j]||0;avgE/=(i-ps);
      // Score: longer pauses + quieter = better cut points
      const dur=(i-ps)*FR;
      // Bonus for pauses where BOTH speakers are quiet (not just one)
      let bothQuiet=0;for(let j=ps;j<i;j++){
        if(!voiced[0][j]&&!voiced[1][j])bothQuiet++}
      const bothRatio=bothQuiet/(i-ps);
      // Score formula: duration weight + quietness weight + both-speakers-quiet bonus
      const score=dur*2 + Math.max(0,-avgE-30)*0.1 + bothRatio*3;
      out.push({start:ps,end:i,duration:dur,energy:avgE,score})}
      ps=-1}}
  out.sort((a,b)=>b.score-a.score);
  return out}

// Snap a cut time to the best nearby quiet point
function snapToQuiet(t,radius){
  radius=radius||1.0; // ±1 second search radius
  const a=Math.max(0,t-radius),b=Math.min(total,t+radius);
  // First try: find a real pause nearby
  const p=smartPauses(a,b,0.1);
  if(p.length){
    // Pick the pause closest to t (among top scored ones)
    const top=p.slice(0,Math.min(5,p.length));
    let best=top[0],bestDist=Infinity;
    for(const pp of top){
      const mid=(pp.start+pp.end)/2*FR;
      const d=Math.abs(mid-t);
      if(d<bestDist){bestDist=d;best=pp}}
    // Cut at the quietest point within this pause
    const qp=quietestPoint(best.start*FR,best.end*FR);
    return snapToZeroCrossing(qp)}
  // Fallback: just find quietest point in range
  const qp=quietestPoint(a,b);
  return snapToZeroCrossing(qp)}
function highBand(x,rate){const N=4096;let all=0,hi=0;const step=Math.max(N,Math.floor(x.length/60));
  for(let s=0;s+N<=x.length;s+=step){const re=new Float64Array(N),im=new Float64Array(N);
    for(let i=0;i<N;i++)re[i]=x[s+i]*(.5-.5*Math.cos(2*Math.PI*i/(N-1)));fft(re,im);
    for(let k=1;k<N/2;k++){const p=re[k]**2+im[k]**2;all+=p;if(k*rate/N>10000)hi+=p}}
  return 10*Math.log10((hi+1e-20)/(all+1e-20))}
function findOffset(){
  // === SMART OFFSET DETECTION ===
  // Uses energy envelope cross-correlation (like Premiere Pro) instead of raw waveform.
  // Energy envelopes are much more robust — they match the loudness pattern
  // rather than individual samples, so background noise doesn't confuse them.

  const sr=rules.rate;
  const h=Math.round(FR*sr); // frame size in samples (0.02s = 960 samples at 48kHz)

  // Step 1: Build energy envelopes (RMS per frame) for both speakers
  const n0=spk[0].lv.db.length, n1=spk[1].lv.db.length;
  const env0=new Float64Array(n0), env1=new Float64Array(n1);
  for(let i=0;i<n0;i++) env0[i]=Math.pow(10,spk[0].lv.db[i]/20); // linear RMS
  for(let i=0;i<n1;i++) env1[i]=Math.pow(10,spk[1].lv.db[i]/20);

  // Step 2: Normalize envelopes (zero mean, unit variance)
  const normalize=arr=>{
    let m=0;for(let i=0;i<arr.length;i++)m+=arr[i];m/=arr.length;
    let v=0;for(let i=0;i<arr.length;i++){arr[i]-=m;v+=arr[i]*arr[i]}
    v=Math.sqrt(v/arr.length)||1;
    for(let i=0;i<arr.length;i++)arr[i]/=v};
  normalize(env0);normalize(env1);

  // Step 3: Cross-correlate using FFT on multiple overlapping windows
  const maxLagFrames=Math.floor(30/FR); // search ±30 seconds
  const results=[];

  // Try multiple windows across the audio for robustness
  const minLen=Math.min(n0,n1);
  const winSize=Math.min(Math.floor(45/FR),Math.floor(minLen*0.8)); // 45s or 80% of shorter
  if(winSize<Math.floor(5/FR))return null; // too short to analyze

  const positions=[0, 0.2, 0.4, 0.6, 0.8];
  for(const pos of positions){
    const s=Math.floor(pos*(minLen-winSize));
    if(s<0||s+winSize>n0||s+winSize>n1)continue;

    // Extract windows
    const a=env0.slice(s,s+winSize);
    const b=env1.slice(s,s+winSize);

    // FFT cross-correlation
    let N=1;while(N<2*winSize)N*=2;
    const ar=new Float64Array(N),ai=new Float64Array(N);
    const br=new Float64Array(N),bi=new Float64Array(N);
    ar.set(a);br.set(b);

    let ea=0,eb=0;
    for(let i=0;i<winSize;i++){ea+=a[i]*a[i];eb+=b[i]*b[i]}

    fft(ar,ai);fft(br,bi);
    for(let i=0;i<N;i++){
      const r=ar[i]*br[i]+ai[i]*bi[i];
      const m=ai[i]*br[i]-ar[i]*bi[i];
      ar[i]=r;ai[i]=m}
    fft(ar,ai,true);

    // Find peak in valid lag range
    let best=0,lag=0;
    const M=Math.min(maxLagFrames,winSize-1);
    for(let l=-M;l<=M;l++){
      const c=ar[(l+N)%N]/N;
      if(c>best){best=c;lag=l}}

    const norm=Math.sqrt(ea*eb)+1e-12;
    const score=best*N/norm; // normalized correlation coefficient (0-1)
    results.push({d:lag*FR, score, lag})
  }

  if(results.length<2)return null;

  // Step 4: Cluster results — find the most agreed-upon offset
  // Sort by score descending
  results.sort((a,b)=>b.score-a.score);

  // Take top results with score > 0.15 (stricter threshold)
  const good=results.filter(r=>r.score>0.15);
  if(good.length<2)return null;

  // Find the offset that most results agree on (within ±100ms)
  let bestCluster=[],bestCount=0;
  for(const r of good){
    const cluster=good.filter(g=>Math.abs(g.d-r.d)<0.1);
    if(cluster.length>bestCount){bestCount=cluster.length;bestCluster=cluster}}

  if(bestCluster.length<2)return null;

  // Average the cluster
  let avg=0;for(const r of bestCluster)avg+=r.d;avg/=bestCluster.length;

  // Step 5: If offset is very small (< 30ms), recordings are likely from same device
  // RØDE Reporter records both tracks simultaneously — offset should be ~0
  if(Math.abs(avg)<0.03)return 0;

  // Step 6: Fine-tune at sample level using raw waveform near the found offset
  // This gives sub-frame precision
  const coarseOffset=Math.round(avg*sr);
  const searchRange=Math.round(0.05*sr); // ±50ms fine search
  const fineLen=Math.min(Math.round(5*sr),spk[0].n-Math.abs(coarseOffset)-searchRange,spk[1].n-Math.abs(coarseOffset)-searchRange);
  if(fineLen>sr){ // only if we have at least 1 second
    let bestCorr=-Infinity,bestFine=coarseOffset;
    for(let d=coarseOffset-searchRange;d<=coarseOffset+searchRange;d++){
      let corr=0;const o0=d>0?0:-d, o1=d>0?d:0;
      const count=Math.min(fineLen,spk[0].n-o0,spk[1].n-o1);
      if(count<sr)continue;
      // Sample every 6th sample for speed (at 48kHz this is 8kHz effective)
      for(let i=0;i<count;i+=6)corr+=spk[0].x[o0+i]*spk[1].x[o1+i];
      if(corr>bestCorr){bestCorr=corr;bestFine=d}}
    return bestFine/sr}

  return avg}
const pct=(a,p)=>{const s=Float32Array.from(a).sort();return s[Math.floor(p*(s.length-1))]};
function levels(x){const h=Math.round(FR*rules.rate),n=Math.floor(x.length/h),db=new Float32Array(n),pk=new Float32Array(n);let clip=0;
  for(let i=0;i<n;i++){let e=0,m=0;for(let k=i*h;k<(i+1)*h;k++){const v=x[k];e+=v*v;const a=Math.abs(v);if(a>m)m=a;if(a>=.999)clip++}db[i]=10*Math.log10(e/h+1e-12);pk[i]=m}
  const floor=pct(db,.1),loud=pct(db,.95);return{db,pk,clip,floor,loud,thr:floor+.3*(loud-floor)}}

/* ====== UPLOAD PAGE ====== */
function initUpload(){
  resetAudio();uploadedFileIds={};currentConvId=null;
  meta={conv:{language:userLanguage,dialect:'',id:'',topic:'',date:new Date().toISOString().slice(0,10),format:FORMATS[0],annotator:currentUser.userId},spk:[{country:'India'},{country:'India'}],ok:{}};
  updateUploadSteps(0);
  $('#ruleText').textContent=`Accepted: ${rules.rate/1000} kHz, ${rules.bits}-bit, ${rules.channels===1?'mono':rules.channels+' ch'} WAV, ${rules.minDur/60}-${rules.maxDur/60} min`;
  $('#report').innerHTML='';$('#syncCard').style.display='none';$('#detailsCard').style.display='none';$('#uploadActions').style.display='none';$('#uploadMsg').textContent='';
  buildConvForm();buildSpkForms();
}

function updateUploadSteps(step){
  const steps=$$('#uploadSteps .step-item');
  steps.forEach((s,i)=>{s.classList.remove('active','done');if(i<step)s.classList.add('done');if(i===step)s.classList.add('active')})}

function buildConvForm(){
  const box=$('#convForm');box.innerHTML='';const c=meta.conv;
  if(currentUser.role==='admin'||!userLanguage){
    formField(box,c,'language','Language *',Object.keys(LANGS));
  }else{
    // Non-admin: language is fixed
    c.language=userLanguage;
    const wrap=el('div');wrap.append(el('label',{textContent:'Language'}));
    wrap.append(el('input',{value:userLanguage,disabled:true}));box.append(wrap);
  }
  formField(box,c,'dialect','Dialect / Region (optional)');
  formField(box,c,'id','Conversation ID * (e.g. HI-CONV-001)');
  formField(box,c,'topic','Topic * (write the subject of conversation)');
  formField(box,c,'date','Recording Date',null,'date');
  c.format=FORMATS[2]; // Always Paired (both spoken + normalised) as per client SOP
}
function buildSpkForms(){
  for(const k of [0,1]){const box=$('#spkForm'+k);box.innerHTML='';const s=meta.spk[k];
    formField(box,s,'userId','Speaker ID * (do not use real name)');
    formField(box,s,'age','Age *');
    formField(box,s,'gender','Gender *',['Male','Female','Other']);
    formField(box,s,'native','Mother Tongue *',Object.keys(LANGS));
    formField(box,s,'state','State *');
    formField(box,s,'country','Country *')}}
function formField(box,obj,key,label,opts,type){
  const wrap=el('div');const lab=el('label',{textContent:label});let inp;
  if(opts){inp=el('select',{},el('option',{value:'',textContent:'-- Select --'}),...opts.map(o=>el('option',{value:o,textContent:o})))}
  else inp=el('input',{type:type||'text'});
  inp.value=obj[key]||'';inp.oninput=()=>{obj[key]=inp.value;saveLocal()};
  wrap.append(lab,inp);box.append(wrap)}

/* ====== AUDIO LOAD ====== */
async function loadAudio(k,file){
  if(!file)return;spk[k]=null;resetAudio();
  const box=$('#report');const id='rep'+k;const old=document.getElementById(id);if(old)old.remove();
  const r=el('div',{id});r.append(el('b',{textContent:`Speaker ${k+1}: ${file.name}`}));box.append(r);
  const line=(t,c)=>r.append(el('div',{className:c,style:'font-size:13px;margin:2px 0',textContent:t}));
  if(!/\.wav$/i.test(file.name)){line('✗ Only .wav files are accepted. This file is: '+file.name.split('.').pop(),'bad');return}
  try{const w=await readWav(file),err=formatErrors(w);
    if(err.length){err.forEach(e=>line('✗ '+e,'bad'));line('File rejected. Record again in correct format.','bad');return}
    w.x=toFloat(w);w.lv=levels(w.x);spk[k]=w;
    line(`✓ ${w.rate} Hz / ${w.bits}-bit / ${T(w.n/w.rate)}`,'ok');
    if(w.lv.clip>50)line('⚠ Audio is clipping — check microphone level','warn');
    if(w.lv.floor>-35||w.lv.loud-w.lv.floor<15)line('⚠ High background noise detected','warn');
    if(w.rate>=44100&&highBand(w.x,w.rate)<-70)line('⚠ Looks upsampled — record natively at 48kHz','warn');
  }catch(e){line('✗ '+e.message,'bad')}
  if(spk[0]&&spk[1])onBothLoaded()}
$('#f0').onchange=e=>loadAudio(0,e.target.files[0]);
$('#f1').onchange=e=>loadAudio(1,e.target.files[0]);

function resetAudio(){segs=[];total=0;au.pause();au.removeAttribute('src');Object.values(urls).forEach(URL.revokeObjectURL);urls={}}
function onBothLoaded(){
  updateUploadSteps(1);
  $('#syncCard').style.display='';$('#detailsCard').style.display='';$('#uploadActions').style.display='';
  const d=findOffset();
  if(d===null){
    $('#syncMsg').className='warn';
    $('#syncMsg').textContent='Auto align failed. Listen and set offset manually, or leave at 0 if both recordings started together (e.g. RØDE Reporter).';
  }else if(d===0||Math.abs(d)<0.03){
    $('#syncMsg').className='ok';
    $('#syncMsg').textContent='✓ Recordings are already in sync (same device / RØDE Reporter). No offset needed.';
  }else{
    $('#syncMsg').className='ok';
    $('#syncMsg').textContent='✓ Speaker 2 starts '+d.toFixed(3)+' seconds '+(d>0?'later':'earlier')+'. Auto-aligned. If it sounds wrong, adjust manually.';
  }
  $('#offset').value=d===null?0:(d||0).toFixed(3);applyOffset();
  updateUploadSteps(2);}

function applyOffset(keep){
  const d=Math.round((+$('#offset').value||0)*rules.rate);pad=d>0?[0,d]:[-d,0];
  total=Math.max(spk[0].n+pad[0],spk[1].n+pad[1])/rules.rate;
  const h=Math.round(FR*rules.rate),n=Math.floor(total/FR);quiet=new Uint8Array(n);
  for(const k of [0,1]){voiced[k]=new Uint8Array(n);peaks[k]=new Float32Array(n);const o=Math.round(pad[k]/h),l=spk[k].lv;
    for(let i=0;i<l.db.length&&i+o<n;i++){voiced[k][i+o]=l.db[i]>l.thr;peaks[k][i+o]=l.pk[i]}}
  for(let i=0;i<n;i++)quiet[i]=!voiced[0][i]&&!voiced[1][i];
  Object.values(urls).forEach(URL.revokeObjectURL);urls={};setSrc($('#srcSelect').value);
  computeEnergy();
  if(!keep)autoCut()}
$('#autoSync').onclick=()=>{if(confirm('Auto align will rebuild all cuts and clear your text. Continue?')){
  const d=findOffset();
  if(d===null){$('#syncMsg').className='warn';$('#syncMsg').textContent='Auto align failed. Set offset manually.'}
  else if(Math.abs(d)<0.03){$('#syncMsg').className='ok';$('#syncMsg').textContent='✓ Already in sync — no offset needed.'}
  else{$('#syncMsg').className='ok';$('#syncMsg').textContent='✓ Speaker 2 is '+d.toFixed(3)+' sec '+(d>0?'late':'early')+'. Applied.'}
  $('#offset').value=(d||0).toFixed(3);applyOffset()}};
$('#applyOff').onclick=()=>{if(confirm('This will rebuild all cuts. Continue?'))applyOffset()};

/* ====== UPLOAD TO DRIVE ====== */
const b64=u=>new Promise(r=>{const f=new FileReader();f.onload=()=>r(f.result.split(',')[1]);f.readAsDataURL(new Blob([u]))});
const CHUNK=4*1024*1024;

$('#uploadDriveBtn').onclick=async()=>{
  const c=meta.conv;
  if(!c.language){$('#uploadMsg').textContent='Please select a language';$('#uploadMsg').className='bad';return}
  if(!c.id||!/^[\w-]{1,60}$/.test(c.id)){$('#uploadMsg').textContent='Enter a Conversation ID (letters, numbers, dashes only)';$('#uploadMsg').className='bad';return}
  if(!spk[0]||!spk[1]){$('#uploadMsg').textContent='Load both audio files first';$('#uploadMsg').className='bad';return}
  updateUploadSteps(3);
  $('#uploadDriveBtn').disabled=true;$('#uploadProg').style.display='';$('#uploadMsg').className='';
  try{
    const files=[[c.id+'_spk1.wav',new Uint8Array(await spk[0].file.arrayBuffer())],[c.id+'_spk2.wav',new Uint8Array(await spk[1].file.arrayBuffer())]];
    const all=files.reduce((a,f)=>a+f[1].length,0);let done=0;
    for(const [name,data] of files){
      $('#uploadMsg').textContent='Uploading: '+name+' ...';
      const{id}=await api({action:'startUpload',userId:currentUser.userId,language:c.language,conv:c.id,name,size:data.length});
      let lastFileId='';
      for(let o=0;o<data.length;o+=CHUNK){
        const part=data.subarray(o,o+CHUNK);
        const r=await api({action:'chunk',id,offset:o,data:await b64(part)});
        if(r.fileId)lastFileId=r.fileId;done+=part.length;$('#uploadProg').value=done/all}
      if(name.includes('spk1'))uploadedFileIds.spk1=lastFileId;
      else uploadedFileIds.spk2=lastFileId}
    currentConvId=c.id;
    // Save conversation record
    await api({action:'saveConversation',userId:currentUser.userId,
      record:{conversation:c,speakers:meta.spk,durationSec:+total.toFixed(3),segments:[]},
      spk1FileId:uploadedFileIds.spk1,spk2FileId:uploadedFileIds.spk2,status:'Uploaded'});
    $('#uploadMsg').className='ok';$('#uploadMsg').textContent='✓ Upload complete! Opening annotation page...';
    // Show annotate nav
    $('#navAnnotate').style.display='';
    setTimeout(()=>openAnnotation(c.id),1500);
  }catch(e){$('#uploadMsg').className='bad';$('#uploadMsg').textContent='✗ '+e.message}
  $('#uploadDriveBtn').disabled=false};

/* ====== ANNOTATION WORKSPACE ====== */
async function openAnnotation(convId){
  currentConvId=convId;$('#navAnnotate').style.display='';navTo('annotate');
  $('#annotateTitle').textContent='Annotate: '+convId;$('#annotateStatus').textContent='Loading...';
  if(spk[0]&&spk[1]&&meta.conv.id===convId){
    $('#annotateStatus').textContent='Audio loaded. Start annotating below.';$('#annotateStatus').className='ok';
    setupAnnotateWorkspace();return}
  try{
    const r=await api({action:'getConversation',userId:currentUser.userId,convId});
    meta.conv={...r.conversation,id:convId,language:r.conversation.language};
    if(r.speakers&&r.speakers.length>=2){meta.spk=[r.speakers[0]||{},r.speakers[1]||{}]}
    if(r.hasAnnotation){
      const ann=await api({action:'getAnnotation',userId:currentUser.userId,convId});
      if(ann.annotation){
        if(ann.annotation.segments)segs=ann.annotation.segments.map(s=>({
          start:s.start,checked:true,
          spk:s.speakers?s.speakers.map(d=>({emo:d.emotion||'',text:d.text||'',norm:d.normalised||''})):[{emo:'',text:'',norm:''},{emo:'',text:'',norm:''}]
        }));
        if(ann.annotation.confirmations)meta.ok=ann.annotation.confirmations;
      }
    }
    $('#annotateStatus').innerHTML='<div class="guide-banner"><b>Load your audio files to begin</b><p style="margin:4px 0">Download the WAV files from Google Drive (links were shared when uploaded), then load them here.</p></div><div class="form-grid" style="margin-top:8px"><div><label>Speaker 1 WAV</label><input type="file" id="af0" accept=".wav"></div><div><label>Speaker 2 WAV</label><input type="file" id="af1" accept=".wav"></div></div>';
    const af0=$('#af0'),af1=$('#af1');
    if(af0)af0.onchange=e=>{loadAudioForAnnotate(0,e.target.files[0])};
    if(af1)af1.onchange=e=>{loadAudioForAnnotate(1,e.target.files[0])};
  }catch(e){$('#annotateStatus').textContent='Error: '+e.message;$('#annotateStatus').className='bad'}}

async function loadAudioForAnnotate(k,file){
  if(!file)return;
  if(!/\.wav$/i.test(file.name)){alert('Only .wav files are accepted. This file is: .'+file.name.split('.').pop());return}
  try{const w=await readWav(file),err=formatErrors(w);
    if(err.length){alert('File rejected: '+err.join(', '));return}
    w.x=toFloat(w);w.lv=levels(w.x);spk[k]=w;
    if(spk[0]&&spk[1]){
      applyOffset(segs.length>0);
      if(!segs.length)autoCut();
      $('#annotateStatus').textContent='✓ Audio loaded. Start annotating.';$('#annotateStatus').className='ok';
      setupAnnotateWorkspace()}}catch(e){alert(e.message)}}

function setupAnnotateWorkspace(){
  cur=0;buildConfirms();buildTagButtons();renderAnnotate();
  const status=meta.conv.status||'';
  if(status==='Approved'||status==='Submitted'){
    $('#submitAnnotation').disabled=true;$('#saveAnnotation').disabled=status==='Approved';
  }else{$('#submitAnnotation').disabled=false;$('#saveAnnotation').disabled=false}}

/* ====== WAVEFORM & PLAYBACK ====== */
function setSrc(v){if(!spk[0]||!spk[1])return;const t=au.currentTime,playing=!au.paused;
  if(!urls[v]){const n=Math.round(total*rules.rate),out=new Int16Array(n);
    if(v==='mix'){
      // Smart mix: scale both speakers to prevent clipping and overlap distortion
      // Find peak levels to normalize
      let peak0=0,peak1=0;
      for(let i=0;i<spk[0].x.length;i++){const a=Math.abs(spk[0].x[i]);if(a>peak0)peak0=a}
      for(let i=0;i<spk[1].x.length;i++){const a=Math.abs(spk[1].x[i]);if(a>peak1)peak1=a}
      // Scale factor: each speaker gets 0.65x to leave headroom for overlap
      const g0=peak0>0?0.65/peak0:0.65, g1=peak1>0?0.65/peak1:0.65;
      for(const k of [0,1]){
        const x=spk[k].x,o=pad[k],g=k?g1:g0;
        for(let i=0;i<x.length;i++){
          const s=out[i+o]+x[i]*g*32767;
          out[i+o]=s>32767?32767:s<-32768?-32768:Math.round(s)}}
    }else{
      // Single speaker — full volume
      const k=+v,x=spk[k].x,o=pad[k];
      for(let i=0;i<x.length;i++){out[i+o]=Math.round(x[i]*32767)}}
    urls[v]=URL.createObjectURL(new Blob([wavHeader(n*2,rules.rate,16,1),out],{type:'audio/wav'}))}
  au.src=urls[v];au.currentTime=t||0;au.playbackRate=+$('#rateSelect').value;if(playing)au.play()}
$('#srcSelect').onchange=e=>setSrc(e.target.value);
$('#rateSelect').onchange=e=>{au.playbackRate=+e.target.value};

function drawWave(){const c=$('#wave');if(!c||!c.clientWidth||!total)return;
  const W=c.width=c.clientWidth*2,H=c.height=280,g=c.getContext('2d');
  g.scale(2,2);const w=W/2,h=H/2,n=quiet.length;
  g.fillStyle='#0f172a';g.fillRect(0,0,w,h);
  // Draw quiet/silence regions as subtle highlight so user can see good cut zones
  for(let x=0;x<w;x++){
    let qCount=0,tCount=0;
    for(let i=Math.floor(x*n/w),e=Math.floor((x+1)*n/w);i<e;i++){if(quiet[i])qCount++;tCount++}
    if(tCount>0&&qCount/tCount>0.5){
      g.fillStyle='rgba(52,211,153,0.08)';g.fillRect(x,0,1,h)}} // subtle green tint for quiet zones
  // Draw waveforms
  for(const k of [0,1]){g.fillStyle=k?'#fb923c':'#60a5fa';const mid=h/4+k*h/2;
    let mx=0;for(let i=0;i<n;i++)if(peaks[k][i]>mx)mx=peaks[k][i];if(mx<.01)mx=1;
    for(let x=0;x<w;x++){let m=0;for(let i=Math.floor(x*n/w),e=Math.floor((x+1)*n/w);i<e;i++)if(peaks[k][i]>m)m=peaks[k][i];
      const s=m/mx;g.fillRect(x,mid-s*h/4,1,Math.max(1,s*h/2))}}
  // Draw cut lines — green for quiet cuts, yellow for speech cuts
  segs.forEach((s,i)=>{if(!i)return;g.fillStyle=inSpeech(i)?'#fbbf24':'#34d399';g.fillRect(s.start/total*w-1,0,3,h)});
  // Playhead
  g.fillStyle='#fff';g.fillRect(au.currentTime/total*w,0,2,h)}

let drag=-1;
function waveAt(e){const r=$('#wave').getBoundingClientRect();return Math.max(0,Math.min(1,(e.clientX-r.left)/r.width))*total}
$('#wave').onpointerdown=e=>{if(!total)return;const t=waveAt(e),tol=total*10/$('#wave').clientWidth;
  drag=segs.findIndex((s,i)=>i&&Math.abs(s.start-t)<tol);if(drag<0)au.currentTime=t;else $('#wave').setPointerCapture(e.pointerId);drawWave()};
$('#wave').onpointermove=e=>{if(drag<1)return;segs[drag].start=Math.max(segs[drag-1].start+1,Math.min(end(drag)-1,waveAt(e)));segs[drag].checked=false;drawWave()};
$('#wave').onpointerup=$('#wave').onpointercancel=()=>{if(drag>0){
  // Smart snap: when user releases drag, snap to nearest quiet point
  const t=segs[drag].start;
  const snapped=snapToQuiet(t,0.5); // ±0.5s snap radius
  segs[drag].start=Math.max(segs[drag-1].start+0.5,Math.min(end(drag)-0.5,snapped));
  drag=-1;saveLocal();renderAnnotate()}};

function tick(){if(stopAt!==null&&au.currentTime>=stopAt){au.pause();stopAt=null}
  $('#timeDisplay').textContent=`${T(au.currentTime)} / ${T(total)}`;
  if($('#pg-annotate').style.display!=='none')drawWave();if(!au.paused)requestAnimationFrame(tick)}
au.onplay=tick;au.onseeked=au.onpause=()=>{if(au.paused)tick()};

$('#playPause').onclick=()=>{stopAt=null;au.paused?au.play():au.pause()};
$('#backBtn').onclick=()=>{au.currentTime=Math.max(0,au.currentTime-2)};

/* ====== CUTS ====== */
const blank=start=>({start,checked:false,spk:[{emo:'',text:'',norm:''},{emo:'',text:'',norm:''}]});
// Legacy pauses function (kept for compatibility)
function pauses(a,b){const out=[];let s=-1;for(let i=Math.floor(a/FR);i<=Math.floor(b/FR);i++){
  if(i<Math.floor(b/FR)&&quiet[i]){if(s<0)s=i}else{if(s>=0&&i-s>=10)out.push([s,i]);s=-1}}return out}

function autoCut(){
  segs=[blank(0)];let s=0;
  while(total-s>=rules.maxSeg){
    const max=rules.maxSeg-1; // 39s
    // Strategy 1: Find best pause in ideal range (targetMin to maxSeg) = 30-40s
    let p=smartPauses(s+rules.targetMin,s+max,0.12);
    // Strategy 2: Try slightly earlier range (20s to targetMin) if nothing good found
    if(!p.length) p=smartPauses(s+20,s+rules.targetMin,0.12);
    // Strategy 3: Try even earlier (10s to 20s) — short segments but clean cuts
    if(!p.length) p=smartPauses(s+10,s+20,0.1);
    // Strategy 4: Relax pause requirements — look for ANY quiet moment in full range
    if(!p.length) p=smartPauses(s+5,s+max,0.08);

    if(p.length){
      // Pick the best-scored pause
      const best=p[0];
      // Cut at the quietest point within the pause, then snap to zero-crossing
      const cutTime=quietestPoint(best.start*FR,best.end*FR);
      s=snapToZeroCrossing(cutTime);
    }else{
      // No pause found at all — hard cut at max, but try to find quietest point
      const cutTime=quietestPoint(s+max-2,s+max);
      s=snapToZeroCrossing(cutTime);
    }
    segs.push(blank(s));
  }
  cur=0;saveLocal()}
const end=i=>i+1<segs.length?segs[i+1].start:total,len=i=>end(i)-segs[i].start;
const inSpeech=i=>{
  const f=Math.round(segs[i].start/FR);
  // Check a wider window (±5 frames = ±100ms) for more accurate speech detection
  let qCount=0;
  for(let j=Math.max(0,f-5);j<=Math.min(quiet.length-1,f+5);j++){if(quiet[j])qCount++}
  return qCount<7; // If less than 7 out of 11 frames are quiet, it's in speech
};
function addCut(t){if(!segs.length||segs.some(s=>Math.abs(s.start-t)<1)||t>total-1)return;segs.push(blank(t));segs.sort((a,b)=>a.start-b.start);saveLocal();renderAnnotate()}
function removeCut(i){if(i<1)return;const a=segs[i-1],b=segs[i];for(const k of [0,1]){for(const f of ['text','norm'])a.spk[k][f]=[a.spk[k][f],b.spk[k][f]].filter(Boolean).join(' ');a.spk[k].emo||=b.spk[k].emo}
  segs.splice(i,1);cur=Math.min(cur,segs.length-1);saveLocal();renderAnnotate()}
$('#autoCutBtn').onclick=()=>{if(spk[0]&&spk[1]&&confirm('Auto Cut will rebuild all segments and clear text. Continue?')){autoCut();renderAnnotate()}};
$('#cutHereBtn').onclick=()=>{
  // Smart cut: snap to nearest quiet point within ±0.5s of playhead
  const snapped=snapToQuiet(au.currentTime,0.5);
  addCut(snapped)};
$('#delCutBtn').onclick=()=>{let i=segs.length-1;while(i>0&&segs[i].start>au.currentTime)i--;removeCut(i)};

function playSeg(){if(!segs.length)return;if(!au.paused){au.pause();return}const s=segs[cur].start,e=end(cur);
  if(au.currentTime<s||au.currentTime>=e-.05)au.currentTime=s;stopAt=e;au.play()}
$('#segPlayBtn').onclick=playSeg;
$('#prevSeg').onclick=()=>goSeg(cur-1);$('#nextSeg').onclick=()=>goSeg(cur+1);
function goSeg(i){if(i<0||i>=segs.length)return;cur=i;au.pause();au.currentTime=segs[i].start;renderAnnotate()}

/* ====== ANNOTATION EDITORS ====== */
function renderAnnotate(){drawWave();renderCutList();renderSegBar();renderEditors();renderChecks()}

function renderSegBar(){
  const bar=$('#segBar');bar.innerHTML='';
  segs.forEach((s,i)=>{const b=el('button',{textContent:`${i+1} · ${len(i).toFixed(1)}s`,
    className:(len(i)>=rules.maxSeg?'over':segErrors(i).length?'':'done')+(i===cur?' on':'')});
    b.onclick=()=>goSeg(i);bar.append(b)});
  $('#segInfo').textContent=segs.length?`Segment ${cur+1}/${segs.length}: ${T(segs[cur].start)} – ${T(end(cur))}`:''}

function renderCutList(){
  const box=$('#cutList');box.innerHTML='';
  segs.forEach((s,i)=>{if(!i)return;
    const row=el('div',{className:'cut-row'});
    row.append(el('span',{className:'cut-label '+(len(i)>=rules.maxSeg?'bad':''),textContent:`Cut ${i}: ${T(s.start)} (${len(i).toFixed(1)}s)`}));
    const pb=el('button',{className:'btn',textContent:'▶ Listen',style:'font-size:11px;padding:3px 6px'});pb.onclick=()=>{au.currentTime=Math.max(0,s.start-2);stopAt=s.start+2;au.play()};row.append(pb);
    if(inSpeech(i)){const c=el('input',{type:'checkbox',checked:s.checked});c.onchange=()=>{s.checked=c.checked;saveLocal();renderAnnotate()};
      row.append(el('label',{style:'display:flex;gap:4px;align-items:center;font-size:11px;color:var(--y)'},c,'I checked — no word is cut'))}
    const x=el('button',{className:'btn',textContent:'✕',style:'font-size:11px;padding:3px 6px'});x.onclick=()=>removeCut(i);row.append(x);
    box.append(row)})}

function renderEditors(){
  const box=$('#editors');box.innerHTML='';focusBox=null;if(!segs.length)return;
  const s=segs[cur];
  for(const k of [0,1]){const d=s.spk[k];
    const a=Math.floor(s.start/FR),b=Math.floor(end(cur)/FR);let v=0;for(let i=a;i<b;i++)v+=voiced[k][i]||0;
    const speaks=v*FR>.4;
    const card=el('div',{className:'card'});
    card.append(el('h3',{textContent:`Speaker ${k+1}`+(speaks?'':' (may not speak in this segment)')}));
    // Emotion chips
    const chips=el('div',{className:'chips',style:'margin-bottom:8px'});
    EMO.forEach((m,n)=>{const c=el('button',{textContent:m,title:`Alt+${n+1}`,className:d.emo===m?'on':''});
      c.onclick=()=>{d.emo=d.emo===m?'':m;[...chips.children].forEach(x=>x.className=x.textContent===d.emo?'on':'');saveLocal();renderSegBar()};chips.append(c)});
    card.append(chips);
    // Transcript
    const t=el('textarea',{className:'transcript',dir:'auto',placeholder:'Write exactly as spoken (include fillers, [laugh], [pause] etc.)',value:d.text||'',spellcheck:false});
    t.dataset.k=k;t.oninput=()=>{d.text=t.value;saveLocal();renderSegBar()};t.onfocus=()=>{focusBox=t};card.append(t)
    box.append(card)}}

function insertTag(tag){const t=focusBox;if(!t){alert('Place your cursor in a text box first');return}
  const a=t.selectionStart,pre=t.value.slice(0,a),ins=(pre&&!pre.endsWith(' ')?' ':'')+`[${tag}] `;
  t.setRangeText(ins,a,t.selectionEnd,'end');t.dispatchEvent(new Event('input'));t.focus()}

function buildTagButtons(){
  const pb=$('#ptagBtns'),ab=$('#atagBtns');pb.innerHTML='';ab.innerHTML='';
  PTAGS.forEach(t=>{const b=el('button',{textContent:`[${t}]`});b.onpointerdown=e=>e.preventDefault();b.onclick=()=>insertTag(t);pb.append(b)});
  ATAGS.forEach(t=>{const b=el('button',{textContent:`[${t}]`});b.onpointerdown=e=>e.preventDefault();b.onclick=()=>insertTag(t);ab.append(b)})}

/* ====== CONFIRMATIONS & CHECKS ====== */
function buildConfirms(){
  const box=$('#confirms');box.innerHTML='';
  for(const [k,t] of Object.entries({
    natural:'Conversation is natural — not read from a script',
    codeswitch:'Code-switching is present (languages are mixed naturally)',
    prosody:'Natural pitch and rhythm in speech',
    nopii:'No personal info (names, phone numbers, addresses, health details)',
    bleed:'No cross-channel bleed (other speaker not heard in this file)',
    quality:'No clipping, dropouts, heavy noise, or echo'
  })){
    const inp=el('input',{type:'checkbox',checked:!!meta.ok[k]});
    inp.onchange=()=>{meta.ok[k]=inp.checked;saveLocal();renderChecks()};
    box.append(el('label',{style:'display:flex;gap:8px;align-items:center;margin:6px 0;font-size:13px'},inp,t))}}

const strip=t=>t.replace(/\[[a-z_]+\]/g,'').trim();
function segErrors(i){const e=[],s=segs[i];let any=false;
  for(const k of [0,1]){const d=s.spk[k],has=d.text?.trim();if(has){any=true;
    if(!d.emo)e.push(`Speaker ${k+1}: emotion not selected`);
    const bad=(d.text||'').match(/\[[^\]]*\]/g)?.filter(x=>![...PTAGS,...ATAGS].includes(x.slice(1,-1)));
    if(bad?.length)e.push(`Invalid tag ${bad[0]}`)}}
  if(!any)e.push('Transcript is empty');return e}

function problems(){const p=[],c=meta.conv;if(!spk[0]||!spk[1])return['Load both audio files first'];
  for(const [k,n] of Object.entries({language:'Language',id:'Conversation ID',topic:'Topic'}))if(!c[k])p.push(n+' is required');
  meta.spk.forEach((s,k)=>{for(const f of ['userId','age','gender','native','state','country'])if(!s[f])p.push(`Speaker ${k+1}: ${f} is required`)});
  segs.forEach((s,i)=>{if(len(i)>=rules.maxSeg)p.push(`Segment ${i+1} is over ${rules.maxSeg} seconds`);
    if(i&&inSpeech(i)&&!s.checked)p.push(`Cut ${i} is in speech — listen and tick the box`);
    segErrors(i).forEach(e=>p.push(`Seg ${i+1}: ${e}`));
    if(s.spk.some(d=>/\d{6,}/.test(d.text||'')))p.push(`Seg ${i+1}: long number detected (possible PII)`)});
  if(Object.values(meta.ok).filter(Boolean).length<6)p.push('Tick all boxes in Quality Checklist');return p}

function renderChecks(){const p=problems();
  $('#checks').innerHTML='';
  if(p.length){p.slice(0,40).forEach(t=>$('#checks').append(el('div',{className:'bad',style:'font-size:13px;margin:2px 0',textContent:'✗ '+t})))}
  else{$('#checks').append(el('div',{className:'ok',textContent:'✓ All checks passed. You can submit.'}))}
  $('#submitAnnotation').disabled=!!p.length||!API_URL}

/* ====== SAVE & SUBMIT ====== */
function buildRecord(){const c=meta.conv;return{conversation:{...c,languageCode:LANGS[c.language]},speakers:meta.spk,
  speaker2StartOffsetSec:(pad[1]-pad[0])/rules.rate,sampleRate:rules.rate,bitDepth:rules.bits,durationSec:+total.toFixed(3),confirmations:meta.ok,
  segments:segs.map((s,i)=>({segment:i+1,start:+s.start.toFixed(3),end:+end(i).toFixed(3),
    speakers:s.spk.map((d,k)=>({speaker:k+1,emotion:d.emo,text:(d.text||'').trim(),...((d.norm||'').trim()?{normalised:(d.norm||'').trim()}:{})})).filter(d=>d.text)}))}}

function buildCsv(r){const q=v=>{let s=String(v??'');if(/^[=+\-@]/.test(s))s="'"+s;return`"${s.replace(/"/g,'""')}"`};
  const rows=[['segment','start','end','speaker','emotion','text','normalised']];
  r.segments.forEach(s=>s.speakers.forEach(d=>rows.push([s.segment,s.start,s.end,d.speaker,d.emotion,d.text,d.normalised])));
  return'\ufeff'+rows.map(x=>x.map(q).join(',')).join('\n')}

function saveLocal(){if(!currentConvId||!segs.length)return;
  try{localStorage.setItem('aap:'+currentConvId,JSON.stringify({meta,segs,offset:$('#offset')?.value}))}catch(e){}}
function restoreLocal(convId){try{const s=JSON.parse(localStorage.getItem('aap:'+convId));if(!s)return false;
  meta=s.meta;segs=s.segs;return true}catch(e){return false}}

$('#saveAnnotation').onclick=async()=>{
  if(!currentConvId){alert('No conversation is open');return}
  $('#saveAnnotation').disabled=true;$('#annotateStatus').textContent='Saving...';$('#annotateStatus').className='';
  try{const r=buildRecord(),csv=buildCsv(r);
    await api({action:'saveConversation',userId:currentUser.userId,
      record:r,annotationJson:JSON.stringify(r,null,2),transcriptCsv:csv,status:'In Progress'});
    $('#annotateStatus').textContent='✓ Draft saved!';$('#annotateStatus').className='ok';
  }catch(e){$('#annotateStatus').textContent='Save failed: '+e.message;$('#annotateStatus').className='bad'}
  $('#saveAnnotation').disabled=false};

$('#submitAnnotation').onclick=async()=>{
  if(problems().length){alert('Fix all issues first');return}
  if(!confirm('Submit for review? You will not be able to edit until the reviewer sends it back.'))return;
  $('#submitAnnotation').disabled=true;$('#annotateStatus').textContent='Submitting...';
  try{const r=buildRecord(),csv=buildCsv(r);
    await api({action:'saveConversation',userId:currentUser.userId,
      record:r,annotationJson:JSON.stringify(r,null,2),transcriptCsv:csv,status:'Submitted'});
    await api({action:'submitForReview',userId:currentUser.userId,convId:currentConvId});
    $('#annotateStatus').textContent='✓ Submitted! A reviewer will check it.';$('#annotateStatus').className='ok';
  }catch(e){$('#annotateStatus').textContent='Submit failed: '+e.message;$('#annotateStatus').className='bad'}};

/* ====== DATA PREVIEW ====== */
$('#previewDataBtn').onclick=()=>{
  if(!currentConvId||!segs.length){alert('No annotation data to preview');return}
  const r=buildRecord();
  const c=r.conversation;
  // Build preview table
  let html='<div style="margin-bottom:12px"><b>Conversation:</b> '+esc(c.id)+' &nbsp;|&nbsp; <b>Language:</b> '+esc(c.language)+' &nbsp;|&nbsp; <b>Duration:</b> '+(r.durationSec?T(r.durationSec):'-')+' &nbsp;|&nbsp; <b>Segments:</b> '+r.segments.length+'</div>';
  html+='<div style="margin-bottom:8px"><b>Speakers:</b></div><table style="width:100%;font-size:13px;border-collapse:collapse;margin-bottom:16px"><tr style="background:var(--bg)"><th style="padding:6px 8px;text-align:left;border:1px solid var(--border)">Speaker</th><th style="padding:6px 8px;text-align:left;border:1px solid var(--border)">ID</th><th style="padding:6px 8px;text-align:left;border:1px solid var(--border)">Age</th><th style="padding:6px 8px;text-align:left;border:1px solid var(--border)">Gender</th><th style="padding:6px 8px;text-align:left;border:1px solid var(--border)">Native Lang</th></tr>';
  (r.speakers||[]).forEach((s,i)=>{
    html+='<tr><td style="padding:6px 8px;border:1px solid var(--border)">Speaker '+(i+1)+'</td><td style="padding:6px 8px;border:1px solid var(--border)">'+esc(s.userId||'-')+'</td><td style="padding:6px 8px;border:1px solid var(--border)">'+esc(s.age||'-')+'</td><td style="padding:6px 8px;border:1px solid var(--border)">'+esc(s.gender||'-')+'</td><td style="padding:6px 8px;border:1px solid var(--border)">'+esc(s.native||'-')+'</td></tr>';
  });
  html+='</table>';
  // Segments table (the main client data)
  html+='<div style="margin-bottom:8px"><b>Segment-wise Annotation Data (Client Format):</b></div>';
  html+='<table style="width:100%;font-size:12px;border-collapse:collapse"><tr style="background:var(--bg)">';
  ['Seg #','Start','End','Duration','Speaker','Emotion','Transcript'].forEach(h=>{
    html+='<th style="padding:6px 8px;text-align:left;border:1px solid var(--border);white-space:nowrap">'+h+'</th>'});
  html+='</tr>';
  let rowCount=0;
  r.segments.forEach(seg=>{
    seg.speakers.forEach(sp=>{
      rowCount++;
      const dur=(seg.end-seg.start).toFixed(1);
      const bg=rowCount%2===0?'background:#f9fafb':'';
      html+='<tr style="'+bg+'">';
      html+='<td style="padding:6px 8px;border:1px solid var(--border)">'+seg.segment+'</td>';
      html+='<td style="padding:6px 8px;border:1px solid var(--border)">'+T(seg.start)+'</td>';
      html+='<td style="padding:6px 8px;border:1px solid var(--border)">'+T(seg.end)+'</td>';
      html+='<td style="padding:6px 8px;border:1px solid var(--border)">'+dur+'s</td>';
      html+='<td style="padding:6px 8px;border:1px solid var(--border)">Speaker '+sp.speaker+'</td>';
      html+='<td style="padding:6px 8px;border:1px solid var(--border)">'+(sp.emotion?'<span style="background:#dbeafe;padding:2px 6px;border-radius:4px;font-size:11px">'+esc(sp.emotion)+'</span>':'<span style="color:#ef4444">missing</span>')+'</td>';
      html+='<td style="padding:6px 8px;border:1px solid var(--border);direction:auto;max-width:300px;word-break:break-word">'+esc(sp.text||'(empty)')+'</td>';
      html+='</tr>'})});
  html+='</table>';
  html+='<div style="margin-top:8px;font-size:12px;color:var(--t3)">Total rows: '+rowCount+' ('+r.segments.length+' segments × speakers with text)</div>';
  // Check for issues
  const issues=[];
  r.segments.forEach(seg=>{
    if(seg.end-seg.start>40)issues.push('Segment '+seg.segment+': duration '+(seg.end-seg.start).toFixed(1)+'s exceeds 40s limit');
    seg.speakers.forEach(sp=>{
      if(!sp.emotion)issues.push('Segment '+seg.segment+' Speaker '+sp.speaker+': emotion not selected');
      if(!sp.text||!sp.text.trim())issues.push('Segment '+seg.segment+' Speaker '+sp.speaker+': transcript is empty')})});
  if(issues.length){
    html+='<div style="margin-top:12px;padding:10px;background:#fef2f2;border:1px solid #fecaca;border-radius:8px"><b style="color:#dc2626">Issues found ('+issues.length+'):</b><ul style="margin:4px 0 0;padding-left:20px;font-size:12px;color:#991b1b">';
    issues.forEach(x=>html+='<li>'+esc(x)+'</li>');html+='</ul></div>'}
  $('#previewContent').innerHTML=html;
  $('#previewModal').style.display='block';
};

$('#previewDownloadCsv').onclick=()=>{
  if(!currentConvId||!segs.length)return;
  const r=buildRecord();
  // Build Excel from preview data
  const headers=['Segment #','Start','End','Duration','Speaker','Emotion','Transcript'];
  const rows=[headers];
  r.segments.forEach(seg=>{
    seg.speakers.forEach(sp=>{
      rows.push([seg.segment,T(seg.start),T(seg.end),(seg.end-seg.start).toFixed(1)+'s','Speaker '+sp.speaker,sp.emotion||'',sp.text||''])})});
  const wb=XLSX.utils.book_new();
  const ws=XLSX.utils.aoa_to_sheet(rows);
  const colW=headers.map((_,i)=>{let max=0;rows.forEach(r=>{const v=String(r[i]??'');if(v.length>max)max=v.length});return{wch:Math.min(max+2,50)}});
  ws['!cols']=colW;
  XLSX.utils.book_append_sheet(wb,ws,'Preview Data');
  XLSX.writeFile(wb,currentConvId+'_preview.xlsx')};

/* ====== REVIEW ====== */
async function openReview(convId){
  navTo('review');$('#reviewTitle').textContent='Review: '+convId;
  const box=$('#reviewContent');box.innerHTML='<div class="empty">Loading...</div>';
  try{
    const r=await api({action:'getConversation',userId:currentUser.userId,convId});
    const c=r.conversation;let ann=null;
    if(r.hasAnnotation){const a=await api({action:'getAnnotation',userId:currentUser.userId,convId});ann=a.annotation}
    box.innerHTML='';
    // Conversation info
    const info=el('div',{className:'card'});
    info.innerHTML=`<h2>Conversation Details</h2>
      <div class="table-wrap"><table><tr><td><b>Language</b></td><td>${esc(c.language)}</td><td><b>Topic</b></td><td>${esc(c.topic)}</td></tr>
      <tr><td><b>Annotator</b></td><td>${esc(c.annotatorId)}</td><td><b>Duration</b></td><td>${c.duration?T(c.duration):'-'}</td></tr>
      <tr><td><b>Segments</b></td><td>${c.segCount||'-'}</td><td><b>Status</b></td><td><span class="badge ${STATUS_CLASSES[c.status]||''}">${esc(c.status)}</span></td></tr></table></div>`;
    box.append(info);
    // Audio download links
    if(r.audioUrls){const au=el('div',{className:'card'});au.innerHTML=`<h2>Audio Files</h2><p style="font-size:13px;color:var(--t2)">Download and listen to verify:</p>`;
      if(r.audioUrls.spk1)au.append(el('a',{href:r.audioUrls.spk1,target:'_blank',className:'btn',style:'margin:4px',textContent:'Download Speaker 1'}));
      if(r.audioUrls.spk2)au.append(el('a',{href:r.audioUrls.spk2,target:'_blank',className:'btn',style:'margin:4px',textContent:'Download Speaker 2'}));
      au.append(el('div',{style:'margin-top:12px',innerHTML:'<p style="font-size:12px;color:var(--t3)">Or load files here to play in browser:</p><div class="form-grid"><div><label>Speaker 1</label><input type="file" id="rf0" accept=".wav"></div><div><label>Speaker 2</label><input type="file" id="rf1" accept=".wav"></div></div>'}));
      box.append(au);
      setTimeout(()=>{
        const rf0=$('#rf0'),rf1=$('#rf1');
        if(rf0)rf0.onchange=e=>loadAudioForAnnotate(0,e.target.files[0]);
        if(rf1)rf1.onchange=e=>loadAudioForAnnotate(1,e.target.files[0]);
      },100);
    }
    // Annotation data
    if(ann&&ann.segments){
      const segCard=el('div',{className:'card'});segCard.append(el('h2',{textContent:`Segments (${ann.segments.length})`}));
      ann.segments.forEach(seg=>{
        const row=el('div',{style:'border:1px solid var(--border);border-radius:8px;padding:12px;margin:8px 0'});
        row.append(el('div',{style:'font-size:12px;color:var(--t3)',textContent:`Segment ${seg.segment}: ${T(seg.start)} – ${T(seg.end)} (${(seg.end-seg.start).toFixed(1)}s)`}));
        (seg.speakers||[]).forEach(sp=>{
          const spDiv=el('div',{style:'margin:6px 0;padding:8px;background:#f8fafc;border-radius:6px'});
          spDiv.append(el('div',{style:'font-size:12px;font-weight:600',textContent:`Speaker ${sp.speaker} — ${sp.emotion||'no emotion'}`}));
          spDiv.append(el('div',{style:'font-size:14px;margin-top:4px;direction:auto',textContent:sp.text||'(empty)'}));
          if(sp.normalised)spDiv.append(el('div',{style:'font-size:13px;color:var(--t2);margin-top:2px',textContent:'Normalised: '+sp.normalised}));
          row.append(spDiv)});
        segCard.append(row)});
      box.append(segCard)}
    // Review actions
    if(['Submitted','Under Review'].includes(c.status)&&(currentUser.role==='reviewer'||currentUser.role==='admin')){
      const rbox=el('div',{className:'review-box'});
      rbox.append(el('h3',{textContent:'Your Review'}));
      const ta=el('textarea',{placeholder:'Write your comments here (required for rework)'});rbox.append(ta);
      const btns=el('div',{style:'display:flex;gap:8px;margin-top:8px;flex-wrap:wrap'});
      const appBtn=el('button',{className:'btn btn-g',textContent:'✓ Approve'});
      const rejBtn=el('button',{className:'btn btn-r',textContent:'✗ Send Back for Rework'});
      appBtn.onclick=async()=>{if(!confirm('Approve this annotation?'))return;
        try{await api({action:'reviewAction',userId:currentUser.userId,convId,reviewAction:'approve',comments:ta.value});
          alert('Approved!');loadConversations();navTo('conversations')}catch(e){alert(e.message)}};
      rejBtn.onclick=async()=>{if(!ta.value.trim()){alert('Please write what needs to be fixed');return}
        if(!confirm('Send back for rework?'))return;
        try{await api({action:'reviewAction',userId:currentUser.userId,convId,reviewAction:'rework',comments:ta.value});
          alert('Sent back for rework.');loadConversations();navTo('conversations')}catch(e){alert(e.message)}};
      btns.append(appBtn,rejBtn);rbox.append(btns);box.append(rbox)}
  }catch(e){box.innerHTML=`<div class="bad">${esc(e.message)}</div>`}}

/* ====== USERS PAGE ====== */
async function loadUsers(){
  try{const r=await api({action:'dashboard',userId:currentUser.userId});
    if(!r.users){$('#userTable tbody').innerHTML='<tr><td colspan=5>Admin access required</td></tr>';return}
    const tb=$('#userTable tbody');tb.innerHTML='';
    r.users.forEach(u=>{const tr=el('tr');tr.innerHTML=`<td>${esc(u.userId)}</td><td>${esc(u.name)}</td><td><span class="badge">${esc(u.role)}</span></td><td>${esc(u.languages)}</td><td>${esc(u.status)}</td>`;tb.append(tr)})}
  catch(e){}}
$('#addUserBtn').onclick=()=>{$('#addUserForm').style.display=$('#addUserForm').style.display==='none'?'':'none'};
$('#addUserSubmit').onclick=async()=>{
  try{await api({action:'addUser',admin:$('#addUserAdmin').value,userId:$('#newUserId').value,name:$('#newUserName').value,role:$('#newUserRole').value,languages:$('#newUserLangs').value});
    $('#addUserMsg').textContent='User added!';$('#addUserMsg').className='ok';loadUsers()}
  catch(e){$('#addUserMsg').textContent=e.message;$('#addUserMsg').className='bad'}};

/* ====== RULES PAGE ====== */
function initRules(){
  const box=$('#ruleForm');box.innerHTML='';
  for(const [k,n] of Object.entries(RULE_NAMES)){
    const wrap=el('div');wrap.append(el('label',{textContent:n}));
    const inp=el('input',{type:'number',value:rules[k]});inp.dataset.r=k;wrap.append(inp);box.append(wrap)}}
$('#saveRulesBtn').onclick=async()=>{
  const next={};$$('[data-r]').forEach(i=>next[i.dataset.r]=+i.value);
  try{const r=await api({action:'setRules',admin:$('#ruleAdmin').value,rules:next});
    rules=r.rules;$('#ruleMsg').textContent='✓ Rules saved!';$('#ruleMsg').className='ok'}
  catch(e){$('#ruleMsg').textContent=e.message;$('#ruleMsg').className='bad'}};

/* ====== SEGMENT WAV EXPORT ====== */
function segmentWav(k,s,e){const w=spk[k],B=w.channels*w.bits/8,a=Math.round(s*w.rate),b=Math.round(e*w.rate),out=new Uint8Array((b-a)*B);
  const from=Math.max(a,pad[k]),to=Math.min(b,pad[k]+w.n);if(to>from)out.set(w.bytes.subarray((from-pad[k])*B,(to-pad[k])*B),(from-a)*B);
  const h=wavHeader(out.length,w.rate,w.bits,w.channels),f=new Uint8Array(44+out.length);f.set(h);f.set(out,44);return f}

/* ====== KEYBOARD SHORTCUTS ====== */
document.onkeydown=e=>{
  if($('#pg-annotate').style.display==='none')return;
  const typing=/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);
  if(e.ctrlKey&&e.code==='Space'){e.preventDefault();playSeg()}
  else if(e.ctrlKey&&e.key==='ArrowLeft'){e.preventDefault();au.currentTime-=2}
  else if(e.altKey&&/^Digit[1-8]$/.test(e.code)&&focusBox){e.preventDefault();const k=+focusBox.dataset.k;$$('.chips')[k]?.children[+e.code.slice(5)-1]?.click()}
  else if(!typing&&e.key.toLowerCase()==='c')addCut(au.currentTime)};

onresize=()=>{if($('#pg-annotate').style.display!=='none')drawWave()};

/* ====== EXPORT DATA ====== */
function initExport(){
  const sel=$('#exportLang');
  if(sel.options.length<=1){
    sel.innerHTML='<option value="">All Languages</option>';
    Object.keys(LANGS).forEach(l=>sel.append(el('option',{value:l,textContent:l})));
  }
}

$('#exportExcelBtn').onclick=async()=>{
  const code=$('#exportAdmin').value.trim();
  if(!code){$('#exportMsg').textContent='Enter admin code';$('#exportMsg').className='bad';return}
  $('#exportExcelBtn').disabled=true;$('#exportMsg').textContent='Loading data...';$('#exportMsg').className='';
  try{
    const r=await api({action:'exportData',admin:code,language:$('#exportLang').value,statusFilter:$('#exportStatus').value});
    if(!r.rows||!r.rows.length){$('#exportMsg').textContent='No data found for the selected filters.';$('#exportMsg').className='warn';$('#exportExcelBtn').disabled=false;return}

    const wb=XLSX.utils.book_new();

    // ---- 1) SUMMARY SHEET ----
    // Group by language
    const byLang={};
    r.rows.forEach(row=>{
      const lang=row.language||'Unknown';
      if(!byLang[lang])byLang[lang]={convIds:new Set(),segments:0,approved:0,submitted:0,inProgress:0,uploaded:0,rework:0,rows:[]};
      const g=byLang[lang];
      g.convIds.add(row.convId);
      if(row.segment)g.segments++;
      g.rows.push(row);
      const st=(row.status||'').toLowerCase();
      if(st==='approved')g.approved++;
      else if(st==='submitted')g.submitted++;
      else if(st==='in progress')g.inProgress++;
      else if(st==='uploaded')g.uploaded++;
      else if(st==='rework')g.rework++;
    });

    const sumData=[
      ['Conversational Audio Collection — Export Report'],
      ['Generated on: '+new Date().toLocaleString()],
      [],
      ['Language','Total Conversations','Total Segments','Uploaded','In Progress','Submitted','Approved','Rework']
    ];
    let totalConv=0,totalSeg=0;
    Object.keys(byLang).sort().forEach(lang=>{
      const g=byLang[lang];
      const convCount=g.convIds.size;
      totalConv+=convCount;totalSeg+=g.segments;
      sumData.push([lang,convCount,g.segments,g.uploaded,g.inProgress,g.submitted,g.approved,g.rework]);
    });
    sumData.push([]);
    sumData.push(['TOTAL',totalConv,totalSeg]);

    const sumWs=XLSX.utils.aoa_to_sheet(sumData);
    sumWs['!cols']=[{wch:20},{wch:20},{wch:16},{wch:12},{wch:14},{wch:12},{wch:12},{wch:12}];
    // Merge title row
    sumWs['!merges']=[{s:{r:0,c:0},e:{r:0,c:7}},{s:{r:1,c:0},e:{r:1,c:7}}];
    XLSX.utils.book_append_sheet(wb,sumWs,'Summary');

    // ---- 2) CONVERSATION-WISE SHEET (all data) ----
    const convHeaders=['Conversation ID','Language','Dialect','Topic','Status','Annotator','Reviewer',
      'Upload Date','Total Duration (sec)','Total Segments',
      'Audio Speaker 1 Link','Audio Speaker 2 Link','Annotation File Link','Transcript File Link'];
    const convKeys=['convId','language','dialect','topic','status','annotatorId','reviewerId',
      'uploadDate','duration','segCount',
      'audioSpk1','audioSpk2','annotationFile','transcriptFile'];
    // Unique conversations
    const seenConv=new Set();const convRows=[];
    r.rows.forEach(row=>{
      if(!seenConv.has(row.convId)){seenConv.add(row.convId);convRows.push(row)}
    });
    const convData=[convHeaders];
    convRows.forEach(row=>{convData.push(convKeys.map(k=>{
      const v=row[k]??'';
      if(k==='uploadDate'&&v)return String(v).slice(0,10);
      return v;
    }))});
    const convWs=XLSX.utils.aoa_to_sheet(convData);
    convWs['!cols']=convHeaders.map((h,i)=>{
      let max=h.length;convRows.forEach(row=>{const v=String(row[convKeys[i]]??'');if(v.length>max)max=v.length});
      return{wch:Math.min(max+2,45)}});
    XLSX.utils.book_append_sheet(wb,convWs,'All Conversations');

    // ---- 3) SEGMENT-WISE SHEET (the main client data) ----
    const segHeaders=['Conversation ID','Language','Dialect','Segment #','Start Time','End Time','Duration (sec)',
      'Speaker','Emotion Tag','Transcript (Spoken)',
      'Speaker ID','Age','Gender','Native Language','State','Country',
      'Status','Topic',
      'Full Audio Speaker 1','Full Audio Speaker 2','Annotation JSON','Transcript CSV'];
    const segData=[segHeaders];
    r.rows.forEach(row=>{
      if(!row.segment&&row.segment!==0)return; // skip rows without segment data
      const start=row.segStart??'';
      const end=row.segEnd??'';
      const dur=(typeof start==='number'&&typeof end==='number')?(end-start).toFixed(1):'';
      segData.push([
        row.convId,row.language,row.dialect||'',row.segment,
        typeof start==='number'?T(start):start,
        typeof end==='number'?T(end):end,
        dur,
        row.speaker?'Speaker '+row.speaker:'',
        row.emotion||'',
        row.transcript||'',
        row.spkUserId||'',row.spkAge||'',row.spkGender||'',row.spkNativeLang||'',
        row.spkState||'',row.spkCountry||'',
        row.status||'',row.topic||'',
        row.audioSpk1||'',row.audioSpk2||'',
        row.annotationFile||'',row.transcriptFile||''
      ]);
    });
    const segWs=XLSX.utils.aoa_to_sheet(segData);
    segWs['!cols']=[{wch:18},{wch:12},{wch:12},{wch:10},{wch:10},{wch:10},{wch:12},
      {wch:12},{wch:14},{wch:50},
      {wch:14},{wch:6},{wch:8},{wch:16},{wch:14},{wch:10},
      {wch:12},{wch:16},
      {wch:45},{wch:45},{wch:45},{wch:45}];
    XLSX.utils.book_append_sheet(wb,segWs,'Segment Data');

    // ---- 4) PER-LANGUAGE SHEETS ----
    Object.keys(byLang).sort().forEach(lang=>{
      const g=byLang[lang];
      const sheetName=lang.length>28?lang.slice(0,28):lang;
      const langData=[
        [lang+' — Annotation Data'],
        ['Conversations: '+g.convIds.size,'Segments: '+g.segments],
        [],
        ['Conv ID','Dialect','Segment #','Start','End','Duration','Speaker','Emotion','Transcript',
         'Speaker ID','Age','Gender','Native Language','State','Country','Topic','Status',
         'Audio Speaker 1','Audio Speaker 2']
      ];
      g.rows.forEach(row=>{
        const start=row.segStart??'';const end=row.segEnd??'';
        const dur=(typeof start==='number'&&typeof end==='number')?(end-start).toFixed(1):'';
        langData.push([
          row.convId,row.dialect||'',row.segment||'',
          typeof start==='number'?T(start):start,
          typeof end==='number'?T(end):end,
          dur,
          row.speaker?'Speaker '+row.speaker:'',
          row.emotion||'',row.transcript||'',
          row.spkUserId||'',row.spkAge||'',row.spkGender||'',row.spkNativeLang||'',
          row.spkState||'',row.spkCountry||'',row.topic||'',row.status||'',
          row.audioSpk1||'',row.audioSpk2||''
        ]);
      });
      const langWs=XLSX.utils.aoa_to_sheet(langData);
      langWs['!cols']=[{wch:18},{wch:12},{wch:10},{wch:10},{wch:10},{wch:10},{wch:12},{wch:14},{wch:50},
        {wch:14},{wch:6},{wch:8},{wch:16},{wch:14},{wch:10},{wch:16},{wch:12},{wch:45},{wch:45}];
      langWs['!merges']=[{s:{r:0,c:0},e:{r:0,c:18}}];
      XLSX.utils.book_append_sheet(wb,langWs,sheetName);
    });

    // Download
    const lang=$('#exportLang').value||'all';
    const status=$('#exportStatus').value||'all';
    XLSX.writeFile(wb,`annotation_export_${lang}_${status}_${new Date().toISOString().slice(0,10)}.xlsx`);
    $('#exportMsg').textContent=`✓ Downloaded! ${r.totalConversations} conversations, ${r.totalRows} rows — ${Object.keys(byLang).length} language sheets created.`;
    $('#exportMsg').className='ok';
  }catch(e){$('#exportMsg').textContent='Error: '+e.message;$('#exportMsg').className='bad'}
  $('#exportExcelBtn').disabled=false};

/* ====== FIX COLUMN SHIFT (one-time migration) ====== */
$('#fixColumnBtn').onclick=async()=>{
  const code=$('#fixAdmin').value.trim();
  if(!code){$('#fixMsg').textContent='Admin code daalo pehle';$('#fixMsg').style.color='#e74c3c';return}
  $('#fixColumnBtn').disabled=true;$('#fixMsg').textContent='Fixing data... wait karo...';$('#fixMsg').style.color='#2563eb';
  try{
    const r=await api({action:'fixColumnShift',admin:code});
    $('#fixMsg').textContent=`✅ Done! ${r.fixed||0} rows fixed out of ${r.total||0} total.`;$('#fixMsg').style.color='#16a34a';
  }catch(e){$('#fixMsg').textContent='❌ Error: '+e.message;$('#fixMsg').style.color='#e74c3c'}
  $('#fixColumnBtn').disabled=false};

$('#loadFoldersBtn').onclick=async()=>{
  const code=$('#folderAdmin').value.trim();
  if(!code){$('#driveFoldersList').innerHTML='<div class="bad">Enter admin code</div>';return}
  $('#loadFoldersBtn').disabled=true;$('#driveFoldersList').innerHTML='<div>Loading...</div>';
  try{
    const r=await api({action:'getDriveFolders',admin:code});
    const box=$('#driveFoldersList');box.innerHTML='';
    if(!r.folders||!r.folders.length){box.innerHTML='<div class="empty">No language folders found yet. Upload some conversations first.</div>';$('#loadFoldersBtn').disabled=false;return}
    r.folders.sort((a,b)=>a.name.localeCompare(b.name)).forEach(f=>{
      const row=el('div',{style:'display:flex;align-items:center;justify-content:space-between;padding:10px 12px;border:1px solid var(--border);border-radius:8px;margin-bottom:6px;background:var(--card)'});
      row.innerHTML=`<div><b>${esc(f.name)}</b> <span style="color:var(--t3);font-size:12px">(${f.conversations} conversations)</span></div>`;
      const btns=el('div',{style:'display:flex;gap:6px'});
      const openBtn=el('a',{href:f.url,target:'_blank',className:'btn',textContent:'Open Folder',style:'font-size:12px;padding:5px 10px;text-decoration:none'});
      const copyBtn=el('button',{className:'btn',textContent:'Copy Link',style:'font-size:12px;padding:5px 10px'});
      copyBtn.onclick=()=>{navigator.clipboard.writeText(f.url).then(()=>{copyBtn.textContent='✓ Copied!';setTimeout(()=>{copyBtn.textContent='Copy Link'},2000)}).catch(()=>{prompt('Copy this link:',f.url)})};
      btns.append(openBtn,copyBtn);row.append(btns);box.append(row)});
    $('#driveRootLink').innerHTML=`<b>Root folder:</b> <a href="${r.rootUrl}" target="_blank" style="color:var(--p)">Open in Google Drive</a> — Download entire folder: open in Drive → select all → right-click → Download (auto ZIP)`;
  }catch(e){$('#driveFoldersList').innerHTML='<div class="bad">'+esc(e.message)+'</div>'}
  $('#loadFoldersBtn').disabled=false};

/* ====== INIT ====== */
if(API_URL){fetch(API_URL).then(r=>r.json()).then(j=>{if(j.rules)rules=j.rules}).catch(()=>{})}
