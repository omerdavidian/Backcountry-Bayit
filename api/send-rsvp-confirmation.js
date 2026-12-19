// RSVP email sending is a privileged action. Keeping it behind manager
// authentication prevents this API from being abused as a phishing relay.
const {applyCors, requireManager} = require("./_auth");

const {rsvpEmail} = require("./_emailTemplates");

const validEmail = (value) => typeof value === "string" &&
  /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) && value.length <= 254;

module.exports = async function handler(req, res) {
  applyCors(req, res);
  if (req.method === "OPTIONS") return res.status(200).end();
  if (req.method !== "POST") return res.status(405).json({error: "Method not allowed"});

  let admin;
  try {
    ({admin} = await requireManager(req));
  } catch (error) {
    return res.status(error.status || 401).json({error: error.message || "Unauthorized"});
  }

  const {eventData, status} = req.body || {};
  const id = req.body?.rsvpId || req.body?.rsvpData?.id;
  if (typeof id !== "string" || !id || id.includes("/") || !eventData?.id || !["approved", "pending", "waitlist"].includes(status)) {
    return res.status(400).json({error: "Invalid RSVP email request"});
  }

  const rsvpData = (await admin.firestore().collection("rsvps").doc(id).get()).data();
  if (!rsvpData || rsvpData.eventId !== eventData.id || rsvpData.status !== status) {
    return res.status(409).json({error: "Refresh the RSVP before sending."});
  }
  const recipients = new Set([rsvpData.email]);
  if (Array.isArray(rsvpData.attendees)) {
    rsvpData.attendees.forEach((attendee) => recipients.add(attendee && attendee.email));
  }
  const to = [...recipients].filter(validEmail);
  if (to.length === 0 || to.length > 12) {
    return res.status(400).json({error: "A valid recipient list is required"});
  }
  if (!process.env.RESEND_API_KEY) {
    return res.status(500).json({error: "Email service not configured"});
  }

  const party = [rsvpData, ...(rsvpData.attendees || [])];

  try {
    const {Resend} = require("resend");
    const resend = new Resend(process.env.RESEND_API_KEY);
    const senderEmail = process.env.SENDER_EMAIL || "info@bcbayit.org";
    const senderName = process.env.SENDER_NAME || "Backcountry Bayit";
    const {data, error} = await resend.batch.send(to.map(address => ({
      from: `${senderName} <${senderEmail}>`, to: address,
      ...rsvpEmail({
        name: party.find(person => person.email === address)?.firstName || "Guest",
        event: eventData, status, guests: party.length,
      }), replyTo: process.env.REPLY_TO || "info@bcbayit.org",
    })));
    if (error) {
      console.error("RSVP email provider error:", error.name);
      return res.status(502).json({error: "Email provider rejected the request"});
    }
    return res.status(200).json({success: true, id: data?.data?.[0]?.id});
  } catch (error) {
    console.error("RSVP email error:", error.message);
    return res.status(500).json({error: "Failed to send email"});
  }
};
