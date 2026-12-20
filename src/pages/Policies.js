import React, {useState} from "react";
import {Link} from "react-router-dom";

const contact = <a href="mailto:info@bcbayit.org">info@bcbayit.org</a>;

function Privacy() {
  const [result, setResult] = useState("");
  function forget() {
    try {
      localStorage.removeItem("bcb_user_info");
      localStorage.removeItem("bcb_rsvp_opt_in");
      setResult("Saved RSVP details cleared in this browser. Your registration is unchanged.");
    } catch {
      setResult("Browser storage is unavailable. Clear site data in your browser settings.");
    }
  }
  return <>
    <p className="lead">Registering adds your party to the event list. It never signs you or your guests up for the newsletter.</p>
    <h2>Event registration</h2>
    <p>Backcountry Bayit, a 501(c)(3) public charity in Frisco, Colorado, collects each person’s name and email to manage attendance, prevent duplicate bookings and send event updates. A phone number is optional for coordinating the event. We don’t use these numbers for marketing texts.</p>
    <p>If someone registers you, we get your information from them. The person holding the private RSVP link can see and change party details, including guest contact information and meal notes. The link lasts 24 hours. You can ask us directly to change or remove your information.</p>
    <p>Attending a Jewish community event may suggest religious beliefs. Meal notes can reveal health or religious information. Share only what the hosts need. Managers and administrators can view and export guest lists, including past events. Keep meal notes limited to meal planning.</p>
    <h2>Newsletter and email list</h2>
    <p>For online signup, we record your email, request and confirmation times and subscription choice. Confirm within 24 hours. Use the unsubscribe link in a community email or contact us to stop. Event logistics and account messages are separate.</p>
    <p>Administrators can also import contacts, including phone, event history, source and group tags. Imports alone don’t subscribe anyone. Staff can record a separate opt-in and its source. We keep opt-out records to avoid sending unwanted mail.</p>
    <h2>Contact and staff accounts</h2>
    <p>The contact form opens your email app. We use messages you send to answer you. Staff account information includes email, name, phone, birthday, role, invitation and sign-in history. We use it for profiles, access and account support.</p>
    <h2>Cookies and browser storage</h2>
    <p>Cloudflare and Vercel deliver and protect this site. They may process IP addresses, requested pages, browser details and performance data. Cloudflare may use security cookies and measure page performance. We use hashed identifiers to limit repeated requests.</p>
    <p>Firebase uses browser storage for sign-in. The dashboard remembers the current tab during your session. If you choose to save an RSVP, this browser keeps the primary guest’s name, email and phone until cleared. Avoid saving on shared devices.</p>
    <button type="button" className="btn btn-outline-primary" onClick={forget}>Clear saved RSVP details</button>
    <p role="status">{result}</p>
    <p>You can also clear or block site data in your browser. This may sign you out. Browser autofill has its own settings.</p>
    <h2>Donations</h2>
    <p>Administrators record donor names, email addresses, gift amounts, dates, payment methods, references and campaigns for bookkeeping and thank-you letters. These details may come from payment providers or bank records. Gifts do not enroll you in community emails. Financial records may need to be retained for reporting.</p>
    <h2>Providers and retention</h2>
    <p>Google Firebase stores records and handles authentication. Resend delivers emails. Google Calendar provides event listings. External services such as OneTable, PayPal and Venmo handle information you give them under their own policies.</p>
    <p>RSVPs may remain on past event lists. Expiring a link does not erase the underlying registration or request. We also keep email delivery, consent and administrative records. Contact us to request deletion. Some records may need to remain for legal obligations, security or opt-outs.</p>
    <h2>Choices and requests</h2>
    <p>Email {contact} to access, correct, copy or delete information, withdraw consent, object to use, or appeal a decision. Include the relevant address and event, with no passwords or medical details. We may verify your identity. Rights vary by location.</p>
    <p>Write to Backcountry Bayit, PO Box 4531, Frisco, CO 80443.</p>
    <p>Our forms are intended for adults. Please contact us if a child’s personal information was provided so we can review and remove it.</p>
  </>;
}

function Terms() {
  return <>
    <p className="lead">Use Backcountry Bayit’s website to find events, manage your party and choose which community emails to receive.</p>
    <p>Backcountry Bayit is a 501(c)(3) public charity under section 509(a)(2). Our EIN is 93-4269107. Mail reaches us at PO Box 4531, Frisco, CO 80443.</p>
    <h2>Registering for an event</h2>
    <p>Use accurate details and a different email for each guest. Share our privacy policy and get permission before registering anyone else, including for any phone or meal information. If someone prefers, they can register separately. Contact us about family registrations before submitting children’s details.</p>
    <p>Check the event instructions for any separate OneTable registration. Pending and waitlisted requests do not guarantee a seat. Check for changes before traveling. Use your private link to update or cancel, or request a fresh link through Manage my RSVP.</p>
    <h2>At the table</h2>
    <p>Let the hosts know directly about severe allergies before attending. A note on a form cannot guarantee an allergen-free environment. Respect other guests and keep private venue details confidential.</p>
    <h2>Email and account access</h2>
    <p>Use your own address for <Link to="/newsletter">newsletter signup</Link>. You can unsubscribe at any time. Keep passwords and private links to yourself. Staff may use guest information only for authorized event work. Do not reuse guest lists for promotions.</p>
    <h2>Other services and questions</h2>
    <p>External registration, donation and calendar services have their own terms. For help with a registration, payment or these terms, email {contact}.</p>
  </>;
}

export default function Policies({terms = false}) {
  return <article className="container py-5" style={{maxWidth: "46rem", lineHeight: 1.7}}>
    <h1>{terms ? "Terms of use" : "Privacy & cookies"}</h1>
    <p className="text-muted">December 19, 2026 · <Link to={terms ? "/privacy" : "/terms"}>{terms ? "Privacy & cookies" : "Terms of use"}</Link></p>
    {terms ? <Terms /> : <Privacy />}
  </article>;
}
