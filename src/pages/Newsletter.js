import React, {useState} from "react";
import {Alert, Button, Container, Form} from "react-bootstrap";

export default function Newsletter() {
  const [email, setEmail] = useState("");
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);

  async function subscribe(event) {
    event.preventDefault();
    setBusy(true);
    setNotice(null);
    try {
      const response = await fetch("/api/crm?newsletter=1", {
        method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify({email, consent}),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      setNotice({variant: "success", message: result.message});
      setEmail("");
      setConsent(false);
    } catch (error) {
      setNotice({variant: "danger", message: error.message || "Signup is unavailable. Please try again."});
    } finally {
      setBusy(false);
    }
  }

  return <Container as="section" className="py-5">
    <div className="mx-auto p-4 p-md-5 rounded-4 border bg-light" style={{maxWidth: "42rem"}}>
      <h1>Backcountry Bayit newsletter</h1>
      <p className="lead">Get community news, Shabbat dinners, and upcoming events from the Bayit in Frisco.</p>
      <p>Enter your own email. The confirmation link expires after 24 hours. Signing up is separate from event registration. <a href="/privacy">Privacy &amp; cookies</a> · <a href="/terms">Terms of use</a></p>
      {notice && <Alert variant={notice.variant}>{notice.message}</Alert>}
      <Form onSubmit={subscribe}>
        <Form.Group controlId="newsletter-email" className="mb-3">
          <Form.Label>Email address</Form.Label>
          <Form.Control required type="email" maxLength={254} autoComplete="email" value={email} onChange={event => setEmail(event.target.value)} />
        </Form.Group>
        <Form.Check id="newsletter-consent" required className="mb-3"
          label="I want to receive community emails from Backcountry Bayit. I can unsubscribe at any time."
          checked={consent} onChange={event => setConsent(event.target.checked)} />
        <Button type="submit" disabled={busy}>{busy ? "Requesting confirmation…" : "Sign up for community emails"}</Button>
      </Form>
    </div>
  </Container>;
}
