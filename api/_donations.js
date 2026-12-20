const {createHash, randomUUID, timingSafeEqual} = require("node:crypto");
const {Resend} = require("resend");
const {feeds, sync} = require("./_donationFeeds");
const {requireAdmin} = require("./_auth");
const {initAdmin} = require("./firebase-admin");
const {emailLayout} = require("./_emailTemplates");
const {letter, letterText} = require("../src/utils/donationLetter");

const fail = (status, message) => Object.assign(new Error(message), {status});
const digest = value => createHash("sha256").update(value).digest();
const methods = ["Zelle", "Venmo", "Check", "ACH", "PayPal", "Cash", "Card", "Wire", "Other"];
const money = cents => (cents / 100).toLocaleString("en-US", {style: "currency", currency: "USD"});
function clean(value, max = 180) {
  if (value == null) return "";
  if (typeof value !== "string" || value.length > max) throw fail(400, "Invalid or oversized field.");
  return value.trim();
}

const sheetFields = ["firstName", "lastName", "organization", "type", "fees", "percent", "net",
  "status", "payment", "submittedBy", "contact", "deductionNote"];

function details(input) {
  const date = clean(input.date);
  const amount = String(input.amount);
  const cents = Math.round(Number(amount) * 100);
  const email = clean(input.email, 254).toLowerCase();
  if (!/^\d{4}-\d\d-\d\d$/.test(date) || !Number.isFinite(Date.parse(date)) ||
      new Date(date).toISOString().slice(0,10) !== date ||
      !/^\d{1,9}(\.\d{1,2})?$/.test(amount) || cents < 1 || !methods.includes(input.method)) {
    throw fail(400, "Check the date, payment method and positive USD amount.");
  }
  if (email && !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(email)) throw fail(400, "Enter one valid donor email.");
  return {date, cents, method: input.method, reference: clean(input.reference), email,
    name: clean(input.name), campaign: clean(input.campaign), notes: clean(input.notes, 2000),
    ...(input.sheet && {sheet: Object.fromEntries(sheetFields.map(key => [key, clean(input.sheet[key], 2000)]))})};
}

function linkedGifts(anchor, gifts) {
  const normalize = name => (name || "").trim().replace(/\s+/g, " ").toLowerCase();
  const emailProfiles = new Set(gifts.filter(gift => anchor.email && gift.email === anchor.email && gift.donorId).map(gift => gift.donorId));
  const profileId = anchor.donorId || (emailProfiles.size === 1 ? [...emailProfiles][0] : null);
  return gifts.filter(gift => {
    if (gift.id === anchor.id) return true;
    if (gift.donorId) return gift.donorId === profileId;
    if (anchor.email) return gift.email === anchor.email;
    return !anchor.donorId && !gift.email && normalize(anchor.name) && normalize(gift.name) === normalize(anchor.name);
  });
}

async function saveDonor(db, body, uid) {
  const email = clean(body.email, 254).toLowerCase();
  const address = clean(body.address, 500);
  if (email && !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(email)) throw fail(400, "Enter one valid donor email.");
  if (!Array.isArray(body.ids) || !body.ids.length || body.ids.length > 400) throw fail(400, "Review the gifts to update.");
  return db.runTransaction(async tx => {
    const snapshot = await tx.get(db.collection("donations"));
    const gifts = snapshot.docs.map(doc => ({...doc.data(), id: doc.id, ref: doc.ref}));
    const anchor = gifts.find(gift => gift.id === body.id);
    if (!anchor || anchor.version !== body.version) throw fail(409, "The donation changed. Refresh and review the donor again.");
    const matches = linkedGifts(anchor, gifts);
    const ids = new Set(body.ids);
    if (ids.size !== matches.length || matches.some(gift => !ids.has(gift.id))) {
      throw fail(409, "The donor’s gifts changed. Refresh and review the list again.");
    }
    if (matches.some(gift => ["Sending", "Unconfirmed"].includes(gift.mail))) {
      throw fail(409, "Resolve the pending email delivery before changing this donor’s contact information.");
    }
    if (email && gifts.some(gift => !ids.has(gift.id) && gift.email === email)) {
      throw fail(409, "That email already belongs to other gifts. Review the donor records before changing it.");
    }
    const donorId = anchor.donorId || matches.find(gift => gift.donorId)?.donorId || randomUUID();
    for (const gift of matches) {
      tx.update(gift.ref, {donorId, email, address, version: gift.version + 1, updatedBy: uid,
        updatedAt: new Date().toISOString(), ...(gift.mail === "Sent" && !gift.sentTo && {sentTo: gift.email})});
    }
    return {saved: true, updated: matches.length};
  });
}

