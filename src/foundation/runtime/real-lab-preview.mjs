// Authenticated, read-only visual rehearsal. Fixed fictional data only.
const previewOrigin="https://olo-foundation-lab.one-less-one-rastro.workers.dev";
const previewHeaders={"Cache-Control":"no-store, private","Referrer-Policy":"same-origin","X-Content-Type-Options":"nosniff","Content-Security-Policy":"default-src 'none'; style-src 'self' 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'","Permissions-Policy":"camera=(), microphone=(), geolocation=()"};
const previewViews=[["inicio","Inicio"],["presupuesto","Presupuesto"],["movimientos","Movimientos"]];
import {demoReadModel} from "./preview-demo-model.mjs";
const previewMoney=n=>!Number.isFinite(n)?"Por revisar":new Intl.NumberFormat("es-CR",{style:"currency",currency:"CRC",maximumFractionDigits:0}).format(n);
function previewPage(profile,theme,view,selection="month"){
 const base="/preview/"+theme+"/",name=profile==="glory"?"Gloriana":"Daniel",f=demoReadModel(selection),d=f.dashboard,m=previewMoney;
 const nav=previewViews.map(([id,label])=>'<form method="get" action="'+base+id+(selection==='month'?'':'/'+selection)+'"><button'+(id===view?' class="active" aria-current="page"':'')+'>'+label+'</button></form>').join("");
 const card=(label,value)=>'<div class="card kpi"><div class="label">'+label+'</div><div class="value">'+m(value)+'</div></div>';
 const table=(headers,rows)=>'<div class="table-wrap"><table><thead><tr>'+headers.map(h=>'<th scope="col">'+h+'</th>').join("")+'</tr></thead><tbody>'+rows.map(r=>'<tr>'+r.map(v=>'<td>'+v+'</td>').join("")+'</tr>').join("")+'</tbody></table></div>';
 const select='<div class="preview-filter" role="group" aria-label="Período de consulta">'+[["month","Mes"],["period","Quincena financiera"],["quarter","Trimestre"]].map(([id,label])=>'<form method="get" action="'+base+view+(id==="month"?"":"/"+id)+'"><button class="btn secondary"'+(selection===id?' aria-current="true"':'')+'>'+label+'</button></form>').join("")+'</div>';
 const pace=(label,ratio)=>'<div class="preview-pace"><span>'+label+'</span><strong>'+(Number.isFinite(ratio)?Math.round(ratio*100)+"%":"Por revisar")+'</strong><div class="preview-track"><i style="width:'+Math.max(0,Math.min(100,Number.isFinite(ratio)?ratio*100:0))+'%"></i></div></div>';
 const pts=d.liquidity.filter(p=>Number.isFinite(p.balanceCRC));
 const min=Math.min(0,...pts.map(p=>p.balanceCRC)),max=Math.max(1,...pts.map(p=>p.balanceCRC)),x=i=>pts.length===1?180:35+i*290/(pts.length-1),y=v=>15+(max-v)/(max-min||1)*100;
 const liquidity=pts.length?'<svg viewBox="0 0 360 150" role="img" aria-label="Evolución del saldo operativo" style="width:100%;max-height:200px"><polyline points="'+pts.map((p,i)=>x(i)+','+y(p.balanceCRC)).join(" ")+'" fill="none" stroke="currentColor" stroke-width="2"/>'+pts.map((p,i)=>'<circle cx="'+x(i)+'" cy="'+y(p.balanceCRC)+'" r="4" fill="currentColor"><title>'+p.date+' · '+m(p.balanceCRC)+'</title></circle><text x="'+x(i)+'" y="145" font-size="10" text-anchor="middle" fill="currentColor">'+p.label+'</text>').join("")+'</svg><details><summary>Consultar valores</summary>'+table(["Fecha","Saldo"],pts.map(p=>[p.date,m(p.balanceCRC)]))+'</details>':'<p>Sin saldo verificable.</p>';
 const categories=table(["Categoría","Plan","Real","Restante"],d.categoryStatus.map(r=>[r.name,m(r.plan),m(r.actual),m(r.remaining)]));
 const overview=table(["Concepto","Monto"],[["Ingresos",m(d.flow.income)],["Egresos",m(d.flow.outflow)],["Restante presupuestado",m(d.budgetRemaining)]]);
 const content=view==="inicio"?'<div class="preview-kpis">'+card("Saldo operativo al 15 dic.",f.balance)+card("Disponible estimado",d.available.availableCRC)+'</div><div class="preview-kpis"><section class="v7-card"><h2>Evolución del saldo operativo</h2>'+liquidity+'</section><section class="v7-card"><h2>Ritmo de gasto</h2>'+pace("Tiempo transcurrido",d.pace.elapsedDays/d.pace.daysInMonth)+pace("Presupuesto consumido",d.pace.consumedRatio)+'</section></div>'+select+'<div class="preview-kpis"><section class="v7-card"><h2>Vistazo del período</h2>'+overview+'</section><section class="v7-card"><h2>Estado por categoría</h2>'+categories+'</section></div>':view==="presupuesto"?select+'<section class="v7-card"><h2>Estado por categoría</h2>'+categories+'</section>':select+'<section class="v7-card">'+table(["Fecha","Tipo","Categoría","Importe original","Equivalente histórico CRC"],f.movements.map(r=>[r.date,r.type,r.category,r.currency==="USD"?"$"+r.amount:m(r.amount),m(r.crc)]))+'</section>';
 return '<!doctype html><html lang="es" data-theme="'+theme+'"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>One Less One · Lab</title><link rel="stylesheet" href="/preview/style.css"><style>header nav form{display:contents}.preview-kpis{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}.preview-kpis>*{min-width:0}.preview-kpis .value{font-size:clamp(1.1rem,2vw,1.65rem);overflow-wrap:anywhere}.preview-content{display:grid;gap:12px;min-width:0}.preview-content .table-wrap{max-width:100%;overflow-x:auto}.preview-content .v7-card{min-width:0}.preview-note{color:var(--muted);font-size:.8rem;margin-bottom:16px} .preview-tools{display:flex;align-items:center;gap:6px}.preview-tools form{margin:0}.preview-filter{display:flex;gap:6px;flex-wrap:wrap}.preview-filter form{margin:0}.preview-filter button[aria-current]{font-weight:700;border-color:var(--text)}.preview-pace{display:grid;grid-template-columns:1fr auto;gap:8px;margin:18px 0}.preview-track{grid-column:1/-1;height:6px;background:var(--border);border-radius:4px;overflow:hidden}.preview-track i{display:block;height:100%;background:var(--text)}#olo-profile-lab header .topbar>.preview-tools form button{color:var(--text)!important;background:var(--surface)!important;border:1px solid var(--border)!important;border-radius:6px;padding:7px 9px;font-weight:500;white-space:nowrap;opacity:1}#olo-profile-lab header .topbar>.preview-tools form button:hover{background:var(--surface-hover)!important}#olo-profile-lab header .topbar>.preview-tools form button:focus-visible{outline:2px solid var(--text);outline-offset:2px}#olo-profile-lab .preview-content td:last-child{text-align:right;font-variant-numeric:tabular-nums}#olo-profile-lab .preview-content th:last-child{text-align:right}@media(max-width:480px){.preview-kpis{grid-template-columns:1fr}}</style></head><body><div id="olo-profile-lab" class="app"><header><div class="topbar"><div class="brand" aria-label="One Less One, by rastro."><div class="r8-brand-lockup"><span class="r8-wordmark">One Less One</span><span class="r8-byline">by <strong>rastro.</strong></span></div><small class="brand-version">Lab</small></div><nav id="nav">'+nav+'</nav><div class="header-actions one-utility-bar preview-tools"><form method="get" action="/preview/'+(theme==="light"?"dark":"light")+'/'+view+(selection==='month'?'':'/'+selection)+'"><button aria-label="Cambiar tema">'+(theme==="light"?"Oscuro":"Claro")+'</button></form><form method="post" action="/auth/logout"><button>Cerrar sesión</button></form></div></div></header><main><section class="view active"><div class="v7-page-head"><div><h1>'+previewViews.find(x=>x[0]===view)[1]+'</h1><p class="preview-note">Lab · '+name+' · Datos ficticios · Solo consulta · Diciembre 2026</p></div></div><div class="preview-content">'+content+'</div></section></main></div></body></html>';
}
export function createRealLabPreview({auth,css}={}){
 if(typeof auth?.fetch!=="function"||typeof css!=="string"||!css.length)throw Error("Preview configuration required");
 const reply=(status,body,type="text/plain; charset=utf-8",extra={})=>new Response(body,{status,headers:{...previewHeaders,"Content-Type":type,...extra}});
 return {async fetch(request,env){
  const u=new URL(request.url);
  if(u.origin!==previewOrigin)return reply(404,"Not found");
  if(u.pathname!=="/preview"&&!u.pathname.startsWith("/preview/")){
   const r=await auth.fetch(request,env);
   if(u.pathname!=="/"||u.search||request.method!=="GET"||r.status!==200)return r;
   const body=await r.text();
   // Navigation link only; the preview route independently verifies session.
   return new Response(body.replace('<button>Cerrar sesión</button></form>','<button>Cerrar sesión</button></form><p><a href="/preview">Abrir Lab</a></p>'),{status:r.status,headers:r.headers});
  }
  const path=u.pathname,match=/^\/preview\/(light|dark)\/(inicio|presupuesto|movimientos)(?:\/(period|quarter))?$/.exec(path);
  if(u.search||!(path==="/preview"||path==="/preview/style.css"||match))return reply(404,"Not found");
  if(request.method!=="GET")return reply(405,"Method not allowed");
  try{
   const session=await auth.fetch(new Request(previewOrigin+"/auth/session",{headers:{cookie:request.headers.get("cookie")||""}}),env);
   if(session.status!==200)return reply(session.status===401?401:503,"Volvé a ingresar al Lab.");
   const actor=await session.json();
   if(!["daniel","glory"].includes(actor.profile))return reply(401,"Volvé a ingresar al Lab.");
   if(path==="/preview")return reply(303,null,"text/plain; charset=utf-8",{Location:"/preview/light/inicio"});
   if(path==="/preview/style.css")return reply(200,css,"text/css; charset=utf-8");
   return reply(200,previewPage(actor.profile,match[1],match[2],match[3]),"text/html; charset=utf-8");
  }catch{return reply(503,"Lab no disponible")}
 }};
}
