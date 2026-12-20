const {createHash, randomBytes} = require("node:crypto");
const {Resend} = require("resend");
const {emailLayout, SITE} = require("./_emailTemplates");

const digest = value => createHash("sha256").update(value).digest("hex");
const error = (status, message) => Object.assign(new Error(message), {status});
const tokenFormat = /^[a-f0-9]{64}$/;
const interval = 15 * 60 * 1000;
const expiresIn = 24 * 60 * 60 * 1000;
const pendingResponse = {message: "Check your inbox for a confirmation link if this address still needs to subscribe."};

async function requestSignup(req, res, db) {
  if (req.method !== "POST") throw error(405, "Method not allowed");
  const email = typeof req.body?.email === "string" ? req.body.email.trim().toLowerCase() : "";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 || req.body?.consent !== true) {
    throw error(400, "Enter a valid email address and agree to receive community emails.");
  }
  const now = Date.now();
  const token = randomBytes(32).toString("hex");
  const tokenHash = digest(token);
  const id = digest(email);
  const contact = db.collection("crmContacts").doc(id);
  const pending = db.collection("crmNewsletterRequests").doc(id);
  const ip = String(req.headers["x-vercel-forwarded-for"] || req.headers["x-forwarded-for"] || req.socket?.remoteAddress || "unknown").split(",")[0].trim();
  const throttle = db.collection("crmNewsletterLimits").doc(digest(ip));
  const shouldSend = await db.runTransaction(async tx => {
    const [person, request, rate] = await tx.getAll(contact, pending, throttle);
    if (person.get("status") === "subscribed" || request.get("requestedAt") > now - interval) return false;
    const count = rate.get("windowStart") > now - interval ? rate.get("count") : 0;
    if (count >= 8) throw error(429, "Too many requests. Please try again in 15 minutes.");
    tx.set(throttle, {count: count + 1, windowStart: count ? rate.get("windowStart") : now, purgeAt: new Date(now + expiresIn)});
    tx.set(pending, {tokenHash, email, requestedAt: now, expiresAt: now + expiresIn, purgeAt: new Date(now + expiresIn)});
    return true;
  });
  if (!shouldSend) return res.status(202).json(pendingResponse);

  const subject = "Confirm your Backcountry Bayit newsletter signup";
  const url = `${SITE}/api/crm?confirmNewsletter=${token}`;
  try {
    const {error: mailError} = await new Resend(process.env.RESEND_API_KEY).emails.send({
      from: "Backcountry Bayit <noreply@bcbayit.org>", to: email, subject,
      ...emailLayout({
        category: "Newsletter", heading: subject,
        paragraphs: ["Confirm that you want community news and event updates from Backcountry Bayit."],
        action: {label: "Confirm newsletter signup", url},
        note: "This link expires in 24 hours. If you did not sign up, you can ignore this email.",
      }),
    }, {idempotencyKey: `newsletter/${tokenHash}`});
    if (mailError) throw new Error("Confirmation email failed");
  } catch {
    await db.runTransaction(async tx => {
      const current = await tx.get(pending);
      if (current.get("tokenHash") === tokenHash) tx.delete(pending);
    });
    throw error(503, "The confirmation email could not be sent. Please try again later.");
  }
  return res.status(202).json(pendingResponse);
}

function confirmationPage(res, status, title, content) {
  return res.status(status).send(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title><style>body{margin:0;background:#eef4ed;color:#193522;font:1rem system-ui}main{max-width:34rem;margin:10vh auto;padding:2rem}button{background:#225b3a;color:white;padding:.8rem;border:0;border-radius:.4rem;font:inherit}a{color:#225b3a}</style><main><h1>${title}</h1>${content}</main></html>`);
}

async function confirmSignup(req, res, db) {
  const token = req.query.confirmNewsletter;
  res.setHeader("Referrer-Policy", "no-referrer");
  if (typeof token !== "string" || !tokenFormat.test(token)) throw error(400, "Invalid confirmation link.");
  if (req.method === "GET") {
    return confirmationPage(res, 200, "Confirm your newsletter signup",
      '<p>Receive community news and event updates from Backcountry Bayit. Unsubscribe at any time. <a href="/privacy">Privacy policy</a></p><form method="post"><button>Confirm subscription</button></form>');
  }
  if (req.method !== "POST") throw error(405, "Method not allowed");
  const tokenHash = digest(token);
  const matches = await db.collection("crmNewsletterRequests").where("tokenHash", "==", tokenHash).limit(1).get();
  const match = matches.docs[0];
  const confirmed = match ? await db.runTransaction(async tx => {
    const request = await tx.get(match.ref);
    if (request.get("tokenHash") !== tokenHash || request.get("expiresAt") <= Date.now()) return false;
    const email = request.get("email");
    const ref = db.collection("crmContacts").doc(digest(email));
    const contact = await tx.get(ref);
    const timestamp = new Date().toISOString();
    const join = value => [...new Set([...(value || "").split(", ").filter(Boolean), "Newsletter signup"])].join(", ");
    const since = contact.get("since");
    tx.set(ref, {
      email, status: "subscribed", consentReason: "Confirmed website newsletter signup",
      consentUpdatedAt: timestamp, consentUpdatedBy: "newsletter", consentVersion: "newsletter-v1", consentRequestedAt: request.get("requestedAt"),
      relationship: join(contact.get("relationship")), sources: join(contact.get("sources")),
      ...(!since || since.startsWith("Date unavailable") ? {since: `${timestamp.slice(0, 10)} · Website newsletter signup`} : {}),
      ...(!contact.get("unsubscribeToken") ? {unsubscribeToken: randomBytes(32).toString("hex")} : {}),
    }, {merge: true});
    tx.delete(match.ref);
    return true;
  }) : false;
  return confirmed
    ? confirmationPage(res, 200, "You’re subscribed", '<p>You’ll receive community news from Backcountry Bayit.</p><p><a href="/">Visit Backcountry Bayit</a></p>')
    : confirmationPage(res, 410, "This link is no longer active", '<p>If you still need to subscribe, <a href="/newsletter">request a new confirmation email</a>.</p>');
}

module.exports = {requestSignup, confirmSignup};
