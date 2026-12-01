const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const contract = require("../docs/shared-schema-contract.json");
const root = path.resolve(__dirname, "..");
const directory = fs.existsSync(path.join(root, "src/services/scheduleSchema.ts")) ? "src/services" : "scripts/schema";
for (const [file, expected] of Object.entries(contract.hashes)) {
 const actual=crypto.createHash("sha256").update(fs.readFileSync(path.join(root,directory,file))).digest("hex");
 if(actual!==expected) throw new Error(`Shared schema drift: ${file}. Review and synchronize both repositories and their contract manifests.`);
}
console.log(`Shared schema contract v${contract.version}: ${Object.keys(contract.hashes).length} files verified`);
