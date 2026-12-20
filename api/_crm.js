const {createHash, randomBytes} = require("node:crypto");
const {Resend} = require("resend");
const {applyCors, requireAdmin} = require("./_auth");
const {initAdmin} = require("./firebase-admin");
const {emailLayout, SITE} = require("./_emailTemplates");

const {requestSignup, confirmSignup} = require("./_newsletter");
const {createTag, tagContacts} = require("./_crmTags");

const statuses = ["unverified", "subscribed", "unsubscribed"];
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const idPattern = /^[a-f0-9]{64}$/;
const clean = (value, max) => typeof value === "string" ? value.trim().slice(0, max) : "";
const contactId = email => createHash("sha256").update(email).digest("hex");
const fail = (status, message) => Object.assign(new Error(message), {status});
const fields = {name: 200, phone: 180, relationship: 800, sources: 3000, since: 600, rsvpStatus: 200};

async function importContacts(db, contacts, rows) {
  if (!Array.isArray(rows) || !rows.length || rows.length > 300) {
    throw fail(400, "Import between 1 and 300 contacts at a time.");
  }
  const unique = new Map();
  for (const [index, row] of rows.entries()) {
    const email = clean(row?.email, 255).toLowerCase();
    if (email.length > 254 || !emailPattern.test(email)) throw fail(400, `Invalid email on contact row ${index + 1}.`);
    const values = Object.fromEntries(Object.entries(fields).flatMap(([key, max]) => {
      const value = clean(row[key], max);
      return value ? [[key, value]] : [];
    }));
    unique.set(email, {...unique.get(email), ...values, email});
  }
  await db.runTransaction(async transaction => {
    const emails = [...unique.keys()];
    const refs = emails.map(email => contacts.doc(contactId(email)));
    const snapshots = await transaction.getAll(...refs);
    for (const [index, snapshot] of snapshots.entries()) {
      const email = emails[index];
      transaction.set(snapshot.ref, {
        ...unique.get(email),
        ...(!snapshot.exists && {status: "unverified", unsubscribeToken: randomBytes(32).toString("hex")}),
      }, {merge: true});
    }
  });
  return {imported: unique.size};
}

async function unsubscribe(req, res) {
  const token = req.query?.unsubscribe;
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Referrer-Policy", "no-referrer");
  if (typeof token !== "string" || !idPattern.test(token)) throw fail(400, "Invalid unsubscribe link.");
  if (req.method === "GET") {
    return res.status(200).send('<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Backcountry Bayit email preferences</title><main><h1>Backcountry Bayit email preferences</h1><form method="post"><button>Unsubscribe from community emails</button></form></main></html>');
  }
  if (req.method !== "POST") throw fail(405, "Method not allowed");
  const contacts = initAdmin().firestore().collection("crmContacts");
  const match = await contacts.where("unsubscribeToken", "==", token).limit(1).get();
  if (!match.empty) {
    const ref = match.docs[0].ref;
    const db = ref.firestore;
    const batch = db.batch();
    batch.update(ref, {status: "unsubscribed", consentUpdatedAt: new Date().toISOString(),
      consentReason: "Unsubscribe link", consentUpdatedBy: "recipient"});
    batch.delete(db.collection("crmNewsletterRequests").doc(ref.id));
    await batch.commit();
  }
  return res.status(200).send("You have unsubscribed from Backcountry Bayit community emails.");
}

