// D1 authorization metadata only. Single-use challenge consumption is atomic.
export function authStore(db){
 if(!db||typeof db.prepare!=="function")throw Error("Auth storage unavailable");
 const q=(sql,...args)=>db.prepare(sql).bind(...args);
 async function run(sql,...args){const r=await q(sql,...args).run();if(r.success!==true)throw Error("Auth storage unavailable")}
 return Object.freeze({
  async challenge(x,now){
   await run("DELETE FROM olo_login_challenge WHERE expires<=?",now);
   await run("INSERT INTO olo_login_challenge VALUES(?,?,?,?,?)",x.state,x.browserHash,x.verifier,x.nonce,x.expires);
  },
  async consume(state,browserHash,now){
   return q("DELETE FROM olo_login_challenge WHERE state=? AND browser_hash=? AND expires>? RETURNING verifier,nonce",state,browserHash,now).first();
  },
  async createSession(x,now){
   await run("DELETE FROM olo_session WHERE expires<=?",now);
   await run("INSERT INTO olo_session VALUES(?,?,?,?)",x.hash,x.profile,x.subject,x.expires);
  },
  async session(hash,now){return q("SELECT profile,subject,expires FROM olo_session WHERE token_hash=? AND expires>?",hash,now).first()},
  async revoke(hash){await run("DELETE FROM olo_session WHERE token_hash=?",hash)}
 });
}
