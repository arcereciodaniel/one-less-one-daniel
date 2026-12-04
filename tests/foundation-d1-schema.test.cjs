"use strict";
const {test}=require("node:test"),assert=require("node:assert/strict");
const {DatabaseSync}=require("node:sqlite"),{createHash}=require("node:crypto"),fs=require("node:fs"),path=require("node:path");
const sql=fs.readFileSync(path.join(__dirname,"../src/foundation/d1/migrations/0001_ledger.sql"),"utf8");
const SHA=x=>createHash("sha256").update(x).digest("hex");
function db(t,profile="daniel",environment="lab"){
 const d=new DatabaseSync(":memory:",{enableForeignKeyConstraints:true});t.after(()=>d.close());d.exec(sql);
 if(profile)d.prepare("INSERT INTO olo_database_identity VALUES(1,?,?,1)").run(profile,environment);
 return d;
}
function head(d){return d.prepare("SELECT revision FROM olo_ledger_head WHERE singleton=1").get()?.revision}
function insert(d,bytes,rev=1,op="synthetic-operation-"+rev){
 const count=Math.ceil(bytes.length/131072);
 d.prepare("INSERT INTO olo_ledger_revision(revision,parent_revision,operation_id,data_schema,content_sha256,byte_count,chunk_count,created_at) VALUES(?,?,?,?,?,?,?,?)").run(rev,rev-1,op,"6.2",SHA(bytes),bytes.length,count,"2026-12-03T12:00:00.000Z");
 for(let i=0;i<count;i++)d.prepare("INSERT INTO olo_ledger_chunk VALUES(?,?,?)").run(rev,i,bytes.subarray(i*131072,(i+1)*131072));
}
function publish(d,bytes,rev=1,op){
 // SQLite transaction models D1 batch; production adapter must use db.batch.
 d.exec("BEGIN");
 try{insert(d,bytes,rev,op);d.prepare("UPDATE olo_ledger_head SET revision=? WHERE singleton=1").run(rev);d.exec("COMMIT")}catch(e){d.exec("ROLLBACK");throw e}
}
function read(d,rev=head(d)){
 return Buffer.concat(d.prepare("SELECT content FROM olo_ledger_chunk WHERE revision=? ORDER BY ordinal").all(rev).map(r=>Buffer.from(r.content)));
}
test("D1 schema: four isolated database identities, no seeded user or ledger",t=>{
 const empty=db(t,null);assert.equal(head(empty),undefined);
 assert.throws(()=>insert(empty,Buffer.from("x")),/stale ledger/);
 for(const p of ["daniel","glory"])for(const e of ["production","lab"]){
  const d=db(t,p,e);assert.equal(head(d),null);
  assert.equal(d.prepare("SELECT profile FROM olo_database_identity").get().profile,p);
  assert.equal(d.prepare("SELECT environment FROM olo_database_identity").get().environment,e);
  assert.throws(()=>d.exec("UPDATE olo_database_identity SET profile='glory'"),/immutable/);
  assert.throws(()=>d.exec("DELETE FROM olo_database_identity"),/cannot be deleted/);
 }
});
test("D1 schema: multi-chunk exact bytes, separate schema versions, digest read-back",t=>{
 const d=db(t),bytes=Buffer.from(JSON.stringify({version:6.2,unknown:"保留".repeat(60000),movements:[]}));
 publish(d,bytes);assert.equal(head(d),1);assert.deepEqual(read(d),bytes);
 const r=d.prepare("SELECT * FROM olo_ledger_revision").get();assert.equal(r.data_schema,"6.2");assert.equal(r.content_sha256,SHA(read(d)));assert(r.chunk_count>1);
 assert.equal(d.prepare("SELECT storage_schema FROM olo_database_identity").get().storage_schema,1);
});
test("D1 schema: stale writer and repeated operation rejected atomically; latest revision unchanged",t=>{
 const d=db(t);publish(d,Buffer.from("first"));
 assert.throws(()=>publish(d,Buffer.from("stale"),1),/stale ledger/);
 assert.throws(()=>publish(d,Buffer.from("duplicate"),2,"synthetic-operation-1"),/UNIQUE/);
 assert.equal(head(d),1);assert.equal(read(d).toString(),"first");
 publish(d,Buffer.from("new"),2);assert.equal(head(d),2);assert.equal(read(d).toString(),"new");assert.equal(read(d,1).toString(),"first");
});
test("D1 schema: incomplete revision cannot become head; transaction rolls back",t=>{
 const d=db(t);publish(d,Buffer.from("stable"));
 d.exec("BEGIN");
 try{
  insert(d,Buffer.alloc(140000,3),2);
  // A separate malformed manifest is tested below; abort this staging transaction.
  assert.throws(()=>d.exec("UPDATE olo_ledger_head SET revision=3"),/nonsequential/);
 }finally{d.exec("ROLLBACK")}
 d.exec("BEGIN");
 try{
  d.prepare("INSERT INTO olo_ledger_revision VALUES(2,1,1,?,'6.2',?,140000,2,?)").run("synthetic-incomplete",SHA("x"),"2026-12-03T12:00:00.000Z");
  d.prepare("INSERT INTO olo_ledger_chunk VALUES(2,0,?)").run(Buffer.alloc(131072));
  assert.throws(()=>d.exec("UPDATE olo_ledger_head SET revision=2"),/incomplete/);
 }finally{d.exec("ROLLBACK")}
 assert.equal(head(d),1);assert.equal(d.prepare("SELECT count(*) n FROM olo_ledger_revision").get().n,1);
});
test("D1 schema: invalid chunks and mutations rejected; cannot roll head back",t=>{
 const d=db(t);publish(d,Buffer.from("first"));
 assert.throws(()=>d.exec("UPDATE olo_ledger_revision SET data_schema='7'"),/immutable/);
 assert.throws(()=>d.exec("DELETE FROM olo_ledger_revision"),/cannot be deleted/);
 assert.throws(()=>d.exec("DELETE FROM olo_ledger_chunk"),/cannot be deleted/);
 assert.throws(()=>d.exec("UPDATE olo_ledger_chunk SET content=x'00'"),/immutable/);
 assert.throws(()=>d.exec("UPDATE olo_ledger_head SET revision=NULL"),/nonsequential/);
 assert.throws(()=>d.exec("DELETE FROM olo_ledger_head"),/cannot be deleted/);
 assert.throws(()=>d.prepare("INSERT INTO olo_ledger_chunk VALUES(1,1,?)").run(Buffer.from("x")),/invalid or already committed/);
 assert.equal(read(d).toString(),"first");
});
test("D1 schema: malformed metadata, invalid sizes, orphan chunks rejected",t=>{
 const d=db(t);
 const stmt=d.prepare("INSERT INTO olo_ledger_revision VALUES(1,1,0,?,'6.2',?,?,?,?)");
 const date="2026-12-03T12:00:00.000Z";
 for(const args of [["short",SHA("x"),1,1,date],["synthetic-operation", "z".repeat(64),1,1,date],["synthetic-operation",SHA("x"),16777217,129,date],["synthetic-operation",SHA("x"),131073,1,date],["synthetic-operation",SHA("x"),1,1,"bad"]])assert.throws(()=>stmt.run(...args),/CHECK/);
 assert.throws(()=>d.prepare("INSERT INTO olo_ledger_chunk VALUES(99,0,?)").run(Buffer.from("x")),/invalid/);
 assert.equal(head(d),null);
});
test("D1 schema: Lab and production snapshots remain physically distinct",t=>{
 const production=db(t,"daniel","production"),lab=db(t,"daniel","lab"),glory=db(t,"glory","production");
 publish(production,Buffer.from("synthetic original"));
 publish(lab,Buffer.from("synthetic original"));
 publish(lab,Buffer.from("lab changed"),2);
 publish(glory,Buffer.from("glory only"));
 assert.equal(read(production).toString(),"synthetic original");
 assert.equal(read(lab).toString(),"lab changed");assert.equal(read(glory).toString(),"glory only");
});
