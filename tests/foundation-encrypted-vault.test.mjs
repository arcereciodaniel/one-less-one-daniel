import test from "node:test";
import assert from "node:assert/strict";
import {unlockLabVault} from "../src/foundation/local/encrypted-vault.mjs";
const password="synthetic-test-only-passphrase";
const identity={profile:"daniel",scope:"lab",password};
const state={profile:"daniel",scope:"lab",format:1,revision:2,generation:7,confirmed:"synthetic-confirmed",pending:{id:"synthetic-pending",raw:"synthetic-unsynced"},queued:{raw:"synthetic-newer-draft"}};
test("F5.3.1: encrypted state survives reopen without losing pending or queued data",async()=>{
 const a=await unlockLabVault(identity),e=await a.seal(state),e2=await a.seal(state);
 assert.notEqual(e.iv,e2.iv);assert.notEqual(e.ciphertext,e2.ciphertext);assert(!JSON.stringify(e).includes("synthetic-unsynced"));
 a.lock();await assert.rejects(a.open(e,{expectedGeneration:7}),/locked/);
 const b=await unlockLabVault({...identity,salt:a.salt});
 assert.deepEqual(await b.open(e,{expectedGeneration:7}),state);b.lock();
});
test("F5.3.1: incorrect password, identity, generation and modified ciphertext fail closed",async()=>{
 const a=await unlockLabVault(identity),e=await a.seal(state);
 await assert.rejects(a.open(e,{expectedGeneration:8}),/metadata/);
 await assert.rejects(a.open({...e,generation:8},{expectedGeneration:8}),/authentication/);
 const other=await unlockLabVault({...identity,profile:"glory",salt:a.salt});
 await assert.rejects(other.open(e,{expectedGeneration:7}),/metadata/);
 await assert.rejects(other.open({...e,profile:"glory"},{expectedGeneration:7}),/authentication/);
 const wrong=await unlockLabVault({...identity,password:"incorrect-synthetic-passphrase",salt:a.salt});
 await assert.rejects(wrong.open(e,{expectedGeneration:7}),/authentication/);
 const modified={...e,ciphertext:(e.ciphertext[0]==="A"?"B":"A")+e.ciphertext.slice(1)};
 await assert.rejects(a.open(modified,{expectedGeneration:7}),/authentication/);
 assert.deepEqual(await a.open(e,{expectedGeneration:7}),state);
 a.lock();other.lock();wrong.lock();
});
test("F5.3.1: production and invalid states are denied, locked session cannot seal",async()=>{
 await assert.rejects(unlockLabVault({...identity,scope:"production"}),/identity/);
 await assert.rejects(unlockLabVault({...identity,password:"short"}),/passphrase/);
 const a=await unlockLabVault(identity);
 await assert.rejects(a.seal({...state,profile:"glory"}),/identity/);
 await assert.rejects(a.seal({...state,generation:-1}),/identity/);
 a.lock();await assert.rejects(a.seal(state),/locked/);
});
