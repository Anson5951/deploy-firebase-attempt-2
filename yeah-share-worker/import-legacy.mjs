import { identifySnapshot, legacyId } from './snapshot.mjs';

// Read the Firebase export on stdin. Only existing IDs and fingerprints are printed.
const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);
const legacyShares = JSON.parse(Buffer.concat(chunks).toString('utf8')) ?? {};
for (const [id, snapshot] of Object.entries(legacyShares).sort()) {
    if (!legacyId.test(id)) continue;
    const share = await identifySnapshot(snapshot);
    if (!share) continue;
    console.log(`INSERT INTO yeah_shares (prefix, fingerprint, id) VALUES ('${share.prefix}', '${share.fingerprint}', '${id}') ON CONFLICT DO NOTHING;`);
}
