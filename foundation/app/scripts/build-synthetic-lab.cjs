"use strict";
// In-memory browser rehearsal artifact. Explicit .invalid origins only;
// no credentials, static directory exposure, publishing or production output.
const fs=require("node:fs"),path=require("node:path");
const root=path.resolve(__dirname,"../../..");
const shell="foundation/app/src/ui/profile-lab.html";
const files=[
 "foundation/app/src/styles/app.css","foundation/app/src/ui/lab-entry.mjs","foundation/app/src/ui/lab-bootstrap.mjs","foundation/app/src/ui/profile-ui.mjs",
 "foundation/app/src/profile/profile-context.mjs","foundation/app/src/profile/ui-preferences.mjs",
 "foundation/app/src/service/lab-application.mjs","foundation/app/src/service/module-read-model.mjs","foundation/app/src/service/specialized-operations.mjs","foundation/app/src/service/capital-operations.mjs","foundation/app/src/service/budget-calendar.mjs","foundation/app/src/service/dashboard-read-model.mjs",
 "foundation/app/src/engine/financial-engine.mjs","foundation/app/src/engine/financial-audit.mjs",
 "src/foundation/local/ledger-cache.mjs","src/foundation/local/encrypted-ledger-store.mjs","src/foundation/local/encrypted-vault.mjs","src/foundation/local/sync-engine.mjs","src/foundation/backup-codec.js","src/foundation/backup-storage.js"
];
function buildSyntheticLabAssets({origin,productionOrigin}={}){
 for(const value of [origin,productionOrigin]){const u=new URL(value);if(u.origin!==value||u.protocol!=="https:"||!u.hostname.endsWith(".invalid")||!/^[a-z0-9.-]+$/.test(u.hostname)||u.port)throw Error("Synthetic HTTPS origin required")}
 if(origin===productionOrigin)throw Error("Distinct synthetic origins required");
 let html=fs.readFileSync(path.join(root,shell),"utf8");
 const marker='<body><div id="olo-profile-lab" class="app">';
 if(html.split(marker).length!==2)throw Error("Lab shell marker changed");
 const gate=`<section id="lab-entry" data-production-origin="${productionOrigin}" class="card" style="max-width:420px;margin:48px auto;padding:24px">
 <h1>One Less One</h1><p class="muted">Lab · Ensayo con datos ficticios</p><p id="lab-profile"></p>
 <p role="status">Verificando sesión…</p>
 <form id="lab-login" method="post" action="/auth/google/start" hidden><button type="submit" class="btn">Ingresar con Google</button></form>
 <form id="lab-unlock" hidden><div class="field"><label for="lab-password">Contraseña del almacenamiento</label><input id="lab-password" type="password" autocomplete="current-password" required minlength="12" maxlength="1024"></div>
 <fieldset><legend>Almacenamiento</legend><label><input type="radio" name="mode" value="unlock" checked> Desbloquear existente</label><label><input type="radio" name="mode" value="create"> Crear nuevo</label></fieldset>
 <label><input id="lab-create-confirm" type="checkbox"> Confirmo que quiero crear un almacenamiento vacío de ensayo</label>
 <button type="submit" id="lab-open" class="btn">Abrir Lab</button></form>
 <button type="button" class="btn secondary" id="lab-reload" hidden>Volver a ingresar</button></section>`;
 html=html.replace(marker,'<body>'+gate+'<div id="olo-profile-lab" class="app" hidden>').replace('href="../styles/app.css"','href="/foundation/app/src/styles/app.css"').replace('</head>','<style>#lab-entry[hidden],#lab-entry [hidden],#olo-profile-lab[hidden]{display:none!important}#lab-entry input[type=radio],#lab-entry input[type=checkbox]{width:auto}#lab-entry fieldset{margin:12px 0}#lab-entry label{display:block;margin:8px 0}</style></head>').replace('</body>','<script src="/src/foundation/backup-codec.js"></script><script src="/src/foundation/backup-storage.js"></script><script type="module" src="/foundation/app/src/ui/lab-entry.mjs"></script></body>');
 const assets=new Map([["/",{contentType:"text/html; charset=utf-8",body:html}]]);
 for(const name of files)assets.set("/"+name,{contentType:name.endsWith(".css")?"text/css; charset=utf-8":"application/javascript; charset=utf-8",body:fs.readFileSync(path.join(root,name),"utf8")});
 const {createHash}=require("node:crypto"),hash=body=>createHash("sha256").update(body,"utf8").digest("hex");
 const entries=[...assets].sort(([a],[b])=>a<b?-1:a>b?1:0).map(([path,a])=>Object.freeze({path,contentType:a.contentType,bytes:Buffer.byteLength(a.body,"utf8"),sha256:hash(a.body)}));
 const manifest=Object.freeze({format:1,kind:"synthetic-lab-only",origin,productionOrigin,deployAllowed:false,files:Object.freeze(entries)});
 const digest=hash(JSON.stringify(manifest));
 return Object.freeze({get(url){const u=new URL(url);if(u.origin!==origin||u.search||u.hash)return null;const a=assets.get(u.pathname);return a?{...a}:null},paths:Object.freeze([...assets.keys()]),manifest,digest,deployAllowed:false});
}
module.exports={buildSyntheticLabAssets};
if(require.main===module)throw Error("Synthetic in-memory rehearsal only. No deployable output.");
