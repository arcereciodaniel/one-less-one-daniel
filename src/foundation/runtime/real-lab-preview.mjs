// Authenticated, read-only visual rehearsal. Fixed fictional data only.
const previewOrigin="https://olo-foundation-lab.one-less-one-rastro.workers.dev";
const previewHeaders={"Cache-Control":"no-store, private","Referrer-Policy":"same-origin","X-Content-Type-Options":"nosniff","Content-Security-Policy":"default-src 'none'; style-src 'self' 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'","Permissions-Policy":"camera=(), microphone=(), geolocation=()"};
const previewViews=[["inicio","Inicio"],["presupuesto","Presupuesto"],["movimientos","Movimientos"]];
const previewFixture=Object.freeze({opening:100000,income:200000,plan:60000,expense:25000});
const previewMoney=n=>new Intl.NumberFormat("es-CR",{style:"currency",currency:"CRC",maximumFractionDigits:0}).format(n);
function previewPage(profile,theme,view){
 const base="/preview/"+theme+"/",name=profile==="glory"?"Gloriana":"Daniel",f=previewFixture,m=previewMoney;
 const nav=previewViews.map(([id,label])=>'<form method="get" action="'+base+id+'"><button'+(id===view?' class="active" aria-current="page"':'')+'>'+label+'</button></form>').join("");
 const card=(label,value)=>'<div class="card kpi"><div class="label">'+label+'</div><div class="value">'+m(value)+'</div></div>';
 const table=(headers,rows)=>'<div class="table-wrap"><table><thead><tr>'+headers.map(h=>'<th scope="col">'+h+'</th>').join("")+'</tr></thead><tbody>'+rows.map(r=>'<tr>'+r.map(v=>'<td>'+v+'</td>').join("")+'</tr>').join("")+'</tbody></table></div>';
 const content=view==="inicio"?'<div class="preview-kpis">'+card("Saldo operativo",f.opening+f.income-f.expense)+card("Disponible estimado",f.opening+f.income-f.plan)+'</div><section class="v7-card"><h2>Vistazo mensual</h2>'+table(["Concepto","Monto"],[["Ingresos",m(f.income)],["Gastos",m(f.expense)],["Presupuesto de gastos",m(f.plan)]])+'</section>':view==="presupuesto"?'<section class="v7-card"><h2>Estado por categoría</h2>'+table(["Categoría","Plan","Real","Restante"],[["Alimentación",m(f.plan),m(f.expense),m(f.plan-f.expense)]])+'</section>':'<section class="v7-card">'+table(["Fecha","Tipo","Categoría","Monto"],[["2026-12-03","Gasto","Alimentación",m(f.expense)],["2026-12-01","Ingreso","Ingreso de ejemplo",m(f.income)]])+'</section>';
 return '<!doctype html><html lang="es" data-theme="'+theme+'"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>One Less One · Lab</title><link rel="stylesheet" href="/preview/style.css"><style>header nav form{display:contents}.preview-kpis{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}.preview-kpis>*{min-width:0}.preview-kpis .value{font-size:clamp(1.1rem,2vw,1.65rem);overflow-wrap:anywhere}.preview-content{display:grid;gap:12px;min-width:0}.preview-content .table-wrap{max-width:100%;overflow-x:auto}.preview-content .v7-card{min-width:0}.preview-note{color:var(--muted);font-size:.8rem;margin-bottom:16px} .preview-tools{display:flex;align-items:center;gap:6px}.preview-tools form{margin:0}#olo-profile-lab header .topbar>.preview-tools form button{color:var(--text)!important;background:var(--surface)!important;border:1px solid var(--border)!important;border-radius:6px;padding:7px 9px;font-weight:500;white-space:nowrap;opacity:1}#olo-profile-lab header .topbar>.preview-tools form button:hover{background:var(--surface-hover)!important}#olo-profile-lab header .topbar>.preview-tools form button:focus-visible{outline:2px solid var(--text);outline-offset:2px}#olo-profile-lab .preview-content td:last-child{text-align:right;font-variant-numeric:tabular-nums}#olo-profile-lab .preview-content th:last-child{text-align:right}@media(max-width:480px){.preview-kpis{grid-template-columns:1fr}}</style></head><body><div id="olo-profile-lab" class="app"><header><div class="topbar"><div class="brand" aria-label="One Less One, by rastro."><div class="r8-brand-lockup"><span class="r8-wordmark">One Less One</span><span class="r8-byline">by <strong>rastro.</strong></span></div><small class="brand-version">Lab</small></div><nav id="nav">'+nav+'</nav><div class="header-actions one-utility-bar preview-tools"><form method="get" action="/preview/'+(theme==="light"?"dark":"light")+'/'+view+'"><button aria-label="Cambiar tema">'+(theme==="light"?"Oscuro":"Claro")+'</button></form><form method="post" action="/auth/logout"><button>Cerrar sesión</button></form></div></div></header><main><section class="view active"><div class="v7-page-head"><div><h1>'+previewViews.find(x=>x[0]===view)[1]+'</h1><p class="preview-note">Lab · '+name+' · Datos ficticios · Solo consulta · Diciembre 2026</p></div></div><div class="preview-content">'+content+'</div></section></main></div></body></html>';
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
  const path=u.pathname,match=/^\/preview\/(light|dark)\/(inicio|presupuesto|movimientos)$/.exec(path);
  if(u.search||!(path==="/preview"||path==="/preview/style.css"||match))return reply(404,"Not found");
  if(request.method!=="GET")return reply(405,"Method not allowed");
  try{
   const session=await auth.fetch(new Request(previewOrigin+"/auth/session",{headers:{cookie:request.headers.get("cookie")||""}}),env);
   if(session.status!==200)return reply(session.status===401?401:503,"Volvé a ingresar al Lab.");
   const actor=await session.json();
   if(!["daniel","glory"].includes(actor.profile))return reply(401,"Volvé a ingresar al Lab.");
   if(path==="/preview")return reply(303,null,"text/plain; charset=utf-8",{Location:"/preview/light/inicio"});
   if(path==="/preview/style.css")return reply(200,css,"text/css; charset=utf-8");
   return reply(200,previewPage(actor.profile,match[1],match[2]),"text/html; charset=utf-8");
  }catch{return reply(503,"Lab no disponible")}
 }};
}
