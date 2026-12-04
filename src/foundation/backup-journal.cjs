"use strict";
// POSIX reference implementation of the atomic encrypted job journal.
// Requires a trusted existing directory, separate from backup objects.
// Not a deployed browser or cloud adapter.
const fs=require("node:fs/promises"),path=require("node:path"),{constants}=require("node:fs"),{randomUUID}=require("node:crypto");
const {MAX_FILE_BYTES}=require("./backup-storage.js");
const keyPattern=/^olo-job-(daniel|glory)-(production|lab)-(automatic-\d{4}-\d{2}-\d{2}|pre-update-[a-zA-Z0-9_-]{1,80})$/;
async function directoryJournal(directory){
 const root=await fs.realpath(directory);
 if(!(await fs.stat(root)).isDirectory())throw Error("Journal directory required");
 function target(k){if(typeof k!=="string"||!keyPattern.test(k))throw Error("Invalid journal key");return path.join(root,k+".json")}
 async function syncDir(){const h=await fs.open(root,constants.O_RDONLY|constants.O_DIRECTORY);try{await h.sync()}finally{await h.close()}}
 return Object.freeze({
  async read(k){
   let h;try{h=await fs.open(target(k),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK)}catch(e){if(e.code==="ENOENT")return null;throw e}
   try{
    const st=await h.stat();if(!st.isFile()||st.size<=0||st.size>MAX_FILE_BYTES)throw Error("Invalid journal record");
    const bytes=Buffer.alloc(st.size);let off=0;
    while(off<bytes.length){const {bytesRead}=await h.read(bytes,off,bytes.length-off,off);if(!bytesRead)throw Error("Incomplete journal record");off+=bytesRead}
    if((await h.stat()).size!==st.size)throw Error("Journal changed during read");
    const text=new TextDecoder("utf-8",{fatal:true}).decode(bytes);
    // Also synchronize the directory if a concurrent writer just published.
    await syncDir();return text;
   }finally{await h.close()}
  },
  async create(k,text){
   const dest=target(k);
   if(typeof text!=="string"||!text.length||Buffer.byteLength(text,"utf8")>MAX_FILE_BYTES)throw Error("Invalid journal record size");
   const tmp=path.join(root,".pending-"+randomUUID());
   const h=await fs.open(tmp,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL,0o600);
   try{
    try{await h.writeFile(text,"utf8");await h.sync()}finally{await h.close()}
    let won=true;
    // Hard-link publication is atomic and cannot replace an existing key.
    try{await fs.link(tmp,dest)}catch(e){if(e.code==="EEXIST")won=false;else throw e}
    await syncDir();return won;
   }finally{await fs.unlink(tmp)}
  }
 });
}
module.exports={directoryJournal};
