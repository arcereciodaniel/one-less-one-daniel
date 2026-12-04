// F5.2.6e: static gap audit, never release authorization.
export const PARITY_REFERENCE=Object.freeze({
 commit:"4cf730ceb973e0585ba2bd049310d7830e686c00",run:47274434646,technical:170,browser:5,referenceScreenshots:12,sharedMobileCombinations:32,
 daniel:"12.1.3",glory:"8.4.0"
});
const entry=(id,area,verified,missing,requirements)=>Object.freeze({id,area,verified,missing,requirements:Object.freeze(requirements),status:"partial"});
export const PARITY=Object.freeze([
 entry("P01","Inicio","Cash evidence, month plan/actual, reimbursements, assignment remainder.","Original charts/layout, adaptive available estimate, spending pace, unified period filters.",["REL-04","REL-05"]),
 entry("P02","Movimientos","Ordinary create, new unsplit amount edit/delete, splits, account text, filters/paging.","Historical/split/linked edits, account administration, reconciliation, templates; original category/debt selection behavior.",["REL-01","REL-04","REL-05"]),
 entry("P03","Presupuesto","Manual current/future allocations, new unused categories, canonical future periods, bounded scheduled income.","Full category/period administration, edit/cancel schedule, actual income matching, legacy budget variants and original UX. No Timeline yet.",["REL-02","REL-04","REL-05"]),
 entry("P04","Deudas","New single-currency CRC/USD debt, principal and financed purchase.","Mixed currency balances, installments, minimums, due dates, advance payment coverage, statement adjustments, debt types, simulators, historic edits.",["REL-03","REL-04"]),
 entry("P05","Cobros","Individual/group CRC/USD and explicit collection classification.","Recurring charges, group edits, settlement and legacy payment reconciliation.",["REL-03","REL-04"]),
 entry("P06","Metas","New single-currency goals, transfers, yield, goal use.","Adjustments, historical edit, reconciliation, full savings budget treatment and statement evidence.",["REL-03","REL-04"]),
 entry("P07","Proyectos","New projects, planned commitments and same-currency matching.","Buckets, plan edits, unlink/unmatch, cross-currency matching, goals and group associations, legacy records.",["REL-03","REL-04"]),
 entry("P08","Futuro","Original static estimate and limited future-period scenario.","Current-period remaining, adaptive projection, saved scenarios, debt simulator and complete future obligations.",["REL-03","REL-04"]),
 entry("P09","Configuración","Profile-specific local preferences and preserved payday settings.","Existing preference import, calendar/config administration, secure actual account lifecycle and device policy.",["REL-05","REL-06","REL-08","REL-10"]),
 entry("P10","Captura móvil","Confirmed manual same-profile draft with replay protection.","Actual iPhone Shortcut, authenticated inbox and cross-device retry/acknowledgement.",["REL-01","REL-07","REL-11"]),
 entry("P11","Interfaz y datos históricos","Exact V12 reconstruction comparisons, shared Lab mobile smoke tests, synthetic review copies.","Full shared-shell comparison, real Mac/iPhone Safari, actual private history reconciliation, both user approvals.",["REL-04","REL-05","REL-10","REL-11","REL-12"])
]);
export function parityReport(){
 return {reference:structuredClone(PARITY_REFERENCE),areas:structuredClone(PARITY),fullParity:false,productionReplacementAllowed:false,liveLabActivationAllowed:false,syntheticInfrastructureDevelopmentAllowed:true,decision:"Continue isolated technical infrastructure development and track functional gaps; no live provider activation or private import until separately authorized and validated."};
}
