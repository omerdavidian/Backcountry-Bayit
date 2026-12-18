import React, {useEffect, useState} from "react";
import {Alert, Button, Form, Modal, Table} from "react-bootstrap";
import {FaEnvelope, FaFileImport} from "react-icons/fa";
import {authorizedFetch} from "../utils/apiClient";
import "./CommunityCRM.css";

const statuses = {unverified: "Unverified", subscribed: "Subscribed", unsubscribed: "Unsubscribed"};
const columns = {"Name": "name", "Email": "email", "Phone": "phone", "Relationship to BCB": "relationship",
  "Sources": "sources", "Contact since / source": "since", "OneTable RSVP status": "rsvpStatus"};

function parseContacts(text) {
  const rows = (text.replace(/^\uFEFF/, "").match(/(?:"(?:[^"]|"")*"|[^,\r\n"]*)(?:,|\r?\n|$)/g) || []);
  const records = [];
  let row = [];
  for (const cell of rows) {
    if (!cell) continue;
    const value = cell.replace(/[,\r\n]+$/, "");
    row.push(value.startsWith('"') ? value.slice(1, -1).replace(/""/g, '"') : value);
    if (!cell.endsWith(",")) {records.push(row); row = [];}
  }
  const [headers, ...data] = records;
  if (!headers?.some(header => header.trim().toLowerCase() === "email")) throw new Error("Choose a Contacts CSV with an Email column.");
  const keys = headers.map(header => Object.keys(columns).find(name => name.toLowerCase() === header.trim().toLowerCase()));
  return data.filter(record => record.some(Boolean)).map(record =>
    Object.fromEntries(keys.flatMap((key, i) => key ? [[columns[key], record[i] ?? ""]] : []))
  );
}

async function request(body) {
  const response = await authorizedFetch("/api/crm", body ? {method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(body)} : undefined);
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "The CRM request failed.");
  return result;
}