async function sendCampaign(db, contacts, campaigns, body, uid) {
  const {ids, requestId} = body;
  const subject = clean(body.subject, 160);
  const message = clean(body.message, 10000);
  if (!subject || /[\r\n]/.test(subject) || !message || !/^[a-f0-9-]{36}$/.test(requestId ?? "") ||
      !Array.isArray(ids) || !ids.length || ids.length > 100 || ids.some(id => typeof id !== "string" || !idPattern.test(id))) {
    throw fail(400, "Provide a subject, message and 1 to 100 recipients.");
  }
  if (!process.env.RESEND_API_KEY) throw fail(503, "Email sending is not configured.");
  const unique = [...new Set(ids)];
  const ref = campaigns.doc(requestId);
  const snapshots = await db.runTransaction(async transaction => {
    const existing = await transaction.get(ref);
    if (existing.exists) throw fail(409, "This send has already been submitted. Check Campaign history.");
    const recipients = await transaction.getAll(...unique.map(id => contacts.doc(id)));
    if (recipients.some(contact => !contact.exists || contact.get("status") !== "subscribed")) {
      throw fail(409, "A recipient is no longer subscribed. Refresh the contact list and review your selection.");
    }
    transaction.create(ref, {subject, recipientCount: recipients.length, status: "submitting", createdAt: new Date().toISOString(), createdBy: uid});
    return recipients;
  });
  const payload = snapshots.map(snapshot => {
    const contact = snapshot.data();
    const url = `${SITE}/api/crm?unsubscribe=${contact.unsubscribeToken}`;
    const personalized = message.replace(/\[Name\]/g, () => contact.name || "friend");
    return {
      from: "Backcountry Bayit <noreply@bcbayit.org>",
      to: contact.email,
      replyTo: "info@bcbayit.org",
      subject,
      headers: {"List-Unsubscribe": `<${url}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click"},
      ...emailLayout({
        category: "Community email", heading: subject, paragraphs: [personalized],
        action: {label: "Unsubscribe from community emails", url},
        note: "Backcountry Bayit · PO Box 4531, Frisco, CO 80443 · info@bcbayit.org",
      }),
    };
  });
  const {data, error} = await new Resend(process.env.RESEND_API_KEY).batch.send(payload, {idempotencyKey: `bcb-crm/${requestId}`});
  if (error) {
    await ref.update({status: error.statusCode >= 400 && error.statusCode < 500 ? "rejected" : "unconfirmed"});
    throw fail(502, "Email submission failed. Review Campaign history before sending again.");
  }
  await ref.update({status: "submitted", acceptedCount: data.data.length});
  return {accepted: data.data.length};
}

module.exports = async function handler(req, res) {
  applyCors(req, res, "GET, POST, OPTIONS");
  res.setHeader("Cache-Control", "no-store");
  if (req.method === "OPTIONS") return res.status(200).end();
  try {
    if (req.query?.unsubscribe !== undefined) return await unsubscribe(req, res);
    if (req.query?.newsletter === "1") return await requestSignup(req, res, initAdmin().firestore());
    if (req.query?.confirmNewsletter !== undefined) return await confirmSignup(req, res, initAdmin().firestore());
    const {admin, decoded} = await requireAdmin(req);
    const db = admin.firestore();
    const contacts = db.collection("crmContacts");
    const campaigns = db.collection("crmCampaigns");
    const tags = db.collection("crmTags");
    if (req.method === "GET") {
      const [people, history, groups] = await Promise.all([contacts.orderBy("email").get(), campaigns.orderBy("createdAt", "desc").limit(25).get(), tags.orderBy("name").get()]);
      return res.json({
        contacts: people.docs.map(doc => {
          const {unsubscribeToken, ...contact} = doc.data();
          return {...contact, id: doc.id};
        }),
        tags: groups.docs.map(doc => ({id: doc.id, name: doc.get("name")})),
        campaigns: history.docs.map(doc => ({...doc.data(), id: doc.id})),
      });
    }
    if (req.method !== "POST") throw fail(405, "Method not allowed");
    const body = req.body || {};
    if (body.action === "createTag") return res.json(await createTag(tags, body.name));
    if (body.action === "tagContacts") return res.json(await tagContacts(admin, db, tags, contacts, body));
    if (body.action === "import") return res.json(await importContacts(db, contacts, body.rows));
    if (body.action === "send") return res.json(await sendCampaign(db, contacts, campaigns, body, decoded.uid));
    if (body.action === "consent" && typeof body.id === "string" && idPattern.test(body.id) && statuses.includes(body.status)) {
      const reason = clean(body.reason, 500);
      if (!reason) throw fail(400, "Record where the consent change came from.");
      await db.runTransaction(async tx => {
        const ref = contacts.doc(body.id);
        const current = await tx.get(ref);
        if (!current.exists) throw fail(404, "Contact not found.");
        if (current.get("status") === "unsubscribed" && body.status !== "unsubscribed") {
          throw fail(409, "This person must confirm a fresh newsletter signup.");
        }
        tx.update(ref, {status: body.status, consentReason: reason, consentUpdatedAt: new Date().toISOString(), consentUpdatedBy: decoded.uid});
        tx.delete(db.collection("crmNewsletterRequests").doc(body.id));
      });
      return res.json({saved: true});
    }
    throw fail(400, "Invalid CRM action");
  } catch (err) {
    if (!err.status) console.error("CRM request failed", err.code ?? err.name);
    return res.status(err.status || 500).json({error: err.status ? err.message : "Unexpected CRM error. Refresh before retrying."});
  }
};
