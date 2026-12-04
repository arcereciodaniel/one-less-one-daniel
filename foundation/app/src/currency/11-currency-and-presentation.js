function num(v){return Number(v)||0}
function normalizeCurrency(v){return String(v||"").toUpperCase()==="USD"?"USD":"CRC"}
function currentRates(){
  const fallback=num(data?.settings?.fx)||460,buy=num(data?.settings?.fxBuy)||fallback,sell=num(data?.settings?.fxSell)||buy;
  return {buy,sell,ref:(buy+sell)/2,date:data?.settings?.fxDate||""};
}
function ratesFromRecord(rec){
  const current=currentRates(),buy=num(rec?.fxBuy)||current.buy,sell=num(rec?.fxSell)||current.sell,ref=num(rec?.fxRef)||((buy+sell)/2);
  return {buy,sell,ref,date:rec?.fxDate||current.date};
}
function rateByIntent(intent,rates=currentRates()){
  if(intent==="receive")return rates.buy;
  if(intent==="pay")return rates.sell;
  return rates.ref;
}
function toCRC(amount,currency="CRC",intent="neutral",rates=currentRates()){
  return normalizeCurrency(currency)==="USD"?num(amount)*rateByIntent(intent,rates):num(amount);
}
function fromCRC(amountCRC,currency=data?.settings?.displayCurrency||"CRC",rates=currentRates()){
  return normalizeCurrency(currency)==="USD"?(rates.ref?num(amountCRC)/rates.ref:0):num(amountCRC);
}
function displayCurrency(){return normalizeCurrency(data?.settings?.displayCurrency||"CRC")}
function money(vCRC){
  const currency=displayCurrency(),value=fromCRC(vCRC,currency);
  return new Intl.NumberFormat(currency==="USD"?"en-US":"es-CR",{style:"currency",currency,maximumFractionDigits:currency==="USD"?2:0,minimumFractionDigits:currency==="USD"?2:0}).format(value);
}
function originalMoney(amount,currency){
  currency=normalizeCurrency(currency);return new Intl.NumberFormat(currency==="USD"?"en-US":"es-CR",{style:"currency",currency,maximumFractionDigits:currency==="USD"?2:0,minimumFractionDigits:currency==="USD"?2:0}).format(num(amount));
}
function originalHint(amount,currency){currency=normalizeCurrency(currency);return currency===displayCurrency()?"":`<span class="original-money">Original: ${originalMoney(amount,currency)}</span>`}
function currentFxSnapshot(){const r=currentRates();return {fxBuy:r.buy,fxSell:r.sell,fxRef:r.ref,fxDate:r.date||todayIso()}}
function recordToCRC(rec,intent="neutral"){return toCRC(rec?.amount,rec?.currency||"CRC",intent,ratesFromRecord(rec))}
function currentToCRC(amount,currency,intent="neutral"){return toCRC(amount,currency,intent,currentRates())}
function dateLabel(s){if(!s)return"";return new Intl.DateTimeFormat("es-CR",{day:"2-digit",month:"short",year:"numeric",timeZone:"UTC"}).format(new Date(s+"T00:00:00Z"))}
function csvEscape(v){
 const raw=String(v??"");
 const s=typeof v==="string"&&/^[\s\u0000-\u001f\uFEFF]*[=+\-@]/.test(raw)?"'"+raw:raw;
 return /[",\n]/.test(s)?`"${s.replaceAll('"','""')}"`:s;
}
function download(name,text,type="text/plain"){
  const a=document.createElement("a");a.href=URL.createObjectURL(new Blob([text],{type}));a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),500)
}
function renderFxHistory(){
  const box=document.getElementById("fxHistoryList");if(!box)return;
  const rows=[...(data.settings.fxHistory||[])].sort((a,b)=>b.date.localeCompare(a.date)).slice(0,7);
  box.innerHTML=rows.length?`<table><thead><tr><th>Fecha</th><th>Compra</th><th>Venta</th><th>Referencia</th></tr></thead><tbody>${rows.map(x=>`<tr><td>${dateLabel(x.date)}</td><td class="num">₡${num(x.buy).toLocaleString("es-CR",{maximumFractionDigits:2})}</td><td class="num">₡${num(x.sell).toLocaleString("es-CR",{maximumFractionDigits:2})}</td><td class="num">₡${((num(x.buy)+num(x.sell))/2).toLocaleString("es-CR",{maximumFractionDigits:2})}</td></tr>`).join("")}</tbody></table>`:`<div class="empty" style="padding:12px">Aún no hay historial de tipos de cambio.</div>`;
}
function updateCurrencyHeader(){
  const c=displayCurrency();
  document.querySelectorAll("[data-display-currency]").forEach(b=>b.classList.toggle("active",b.dataset.displayCurrency===c));
  const r=currentRates(),btn=document.getElementById("fxBtn");
  if(!btn)return;
  const confirmed=!!data.settings.fxDate&&num(data.settings.fxBuy)>0&&num(data.settings.fxSell)>0;
  const source=data.settings.fxSource==="hacienda"?" · Hacienda":data.settings.fxSource==="bccr_mirror"?" · BCCR":data.settings.fxSource==="manual"?" · Manual":"";
  const headline=document.createElement("span"),detail=document.createElement("span");
  headline.className="one-utility-rate-label";detail.className="one-utility-rate-values";
  headline.textContent=confirmed?"TC · "+data.settings.fxDate.slice(5)+source:"TC · Sin confirmar";
  detail.textContent=confirmed?"Compra ₡"+r.buy.toFixed(2)+"  ·  Venta ₡"+r.sell.toFixed(2):"Referencia aprox. ₡"+r.ref.toFixed(2);
  btn.replaceChildren(headline,detail);
  btn.title=confirmed?"Compra y venta en CRC/USD · "+(data.settings.fxSource==="hacienda"?"referencia de Hacienda":data.settings.fxSource==="bccr_mirror"?"referencia BCCR por fuente alternativa":"tasa registrada manualmente")+". Presioná para consultar o editar.":"Se utilizará el último dato disponible; presioná para configurarlo.";
  const settingDetail=document.getElementById("oneSettingsFxDetail");
  if(settingDetail)settingDetail.textContent=confirmed?
    "Compra ₡"+r.buy.toFixed(2)+" · Venta ₡"+r.sell.toFixed(2)+" · "+data.settings.fxDate.slice(5):
    "Compra, venta e histórico CRC/USD · Pendiente de confirmar";
}

