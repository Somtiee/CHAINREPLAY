// Read-only: finds the first block at which an address has code (eth_getCode bisection, 400 ms between requests). Usage: node bisect.mjs <address> <blockWithoutCode> <blockWithCode>
const RPC="https://beta-hub-8545.explorer-testnet.me"; let n=0;
async function rpc(method,params){ await new Promise(r=>setTimeout(r,400)); n++; const res=await fetch(RPC,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({jsonrpc:"2.0",id:1,method,params}),signal:AbortSignal.timeout(20000)}); if(res.status===403) throw new Error("403"); return (await res.json()); }
const [addr, lo0, hi0] = [process.argv[2], +process.argv[3], +process.argv[4]];
let lo=lo0, hi=hi0; // code absent at lo, present at hi
const has=async b=>{const r=await rpc("eth_getCode",[addr,"0x"+b.toString(16)]); if(r.error) throw new Error(r.error.message); return r.result!=="0x";};
console.log("lo",lo,await has(lo),"hi",hi,await has(hi));
while(hi-lo>1){const m=Math.floor((lo+hi)/2); if(await has(m)) hi=m; else lo=m;}
const blk=(await rpc("eth_getBlockByNumber",["0x"+hi.toString(16),false])).result;
console.log(JSON.stringify({address:addr,firstBlockWithCode:hi,timestamp:new Date(parseInt(blk.timestamp,16)*1000).toISOString(),txsInBlock:blk.transactions,requests:n}));
