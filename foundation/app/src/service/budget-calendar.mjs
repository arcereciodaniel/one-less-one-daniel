// F5.2.6b: append-only original-cycle periods and explicit future income occurrences.
const check=(ok,msg)=>{if(!ok)throw Error(msg)};
const obj=v=>v&&typeof v==="object"&&!Array.isArray(v);
const dateOK=s=>typeof s==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s+"T00:00:00Z"))&&new Date(s+"T00:00:00Z").toISOString().slice(0,10)===s;
const monthOK=s=>typeof s==="string"&&/^\d{4}-(0[1-9]|1[0-2])$/.test(s)&&s>="2000-01"&&s<="2099-12";
const key=p=>p.key||p.quarter+"-"+p.n;
const shift=(m,n)=>{const [y,x]=m.split("-").map(Number);return new Date(Date.UTC(y,x-1+n,1)).toISOString().slice(0,7)};
const day=(m,d)=>{const [y,x]=m.split("-").map(Number);return m+"-"+String(Math.min(d,new Date(Date.UTC(y,x,0)).getUTCDate())).padStart(2,"0")};
const validPaydays=p=>p&&Number.isInteger(p.first)&&Number.isInteger(p.second)&&p.first>=1&&p.first<=27&&p.second>p.first&&p.second<=31;
const canonical=(m,f,p)=>f===1?day(shift(m,-1),p.second):day(m,p.first);
const nextMeta=(p,pay)=>{const m=p.fortnight===1?p.budgetMonth:shift(p.budgetMonth,1),f=p.fortnight===1?2:1;return {budgetMonth:m,fortnight:f,date:canonical(m,f,pay)}};
function sorted(l){const p=[...l.periods].sort((a,b)=>String(a.date).localeCompare(String(b.date)));
 check(p.length>0&&p.every(x=>dateOK(x.date)&&monthOK(x.budgetMonth)&&[1,2].includes(x.fortnight))&&new Set(p.map(x=>x.date)).size===p.length&&new Set(p.map(key)).size===p.length&&new Set(p.map(x=>x.budgetMonth+"-"+x.fortnight)).size===p.length,"Period calendar requires review");return p}