function openFxDialog(forceToday=true){
  const dialog=document.getElementById("fxDialog"),r=currentRates();
  document.getElementById("fxDate").value=forceToday?todayIso():(data.settings.fxDate||todayIso());
  document.getElementById("fxBuy").value=r.buy||"";document.getElementById("fxSell").value=r.sell||"";
  const useLast=document.getElementById("useLastFxBtn");if(useLast)useLast.disabled=!(r.buy>0&&r.sell>0);
  renderFxHistory();if(typeof dialog?.showModal==="function")dialog.showModal();
}
function saveFxRate(date,buy,sell,source="manual",checkedOn=todayIso()){
  if(!(buy>0&&sell>0)||!restoreValidDate(date))return false;
  if(sell<buy){alert("El tipo de cambio de venta normalmente debe ser igual o mayor que el de compra. Revisá los valores.");return false;}
  data.settings.fxBuy=buy;data.settings.fxSell=sell;data.settings.fx=(buy+sell)/2;data.settings.fxDate=date;
  data.settings.fxSource=["hacienda","bccr_mirror"].includes(source)?source:"manual";
  data.settings.fxCheckedOn=checkedOn;
  data.settings.fxHistory=Array.isArray(data.settings.fxHistory)?data.settings.fxHistory:[];
  const i=data.settings.fxHistory.findIndex(x=>x.date===date),row={date,buy,sell,source:data.settings.fxSource};
  if(i>=0)data.settings.fxHistory[i]=row;else data.settings.fxHistory.push(row);
  save();updateCurrencyHeader();return true;
}
// La fuente pública no necesita credenciales ni servicios intermedios. Nunca modifica conversiones históricas.
let oneFxPending=null;
function oneFxStatus(message){
  const slot=document.getElementById("fxAutoStatus");
  if(slot)slot.textContent=message;
}
async function oneFxAutoUpdate(force=false){
  const today=todayIso(),existing=data.settings;
  if(!force&&(existing.fxCheckedOn===today||(existing.fxSource==="manual"&&existing.fxDate===today)))return true;
  if(oneFxPending)return oneFxPending;
  oneFxStatus("Consultando compra y venta en Hacienda…");
  const task=(async()=>{
    let timer=null;
    try{
      if(typeof fetch!=="function")throw Error("Servicio de red no disponible");
      const controller=typeof AbortController==="function"?new AbortController():null;
      if(controller)timer=setTimeout(()=>controller.abort(),8000);
      const providers=[
        {source:"hacienda",url:"https://api.hacienda.go.cr/indicadores/tc/dolar"},
        // Solo ante un fallo de Hacienda: espejo BCCR con CORS público y sin credenciales.
        {source:"bccr_mirror",url:"https://tipodecambio.paginasweb.cr/api"}
      ];
      let quote=null,lastError="";
      for(const provider of providers){
        try{
          const response=await fetch(provider.url,{
            method:"GET",cache:"no-store",headers:{"Accept":"application/json"},
            ...(controller?{signal:controller.signal}:{})
          });
          if(!response.ok)throw Error("Respuesta HTTP "+response.status);
          const payload=await response.json();
          let buy,sell,date;
          if(provider.source==="hacienda"){
            buy=Number(payload?.compra?.valor);sell=Number(payload?.venta?.valor);
            date=payload?.compra?.fecha;
            if(date!==payload?.venta?.fecha)throw Error("Fechas de compra y venta no coinciden");
          }else{
            buy=Number(payload?.compra);sell=Number(payload?.venta);
            const match=/^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(payload?.fecha||""));
            date=match?match[3]+"-"+match[2]+"-"+match[1]:"";
          }
          const earliest=oneShiftDate(today,-7);
          if(!restoreValidDate(date)||date>today||date<earliest||
            !Number.isFinite(buy)||!Number.isFinite(sell)||buy<100||buy>2000||sell<buy||sell>2100)
            throw Error("Datos de cambio no válidos o desactualizados");
          quote={buy,sell,date,source:provider.source};
          break;
        }catch(error){lastError=String(error?.message||error);}
      }
      if(!quote)throw Error(lastError||"Fuentes no disponibles");
      const {buy,sell,date,source}=quote;
      // Si el usuario introdujo su tasa del día mientras consultábamos, no sustituirla.
      if(!force&&data.settings.fxSource==="manual"&&
        data.settings.fxCheckedOn===today){oneFxStatus("Se conserva la tasa manual seleccionada para hoy.");return true;}
      if(!saveFxRate(date,buy,sell,source,today))throw Error("No se pudieron guardar las tasas");
      oneFxStatus((source==="hacienda"?"Referencia Hacienda":"Referencia BCCR (fuente alternativa)")+" del "+date+" · compra ₡"+buy.toFixed(2)+" · venta ₡"+sell.toFixed(2)+". Podés editarla manualmente si utilizás la cotización de tu banco.");
      const dialog=document.getElementById("fxDialog");
      if(dialog?.open){
        if(force){document.getElementById("fxDate").value=date;document.getElementById("fxBuy").value=buy;document.getElementById("fxSell").value=sell;}
        renderFxHistory();
      }else renderActiveView();
      return true;
    }catch(error){
      oneFxStatus("No se pudo consultar Hacienda ni la fuente alternativa. Se conserva la última tasa registrada; podés introducirla manualmente.");
      updateCurrencyHeader();
      if(!data.settings.fxDate&&!document.getElementById("fxDialog")?.open)openFxDialog(true);
      return false;
    }finally{if(timer!==null)clearTimeout(timer);}
  })();
  oneFxPending=task;
  try{return await task;}finally{oneFxPending=null;}
}

function needsDailyFx(){const r=currentRates();return data.settings.fxDate!==todayIso()||!(r.buy>0&&r.sell>0)}
// Una tasa guardada continúa disponible al refrescar aunque la fecha sea anterior.
// La fecha sigue visible en el encabezado para actualizarla manualmente.
function needsInitialFx(){return !(num(data.settings.fxBuy)>0&&num(data.settings.fxSell)>0)}
function oneShouldPromptFxOnLaunch(){
  // sessionStorage sobrevive a un refresh y se limpia al cerrar la pestaña/app.
  // Una nueva sesión (o un nuevo día) vuelve a solicitar la revisión del TC.
  const key=STORAGE_KEY+"_fx_opened_on";
  const today=todayIso();
  try{
    if(sessionStorage.getItem(key)===today)return false;
    sessionStorage.setItem(key,today);
    return true;
  }catch(e){
    // Si el navegador no admite almacenamiento de sesión, evitar interrumpir recargas.
    return performance.getEntriesByType?.("navigation")?.[0]?.type!=="reload";
  }
}
function renderActiveView(){
  const active=document.querySelector(".view.active")?.id?.replace("view-","")||"dashboard";navigate(active);updateCurrencyHeader();
}