function legacyLetter(gift) {
  const greeting = gift.name ? "Dear " + gift.name + "," : "Dear friend,";
  return greeting + "\n\nThank you for your gift of " + money(gift.cents) + " on " + gift.date +
    ". Your support helps us set another place at the Shabbat table and welcome new friends to Jewish life in the Colorado Rockies.\n\nWith gratitude,\nThe Backcountry Bayit team";
}

function currentDraft(gift) {
  return gift.mail === "Draft" && gift.draft === legacyLetter(gift) ? letter(gift) : gift.draft;
}

async function insert(db, rows, source, uid) {
  if (!Array.isArray(rows) || !rows.length || rows.length > 100) throw fail(400, "Send 1 to 100 donations.");
  const gifts = new Map();
  for (const row of rows) {
    const gift = details(row || {});
    const key = gift.reference || (source === "Manual" && clean(row.requestId));
    if (!key) throw fail(400, "Each import needs a unique transaction reference.");
    const id = digest(JSON.stringify([gift.method, gift.reference ? "ref" : "manual", key])).toString("hex");
    if (gifts.has(id)) throw fail(409, "Duplicate transaction reference in this batch.");
    gifts.set(id, gift);
  }
  const refs = [...gifts.keys()].map(id => db.collection("donations").doc(id));
  return db.runTransaction(async tx => {
    const snapshots = await tx.getAll(...refs);
    let added = 0;
    for (const snap of snapshots) {
      const gift = gifts.get(snap.id);
      if (snap.exists) {
        if (snap.get("cents") !== gift.cents || snap.get("date") !== gift.date) {
          throw fail(409, "An existing reference has a different date or amount. Review before importing.");
        }
        if (gift.sheet && !snap.get("sheet")) tx.update(snap.ref, {sheet: gift.sheet});
        continue;
      }
      tx.create(snap.ref, {...gift, source: gift.sheet ? "BCB Central" : source, createdBy: uid, createdAt: new Date().toISOString(),
        status: source === "Manual" ? "Received" : "Review", version: 1, draft: letter(gift), mail: "Draft"});
      added++;
    }
    return {added, skipped: refs.length - added, ...(gifts.size && [...gifts.values()].every(g => g.sheet) && {
      verified: refs.length, grossCents: [...gifts.values()].reduce((total, gift) => total + gift.cents, 0),
    })};
  });
}

async function change(db, body, uid) {
  if (typeof body.id !== "string" || !/^[a-f0-9]{64}$/.test(body.id)) throw fail(400, "Select a donation.");
  const ref = db.collection("donations").doc(body.id);
  const sending = body.action === "approve";
  if (sending && !process.env.RESEND_API_KEY) throw fail(503, "Email delivery is not configured.");
  const gift = await db.runTransaction(async tx => {
    const current = (await tx.get(ref)).data();
    if (!current || current.version !== body.version) throw fail(409, "Donation changed. Refresh and review again.");
    if (["Sending", "Unconfirmed"].includes(current.mail)) throw fail(409, "Verify the email delivery with Resend before further changes.");
    const now = new Date().toISOString();
    const update = {version: current.version + 1, updatedAt: now, updatedBy: uid};
    if (body.action === "mailed") {
      if (current.status !== "Received" || current.mail !== "Draft" || body.approved !== true) {
        throw fail(409, "Review the saved letter first.");
      }
      tx.update(ref, {...update, mail: "Mailed", draft: currentDraft(current), approvedBy: uid, approvedAt: now, submittedAt: now});
      return;
    }
    if (sending) {
      if (current.cents >= 25000 && (!current.name || !current.goodsStatement)) {
        throw fail(400, "Save the donor name and goods or services statement before issuing the acknowledgment.");
      }
      if (current.status !== "Received" || current.mail !== "Draft" || !current.email || !current.draft || body.approved !== true) {
        throw fail(409, "Review the saved letter and recipient before approval.");
      }
      tx.update(ref, {...update, mail: "Sending", draft: currentDraft(current), approvedBy: uid, approvedAt: now});
      return {...current, draft: currentDraft(current)};
    }
    if (!["Received", "Review", "Refunded", "Voided"].includes(body.status)) throw fail(400, "Invalid status.");
    const next = details({...body, email: current.email, method: body.method ?? current.method, reference: current.reference});
    if (["Sent", "Mailed"].includes(current.mail)) {
      tx.update(ref, {...update, status: body.status, method: next.method, notes: next.notes, campaign: next.campaign});
    } else {
      const draft = clean(body.draft, 6000);
      const goodsStatement = clean(body.goodsStatement, 1000);
      tx.update(ref, {...update, ...next, status: body.status, goodsStatement,
        draft: !draft || draft === letter(current) || draft === legacyLetter(current) ? letter(next) : draft});
    }
  });
  if (!sending) return {saved: true};
  let result;
  try {
    result = await new Resend(process.env.RESEND_API_KEY).emails.send({
      from: "Backcountry Bayit <noreply@bcbayit.org>", replyTo: "info@bcbayit.org", to: gift.email,
      subject: gift.cents >= 25000 ? "Backcountry Bayit contribution acknowledgment" : "Thank you for supporting Backcountry Bayit",
      ...emailLayout({category: "Donor appreciation", heading: gift.cents >= 25000 ? "Charitable contribution acknowledgment" : "Thank you for your donation",
        paragraphs: letterText(gift).split(/\n\n+/),
        details: gift.cents >= 25000 ? [["Donor", gift.name], ["Donation date", gift.date], ["Cash contribution", money(gift.cents) + " USD"]] : [],
        note: "Backcountry Bayit · PO Box 4531, Frisco, CO 80443 · EIN 93-4269107"}),
    }, {idempotencyKey: "thanks/" + ref.id + "/" + gift.version});
  } catch {
    result = null;
  }
  const accepted = result?.data?.id;
  const rejected = result?.error?.statusCode >= 400 && result.error.statusCode < 500;
  await ref.update({mail: accepted ? "Sent" : rejected ? "Draft" : "Unconfirmed",
    providerId: accepted || null, ...(accepted && {sentTo: gift.email}), submittedAt: accepted ? new Date().toISOString() : null, version: gift.version + 2});
  if (!accepted) throw fail(502, rejected ? "Provider rejected the letter. Check the address." : "Delivery uncertain. Check Resend before retrying.");
  return {sent: true};
}