export function nextPeriod(l,asOf,pay){
 check(validPaydays(pay),"Paydays require review");
 const p=sorted(l),last=p.at(-1),next=nextMeta(last,pay);
 check(last.date===canonical(last.budgetMonth,last.fortnight,pay)&&next.date>last.date&&next.date>asOf&&monthOK(next.budgetMonth),"Only future continuation of the original calendar supported");
 // A new boundary must not change the attribution of any existing record.
 for(const k of ["movements","reserveMovements","reconciliations"]){const rows=l[k]??[];check(Array.isArray(rows)&&rows.every(r=>dateOK(r.date)&&r.date<next.date),"Existing record crosses new period boundary")}
 check(!p.some(x=>key(x)===next.budgetMonth+"-Q"+next.fortnight||x.budgetMonth===next.budgetMonth&&x.fortnight===next.fortnight),"Period already exists");
 return {...next,key:next.budgetMonth+"-Q"+next.fortnight,quarter:next.budgetMonth.slice(0,4)+"-T"+Math.ceil(Number(next.budgetMonth.slice(5))/3),n:((Number(next.budgetMonth.slice(5))-1)%3)*2+next.fortnight,opening:null,openingCurrency:"CRC",income:0,incomeCurrency:"CRC",otherIncome:0,otherIncomeCurrency:"CRC",budgets:{},budgetCurrencies:{},categoryBudgets:{},categoryBudgetCurrencies:{},categoryBudgetSources:{},categoryBudgetScheduledDates:{},foundationPeriod:true};
}
export function calendarModel(l,asOf,pay){
 let next=null,reason=null;try{next=nextPeriod(l,asOf,pay)}catch(e){reason=e.message}
 const categories=l.categories.filter(c=>c.type==="Ingreso"&&c.active!==false&&c.budgetable!==false&&!c.incomeConfig?.projectAutomatically).map(c=>({id:c.id,name:c.name}));
 const scheduled=l.periods.flatMap(p=>Object.entries(p.categoryBudgetScheduledDates||{}).filter(([id,dates])=>Array.isArray(dates)&&dates.length).map(([id,dates])=>({period:key(p),categoryId:id,name:l.categories.find(c=>c.id===id)?.name||id,dates:[...dates],amount:p.categoryBudgets?.[id],currency:p.categoryBudgetCurrencies?.[id]||"CRC",source:p.categoryBudgetSources?.[id]||"manual"})));
 return {next:next&&{key:next.key,date:next.date,budgetMonth:next.budgetMonth,fortnight:next.fortnight},reason,categories,scheduled,paydays:pay};
}
export function incomePreview(l,c,asOf,pay,planCRC){
 check(obj(c)&&Object.keys(c).every(k=>["kind","categoryId","amount","currency","start","end","frequency"].includes(k))&&c.kind==="scheduleIncome","Invalid schedule fields");
 check(validPaydays(pay)&&dateOK(c.start)&&dateOK(c.end)&&c.start>asOf&&c.end>=c.start&&Date.parse(c.end)-Date.parse(c.start)<=366*86400000,"Future schedule limited to one year");
 check(["once","weekly","biweekly","monthly"].includes(c.frequency)&&typeof c.amount==="number"&&Number.isFinite(c.amount)&&c.amount>0&&planCRC(c.amount,c.currency,"Ingreso")!==null,"Invalid scheduled income or FX");
 check(c.frequency!=="once"||c.end===c.start,"Single occurrence requires same start and end");
 const cats=l.categories.filter(x=>x.id===c.categoryId&&x.type==="Ingreso"&&x.active!==false&&x.budgetable!==false&&!x.incomeConfig?.projectAutomatically);
 check(cats.length===1,"Existing automatic income configuration requires review");
 const p=sorted(l),last=p.at(-1);check(last.date===canonical(last.budgetMonth,last.fortnight,pay),"Last period calendar requires review");
 const boundary=nextMeta(last,pay).date;
 const dates=[];let d=c.start,step=0;
 while(d<=c.end){
  dates.push(d);check(dates.length<=54,"Too many scheduled occurrences");step++;
  if(c.frequency==="once")break;
  d=c.frequency==="monthly"?day(shift(c.start.slice(0,7),step),Number(c.start.slice(8))):new Date(Date.parse(c.start+"T00:00:00Z")+step*(c.frequency==="weekly"?7:14)*86400000).toISOString().slice(0,10);
 }
 const grouped=new Map();
 for(const d of dates){
  const target=p.filter(x=>x.date<=d).at(-1);
  check(target&&target.date>asOf&&d<boundary&&target.date===canonical(target.budgetMonth,target.fortnight,pay),"Occurrence needs an existing future canonical period");
  const i=p.indexOf(target),end=p[i+1]?.date||boundary;
  check(end===nextMeta(target,pay).date&&d<end,"Period gap or irregular calendar requires review");
  for(const k of ["categoryBudgets","categoryBudgetCurrencies","categoryBudgetSources","categoryBudgetScheduledDates"]){
   check(target[k]===undefined||obj(target[k]),"Invalid budget mapping");
   check(!Object.hasOwn(target[k]||{},c.categoryId),"Existing assignment or schedule protected");
  }
  const id=key(target),row=grouped.get(id)||{period:id,dates:[],amount:0,currency:c.currency};
  row.dates.push(d);row.amount=Math.round(c.amount*100)*row.dates.length/100;
  check(planCRC(row.amount,row.currency,"Ingreso")!==null,"Scheduled total exceeds limit");grouped.set(id,row);
 }
 return [...grouped.values()];
}
export function applyIncomeSchedule(l,c,rows){
 for(const r of rows){const p=l.periods.find(p=>key(p)===r.period),id=c.categoryId;
  p.categoryBudgets={...p.categoryBudgets,[id]:r.amount};p.categoryBudgetCurrencies={...p.categoryBudgetCurrencies,[id]:r.currency};
  p.categoryBudgetSources={...p.categoryBudgetSources,[id]:"auto"};p.categoryBudgetScheduledDates={...p.categoryBudgetScheduledDates,[id]:r.dates};
 }
}

// Strict read-only financial-month horizon; never stretch the last registered
// period to cover missing future assignments, and never change the paydays.
export function remainingFinancialHorizon(l,asOf,pay){
 check(dateOK(asOf)&&validPaydays(pay),"Calendar requires review");
 const p=sorted(l),current=p.filter(x=>x.date<=asOf).at(-1);
 check(current&&current.date===canonical(current.budgetMonth,current.fortnight,pay)&&asOf<nextMeta(current,pay).date,"Current financial period unavailable");
 const selected=p.filter(x=>x.budgetMonth===current.budgetMonth&&x.fortnight>=current.fortnight);
 check(selected.length===3-current.fortnight,"Remaining financial periods missing");
 for(const row of selected){
  check(row.date===canonical(row.budgetMonth,row.fortnight,pay)&&!row.periodKind&&row.endDate==null,"Noncanonical financial period");
  const i=p.indexOf(row),next=nextMeta(row,pay);
  check(!p[i+1]||p[i+1].date===next.date,"Calendar gap or irregular boundary");
 }
 const boundary=nextMeta(selected.at(-1),pay).date;
 return {month:current.budgetMonth,horizon:new Date(Date.parse(boundary+"T00:00:00Z")-86400000).toISOString().slice(0,10),periods:selected};
}
