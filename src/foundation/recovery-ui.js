"use strict";
(function(){
 const $=id=>document.getElementById(id),form=$("recover"),file=$("file"),password=$("password"),profile=$("profile"),scope=$("scope"),status=$("status"),preview=$("preview"),download=$("download"),ack=$("ack"),submit=$("submit");
 let result=null,epoch=0,url=null;
 const labels={"schema":"Versión de datos distinta de V12.","configuration":"Configuración o categorías incompletas.","no-periods":"Sin períodos financieros.","periods":"Períodos inválidos, repetidos o flexibles.","movements":"Movimientos incompletos o repetidos.","debts":"Deudas sin nombre.","later-version":"Contiene estructuras de versiones posteriores."};
 function clear(){
  epoch++;result=null;password.value="";preview.hidden=true;ack.checked=false;download.disabled=true;submit.disabled=false;status.textContent="";
  if(url){URL.revokeObjectURL(url);url=null}
 }
 for(const el of [file,profile,scope])el.addEventListener("change",clear);
 $("reset").addEventListener("click",()=>{clear();form.reset()});
 ack.addEventListener("change",()=>{download.disabled=!(ack.checked&&result)});
 form.addEventListener("submit",async e=>{
  e.preventDefault();
  const secret=password.value;clear();const token=epoch;
  if(!file.files.length){status.textContent="Seleccioná un archivo de respaldo.";return}
  if(!globalThis.crypto?.subtle){status.textContent="Este navegador no permite el cifrado en este contexto. Abrí la herramienta en un navegador compatible.";return}
  submit.disabled=true;status.textContent="Verificando respaldo…";
  try{
   const opened=await OLORecovery.inspectFile({file:file.files[0],password:secret,profile:profile.value,scope:scope.value});
   if(token!==epoch)return;
   result=opened;const s=opened.summary;
   $("date").textContent=new Date(s.receipt.createdAt).toLocaleString("es-CR");
   $("identity").textContent=(s.receipt.profile==="daniel"?"Daniel":"Glory")+" · "+(s.receipt.scope==="lab"?"Lab":"Producción");
   $("schema").textContent=String(s.schema);$("movements").textContent=String(s.counts.movements);$("periods").textContent=String(s.counts.periods);$("debts").textContent=String(s.counts.debts);
   $("digest").textContent=s.receipt.sha256;
   $("filename-check").textContent=s.filenameVerified?"Identidad del archivo comprobada.":"Archivo renombrado: sin comparación con el nombre original.";
   $("issues").replaceChildren();
   for(const issue of s.issues){const li=document.createElement("li");li.textContent=labels[issue]||"Revisión necesaria."; $("issues").append(li)}
   $("review").textContent=s.issues.length?"Revisión adicional necesaria":"Estructura preliminar compatible con V12";
   preview.hidden=false;status.textContent="Cifrado y contenido verificados. No se modificaron datos de One Less One.";
  }catch{if(token===epoch)status.textContent="No se pudo verificar el respaldo. Revisá el archivo, la frase de recuperación, el perfil y el entorno."}
  finally{if(token===epoch)submit.disabled=false}
 });
 download.addEventListener("click",()=>{
  if(!result||!ack.checked)return;
  if(url)URL.revokeObjectURL(url);
  url=URL.createObjectURL(OLORecovery.plaintextExport(result,true));
  const a=document.createElement("a");a.href=url;a.download="OLO-recuperado-SIN-CIFRAR.json";document.body.append(a);a.click();a.remove();
  status.textContent="Exportación solicitada. Confirmá que el archivo se guardó y protegelo: no está cifrado.";
  ack.checked=false;download.disabled=true;
 });
 window.addEventListener("pagehide",clear);
})();
