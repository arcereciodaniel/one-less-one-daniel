"use strict";
// V12 uses the same native ledger schema but does not understand flexible allocations.
function rollbackV12(R){
 const MARK="olo_v12_rollback_complete_v1",BACK=R.LEGACY+"_pre_v12_rollback_v1",ABACK=R.ACTIVE+"_pre_v12_rollback_v1";
 const fail=s=>{throw Error(s)};
 function validate(raw){
  if(!raw||raw.version!==6.2||!raw.settings||!Array.isArray(raw.periods)||!raw.periods.length||!Array.isArray(raw.movements)||!Array.isArray(raw.debts)||!Array.isArray(raw.categories))fail("El registro no es compatible con V12.");
  const keys=new Set(),ids=new Set();
  for(const p of raw.periods){if(!p||p.periodKind==="flexible"||![1,2].includes(Number(p.fortnight))||typeof p.key!=="string"||!p.key||keys.has(p.key)||!/^\d{4}-\d{2}-\d{2}$/.test(p.date||""))fail("Hay períodos flexibles o inválidos que V12 no puede interpretar.");keys.add(p.key);}
  for(const m of raw.movements){if(!m||typeof m.id!=="string"||!m.id||ids.has(m.id)||!/^\d{4}-\d{2}-\d{2}$/.test(m.date||"")||!Number.isFinite(Number(m.amount))||m.amount===null||String(m.amount).trim()===""||Number(m.amount)<0||!["CRC","USD"].includes(m.currency||"CRC"))fail("Hay movimientos inválidos o duplicados.");ids.add(m.id);}
  for(const k of ["v15WeeklyAllocations","flexBudgets","livingBudgets","v17ProjectBudgetLinks","v17CashCommitmentLinks"]){if(raw[k]!=null&&(!Array.isArray(raw[k])||raw[k].length))fail("Hay asignaciones o vínculos de versiones posteriores que requieren reconciliación: "+k);}
  if(raw.v15CalendarTransition?.status==="active")fail("El calendario flexible está activo; V12 no puede interpretarlo.");
  const o=raw.v16AssignmentOverlay;
  if(o!=null&&(!Array.isArray(o.added)||!Array.isArray(o.replacements)||o.added.length||o.replacements.length))fail("Hay presupuestos exclusivos de V17 que requieren reconciliación.");
  return raw;
 }
 function inspect(io){
  const legacy=io.read(R.LEGACY),active=io.read(R.ACTIVE),source=io.read(R.SOURCE),v16=io.read(R.MARK);
  if(!legacy)fail("No hay datos locales. Usá el navegador habitual.");
  let next=legacy,mode="native";
  if(v16!=="complete"&&active&&JSON.parse(active)?.v17MigrationRehearsal){
   const d=R.prepare(legacy,active,source);next=d.serialized;mode="v17";
  }else if(v16!=="complete"&&source!==null)fail("Existe una migración V17 incompleta. No se elegirá un registro automáticamente.");
  const raw=validate(JSON.parse(next));
  return {legacy,active,source,v16,next,mode,counts:{movements:raw.movements.length,periods:raw.periods.length,debts:raw.debts.length}};
 }
 function commit(io,d){
  if(io.read(MARK)==="complete")fail("V12 ya está activa.");
  const checked=inspect(io);
  if(JSON.stringify(checked)!==JSON.stringify(d))fail("Los datos cambiaron. Revisá de nuevo.");
  if(d.mode==="v17"&&io.read(R.PREFS)!==null)fail("Hay sincronización V16 activa. Desvinculala primero.");
  for(const [k,v] of [[BACK,d.legacy],[ABACK,d.active]]){if(v===null)continue;if(io.read(k)!==null&&io.read(k)!==v)fail("Existe otro respaldo local. No se sobrescribirá.");if(io.read(k)===null)io.write(k,v);if(io.read(k)!==v)fail("No se verificó el respaldo.");}
  if(io.read(R.LEGACY)!==d.legacy||io.read(R.ACTIVE)!==d.active||io.read(R.SOURCE)!==d.source||io.read(R.MARK)!==d.v16)fail("La sesión cambió.");
  io.remove(R.AUTO);io.remove(R.PREFS);
  if(io.read(R.AUTO)!==null||io.read(R.PREFS)!==null)fail("No se pudo desactivar la sincronización móvil.");
  if(d.next!==d.legacy)io.write(R.LEGACY,d.next);
  if(io.read(R.LEGACY)!==d.next)fail("No se verificó el registro.");
  io.write(R.MARK,"complete");io.write(MARK,"complete");
  if(io.read(MARK)!=="complete"||io.read(R.MARK)!=="complete")fail("Recuperación interrumpida. No uses otra versión.");
 }
 return {MARK,BACK,ABACK,validate,inspect,commit};
}
if(typeof module!=="undefined")module.exports=rollbackV12(require("./v16-rollback.cjs"));
