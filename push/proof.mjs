// Deletes the cleaning photos that are more than 7 days old, for every family. The app does this too, but only while a board is
// open somewhere, and it cannot find photos whose task was deleted or whose family code was changed.
export const KEEP = 7 * 864e5;
export async function cleanProof(db, now) {
  let n = 0;
  for (const fam of await db.collection('families').listDocuments()) {
    const old = await fam.collection('proof').where('at', '<=', new Date(now - KEEP)).limit(300).select().get();
    for (const d of old.docs) { await d.ref.delete(); n++; }
  }
  return n;
}
