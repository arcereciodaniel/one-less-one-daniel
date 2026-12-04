"use strict";
// Reference adapter: existing, explicitly selected directory outside the app.
// Intended for local tooling and integration tests; not a production cloud service.
const fs=require("node:fs/promises"),path=require("node:path");
const {constants}=require("node:fs");
const {validateId,MAX_FILE_BYTES}=require("./backup-storage.js");
async function directoryStore(directory){
 const root=await fs.realpath(directory);
 if(!(await fs.stat(root)).isDirectory())throw Error("Backup directory required");
 const filename=id=>path.join(root,validateId(id));
 return Object.freeze({
  async create(id,text){
   const target=filename(id);
   if(typeof text!=="string"||Buffer.byteLength(text,"utf8")>MAX_FILE_BYTES)throw Error("Invalid backup size");
   let file;
   try{file=await fs.open(target,constants.O_WRONLY|constants.O_CREAT|constants.O_EXCL,0o600)}
   catch(e){if(e.code==="EEXIST")return false;throw e}
   // On interruption leave an unverified object; never delete or overwrite it.
   try{await file.writeFile(text,"utf8");await file.sync()}finally{await file.close()}
   return true;
  },
  async read(id){
   // Reject symbolic links on supported POSIX systems; do not follow arbitrary paths.
   const file=await fs.open(filename(id),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
   try{const stat=await file.stat();
    if(!stat.isFile()||stat.size<=0||stat.size>MAX_FILE_BYTES)throw Error("Invalid backup file");
    const bytes=Buffer.alloc(stat.size);
    let offset=0;
    while(offset<bytes.length){const {bytesRead}=await file.read(bytes,offset,bytes.length-offset,offset);if(!bytesRead)throw Error("Incomplete backup file");offset+=bytesRead}
    if((await file.stat()).size!==stat.size)throw Error("Backup file changed during read");
    return new TextDecoder("utf-8",{fatal:true}).decode(bytes);
   }finally{await file.close()}
  }
 });
}
module.exports={directoryStore};
