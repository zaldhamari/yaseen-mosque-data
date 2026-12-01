import fs from "node:fs";
import path from "node:path";
import {validateMosqueDataset} from "./schema/mosqueDatasetValidation";
const data=JSON.parse(fs.readFileSync(path.join(__dirname,"../src/data/canadaMosques.json"),"utf8"));
const result=validateMosqueDataset(data,400);
if(!result.valid){console.error(JSON.stringify({status:"rejected",errors:result.errors}));process.exit(1);}
console.log(JSON.stringify({status:"accepted",records:data.mosques.length,generatedAt:data.scrapedAt}));