async function receiveCentralBatch(db) {
  return db.runTransaction(async tx => {
    const snapshot = await tx.get(db.collection("donations").where("source", "==", "BCB Central"));
    const gifts = snapshot.docs.filter(doc => /^BCB-Central Donors and Grants row \d+$/.test(doc.get("reference")) &&
      doc.get("sheet")?.status === "Received");
    const grossCents = gifts.reduce((total, doc) => total + doc.get("cents"), 0);
    if (gifts.length !== 28 || grossCents !== 2983660 ||
        gifts.some(doc => !["Review", "Received"].includes(doc.get("status")))) {
      throw fail(409, "The BCB Central batch does not match the 28 reviewed gifts.");
    }
    let updated = 0;
    for (const doc of gifts) {
      if (doc.get("status") === "Received") continue;
      tx.update(doc.ref, {status: "Received", version: doc.get("version") + 1,
        updatedAt: new Date().toISOString(), updatedBy: "BCB Central batch reconciliation"});
      updated++;
    }
    return {updated, received: gifts.length, grossCents};
  });
}

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    const body = req.body || {};
    const secret = process.env.DONATION_IMPORT_KEY;
    if (req.method === "POST" && req.headers["x-donation-key"]) {
      if (!secret || secret.length < 32 || !timingSafeEqual(digest(secret), digest(String(req.headers["x-donation-key"])))) throw fail(401, "Invalid import key.");
      const db = initAdmin().firestore();
      if (body.action === "receiveCentralBatch") return res.json(await receiveCentralBatch(db));
      return res.json(await insert(db, body.rows, "API", "integration"));
    }
    const {admin, decoded} = await requireAdmin(req);
    const db = admin.firestore();
    if (req.method === "GET") {
      if (req.query?.summary === "1") {
        const pending = await db.collection("donations").where("status", "in", ["Review", "Received"]).select("status", "mail").get();
        return res.json({pending: pending.docs.filter(doc => doc.get("status") === "Review" || doc.get("mail") === "Draft").length});
      }
      const records = await db.collection("donations").orderBy("date", "desc").get();
      return res.json({gifts: records.docs.map(doc => {
        const gift = doc.data();
        return {id: doc.id, ...gift, draft: currentDraft(gift) ?? ""};
      }), methods,
        feeds: feeds(), importReady: Boolean(secret && secret.length >= 32), emailReady: Boolean(process.env.RESEND_API_KEY)});
    }
    if (req.method !== "POST") throw fail(405, "Method not allowed.");
    if (body.action === "saveDonor") return res.json(await saveDonor(db, body, decoded.uid));
    if (body.action === "sync") return res.json(await sync(db, body.source, insert, decoded.uid));
    if (body.action === "add") return res.json(await insert(db, [body], "Manual", decoded.uid));
    if (body.action === "import") return res.json(await insert(db, body.rows, "CSV", decoded.uid));
    if (["save", "approve", "mailed"].includes(body.action)) return res.json(await change(db, body, decoded.uid));
    throw fail(400, "Invalid action.");
  } catch (error) {
    return res.status(error.status || 500).json({error: error.status ? error.message : "Unable to complete the request. Refresh the ledger."});
  }
};
