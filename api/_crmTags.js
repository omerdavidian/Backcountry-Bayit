const {createHash} = require("node:crypto");
const idPattern = /^[a-f0-9]{64}$/;
const fail = (status, message) => Object.assign(new Error(message), {status});

async function createTag(tags, name) {
  const label = typeof name === "string" ? name.trim().replace(/\s+/g, " ") : "";
  if (!label || label.length > 60) throw fail(400, "Enter a tag name of up to 60 characters.");
  const id = createHash("sha256").update(label.toLowerCase()).digest("hex");
  try {await tags.doc(id).create({name: label});}
  catch (error) {if (error.code !== 6) throw error;}
  return {id};
}

async function tagContacts(admin, db, tags, contacts, {tagId, ids, remove}) {
  if (typeof tagId !== "string" || !idPattern.test(tagId) || !Array.isArray(ids) || !ids.length ||
      ids.length > 300 || ids.some(id => typeof id !== "string" || !idPattern.test(id))) {
    throw fail(400, "Choose a tag and up to 300 contacts.");
  }
  const count = await db.runTransaction(async tx => {
    const [tag, ...people] = await tx.getAll(tags.doc(tagId), ...[...new Set(ids)].map(id => contacts.doc(id)));
    if (!tag.exists || people.some(person => !person.exists)) throw fail(404, "A tag or contact is missing. Refresh the CRM.");
    const field = admin.firestore.FieldValue;
    for (const person of people) {
      const ids = person.get("tagIds") || [];
      if (!remove && ids.length >= 50 && !ids.includes(tagId)) throw fail(400, "A contact can have up to 50 tags.");
      tx.update(person.ref, {tagIds: remove ? field.arrayRemove(tagId) : field.arrayUnion(tagId)});
    }
    return people.length;
  });
  return {updated: count};
}

module.exports = {createTag, tagContacts};