export default function CommunityCRM() {
  const [data, setData] = useState({contacts: [], campaigns: []});
  const [busy, setBusy] = useState("Loading contacts");
  const [notice, setNotice] = useState(null);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [source, setSource] = useState("");
  const [view, setView] = useState("contacts");
  const [selected, setSelected] = useState(new Set());
  const [dialog, setDialog] = useState(null);
  const [draft, setDraft] = useState({subject: "", message: ""});
  const [review, setReview] = useState(false);
  const [consent, setConsent] = useState({status: "", reason: ""});

  useEffect(() => {
    let active = true;
    request().then(result => {if (active) setData(result);})
      .catch(error => {if (active) setNotice({variant: "danger", text: error.message});})
      .finally(() => {if (active) setBusy("");});
    return () => {active = false;};
  }, []);

  async function perform(label, operation) {
    setBusy(label);
    setNotice(null);
    try {await operation();}
    catch (error) {setNotice({variant: "danger", text: error.message});}
    finally {setBusy("");}
  }

  const sources = [...new Set(data.contacts.flatMap(person => (person.relationship || "").split(", ").filter(Boolean)))].sort();
  const query = search.trim().toLowerCase();
  const people = data.contacts.filter(person =>
    (!status || person.status === status) &&
    (!source || (person.relationship || "").split(", ").includes(source)) &&
    [person.name, person.email, person.phone, person.since, person.sources].some(value => (value || "").toLowerCase().includes(query))
  );
  const recipients = data.contacts.filter(person => selected.has(person.id) && person.status === "subscribed");
  const subscribed = data.contacts.filter(person => person.status === "subscribed").length;
  const selectable = people.filter(person => person.status === "subscribed");
  const allVisibleSelected = selectable.length > 0 && selectable.every(person => selected.has(person.id));

  function toggle(ids, checked) {
    setSelected(previous => {
      const next = new Set(previous);
      ids.forEach(id => checked ? next.add(id) : next.delete(id));
      return next;
    });
  }

  function importFile(event) {
    const file = event.target.files[0];
    event.target.value = "";
    if (!file) return;
    perform("Importing contacts", async () => {
      if (file.size > 1024 * 1024) throw new Error("Choose a Contacts CSV under 1 MB.");
      const rows = parseContacts(await file.text());
      const result = await request({action: "import", rows});
      setData(await request());
      setNotice({variant: "success", text: `Imported or refreshed ${result.imported} contacts.`});
    });
  }

  function send() {
    const payload = {action: "send", ids: recipients.map(person => person.id), ...draft, requestId: dialog.requestId};
    setDialog(null);
    perform("Submitting campaign", async () => {
      try {
        const result = await request(payload);
        setDraft({subject: "", message: ""});
        setSelected(new Set());
        setNotice({variant: "success", text: `Email submitted for ${result.accepted} recipients.`});
      } finally {
        setView("history");
        setData(await request());
      }
    });
  }

  return <section className="community-crm" aria-labelledby="crm-title">
    <header className="crm-header">
      <div><h2 id="crm-title">Community CRM</h2><p>Manage your community contacts and send email updates.</p></div>
      <div className="crm-actions">
        <label className={`btn btn-outline-secondary ${busy ? "disabled" : ""}`}>
          <FaFileImport aria-hidden="true" /> Import contacts CSV
          <input type="file" accept=".csv,text/csv" onChange={importFile} disabled={Boolean(busy)} className="visually-hidden" aria-label="Import contacts CSV" />
        </label>
        <Button disabled={Boolean(busy) || !recipients.length || recipients.length > 100} onClick={() => {setReview(false); setDialog({type: "compose", requestId: window.crypto.randomUUID()});}}>
          <FaEnvelope aria-hidden="true" /> Compose email{recipients.length ? ` (${recipients.length})` : ""}
        </Button>
      </div>
    </header>
    <div className="crm-summary">
      <div><strong>{data.contacts.length}</strong> contacts</div>
      <div><strong>{subscribed}</strong> subscribed</div>
      <div><strong>{data.contacts.filter(person => person.status === "unverified").length}</strong> unverified</div>
      <div><strong>{data.contacts.filter(person => person.status === "unsubscribed").length}</strong> unsubscribed</div>
    </div>
    {notice && <Alert variant={notice.variant} dismissible onClose={() => setNotice(null)}>{notice.text}</Alert>}
    {busy && <p role="status">{busy}…</p>}
    <nav className="crm-tabs" aria-label="CRM sections">
      <button type="button" aria-current={view === "contacts" ? "page" : undefined} onClick={() => setView("contacts")}>Contacts</button>
      <button type="button" aria-current={view === "history" ? "page" : undefined} onClick={() => setView("history")}>Campaign history</button>
    </nav>
    {view === "contacts" ? <>
      <div className="crm-filters">
        <Form.Control aria-label="Search contacts" placeholder="Search name, email, phone or source" type="search" value={search} onChange={e => setSearch(e.target.value)} />
        <Form.Select aria-label="Email consent" value={status} onChange={e => setStatus(e.target.value)}>
          <option value="">All consent statuses</option>{Object.entries(statuses).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </Form.Select>
        <Form.Select aria-label="Relationship" value={source} onChange={e => setSource(e.target.value)}>
          <option value="">All relationships</option>{sources.map(value => <option key={value}>{value}</option>)}
        </Form.Select>
      </div>
      <p className="crm-selection" aria-live="polite">{people.length} results{recipients.length ? ` / ${recipients.length} selected` : ""}.
        {" "}{recipients.length > 100 ? "Select up to 100 contacts per email." : "Only subscribed contacts can receive campaigns."}
        {recipients.length > 0 && <button type="button" onClick={() => setSelected(new Set())}>Clear selection</button>}
      </p>
      <Table responsive hover className="crm-table">
        <thead><tr><th><Form.Check aria-label="Select visible subscribed contacts" disabled={!selectable.length} checked={allVisibleSelected}
          onChange={e => toggle(selectable.map(person => person.id), e.target.checked)} /></th>
          <th>Contact</th><th>Contact since / source</th><th>Relationship</th><th>Email consent</th></tr></thead>
        <tbody>{people.map(person => <tr key={person.id}>
          <td><Form.Check aria-label={`Select ${person.email}`} disabled={person.status !== "subscribed"} checked={selected.has(person.id) && person.status === "subscribed"} onChange={e => toggle([person.id], e.target.checked)} /></td>
          <td><strong>{person.name || person.email}</strong><small>{person.email}</small>{person.phone && <small>{person.phone}</small>}</td>
          <td>{person.since || "Date unavailable"}{person.sources && <details><summary>All sources</summary>{person.sources}</details>}</td>
          <td>{person.relationship || "—"}{person.rsvpStatus && <small>OneTable RSVP: {person.rsvpStatus}</small>}</td>
          <td><button type="button" disabled={Boolean(busy)} className={`crm-consent crm-${person.status}`} aria-label={`Edit email consent for ${person.email}: ${statuses[person.status]}`}
            onClick={() => {setConsent({status: person.status, reason: ""}); setDialog({type: "consent", person});}}>{statuses[person.status]}</button>
          </td>
        </tr>)}</tbody>
      </Table>
      {!people.length && !busy && <p className="crm-empty">{data.contacts.length ? "No contacts match the current filters." : "Import the Contacts tab from the master Google Sheet as a CSV to get started."}</p>}
    </> : <>
      <Table responsive className="crm-table"><thead><tr><th>Subject</th><th>Submitted</th><th>Recipients</th><th>Status</th></tr></thead>
        <tbody>{data.campaigns.map(campaign => <tr key={campaign.id}><td>{campaign.subject}</td><td>{new Date(campaign.createdAt).toLocaleString()}</td>
          <td>{campaign.acceptedCount ?? campaign.recipientCount}</td><td className="text-capitalize">{campaign.status}</td></tr>)}</tbody></Table>
      {!data.campaigns.length && <p className="crm-empty">No campaigns yet.</p>}
    </>}

    {dialog?.type === "consent" && <Modal show onHide={() => setDialog(null)} centered>
      <Form onSubmit={e => {
        e.preventDefault();
        const id = dialog.person.id;
        setDialog(null);
        perform("Saving consent", async () => {
          await request({action: "consent", id, ...consent});
          toggle([id], false);
          setData(await request());
          setNotice({variant: "success", text: "Email consent updated."});
        });
      }}>
        <Modal.Header closeButton><Modal.Title>Email consent</Modal.Title></Modal.Header>
        <Modal.Body><p>{dialog.person.email}</p>
          {dialog.person.consentReason && <p>Last recorded source: {dialog.person.consentReason}</p>}
          <Form.Group className="mb-3"><Form.Label htmlFor="crm-status">Status</Form.Label>
            <Form.Select id="crm-status" value={consent.status} onChange={e => setConsent({...consent, status: e.target.value})}>
              {Object.entries(statuses).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </Form.Select>
          </Form.Group>
          <Form.Group><Form.Label htmlFor="crm-reason">Where was consent recorded?</Form.Label>
            <Form.Control id="crm-reason" required maxLength={500} value={consent.reason} onChange={e => setConsent({...consent, reason: e.target.value})} />
            <Form.Text>Choose Subscribed only when the contact opted in to community emails.</Form.Text>
          </Form.Group>
        </Modal.Body><Modal.Footer><Button type="submit" disabled={!consent.reason.trim() || Boolean(busy)}>Save consent</Button></Modal.Footer>
      </Form>
    </Modal>}
    {dialog?.type === "compose" && <Modal show size="lg" onHide={() => setDialog(null)} centered scrollable>
      <Modal.Header closeButton><Modal.Title>{review ? "Review email" : "Compose community email"}</Modal.Title></Modal.Header>
      <Modal.Body>
        <p>{recipients.length} subscribed recipients</p>
        {review ? <>
          <details><summary>View recipients</summary><ul>{recipients.map(person => <li key={person.id}>{person.email}</li>)}</ul></details>
          <h3 className="mt-3">{draft.subject}</h3><p className="crm-preview">{draft.message.replace(/\[Name\]/g, () => recipients[0]?.name || "friend")}</p>
          <p className="text-muted">Each recipient gets their own email with an unsubscribe link.</p>
        </> : <>
          <Form.Group className="mb-3"><Form.Label htmlFor="crm-subject">Subject</Form.Label>
            <Form.Control id="crm-subject" value={draft.subject} maxLength={160} onChange={e => setDraft({...draft, subject: e.target.value})} /></Form.Group>
          <Form.Group><Form.Label htmlFor="crm-message">Message</Form.Label>
            <Form.Control id="crm-message" as="textarea" rows={9} value={draft.message} maxLength={10000} onChange={e => setDraft({...draft, message: e.target.value})} />
            <Form.Text>Use [Name] to personalize the greeting.</Form.Text></Form.Group>
        </>}
      </Modal.Body>
      <Modal.Footer>{review ? <>
        <Button variant="outline-secondary" onClick={() => setReview(false)}>Edit email</Button>
        <Button onClick={send} disabled={Boolean(busy)}>Send to {recipients.length} recipients</Button>
      </> : <Button onClick={() => setReview(true)} disabled={!draft.subject.trim() || !draft.message.trim()}>Review email</Button>}</Modal.Footer>
    </Modal>}
  </section>;
}
