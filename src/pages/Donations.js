import React, {useEffect, useState} from "react";
import {Alert, Button, Form, Modal} from "react-bootstrap";
import {FaDownload, FaPlus, FaSync} from "react-icons/fa";
import Papa from "papaparse";
import {authorizedFetch} from "../utils/apiClient";
import {columns, sheetColumns, importRows} from "../utils/donationCsv";
import {annualDonorGroups, letterText} from "../utils/donationLetter";
import "./Donations.css";

const format = cents => (cents / 100).toLocaleString("en-US", {style: "currency", currency: "USD"});
const today = () => new Date().toLocaleDateString("en-CA", {timeZone: "America/Denver"});
const statuses = ["Review", "Received", "Refunded", "Voided"];
const waiting = gift => gift.status === "Received" && gift.mail === "Draft";

async function request(body) {
  const response = await authorizedFetch("/api/donations", body ? {
    method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(body),
  } : undefined);
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "Unable to load donations.");
  return result;
}

function download(rows) {
  const csv = Papa.unparse(rows, {escapeFormulae: true});
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([csv], {type: "text/csv;charset=utf-8"}));
  link.download = "backcountry-gifts-" + today() + ".csv";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

function canPrintLetter(gift) {
  return gift.status === "Received" && Boolean(gift.draft?.trim()) &&
    (gift.cents < 25000 || Boolean(gift.name?.trim() && gift.goodsStatement?.trim()));
}

const hasLetter = gift => gift.status === "Received" && Boolean(gift.draft?.trim());

function DownloadLetters({letters, children, annual = false}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return <>
    <Button disabled={busy || !letters.length} onClick={async () => {
      setBusy(true);
      setError("");
      try {
        const {saveDonationLetters} = await import("../utils/donationPdf");
        await saveDonationLetters(letters, annual);
      } catch (e) {
        setError(e.message || "Could not download the PDF.");
      } finally {
        setBusy(false);
      }
    }}>{busy ? "Preparing PDF…" : children}</Button>
    {error && <Alert className="mb-0" variant="danger">{error}</Alert>}
  </>;
}

function Letterhead() {
  return (
    <header className="gift-letterhead">
      <img src="/logo192.png" alt="Backcountry Bayit logo" width="68" height="68" />
      <div><strong>Backcountry Bayit</strong><div>PO Box 4531, Frisco, CO 80443</div>
        <div>info@bcbayit.org · backcountrybayit.com</div><div>EIN 93-4269107</div></div>
    </header>
  );
}

function DonationLetter({gift}) {
  const official = gift.cents >= 25000;
  return (
  <article className="gift-letter-page">
    <Letterhead />
    <h2>{official && canPrintLetter(gift) ? "Charitable contribution acknowledgment" : "Thank you for your donation"}</h2>
    <dl className="gift-letter-details">
      <dt>Donor</dt><dd>{gift.name || gift.email || "Anonymous donor"}{gift.name && gift.email && <><br />{gift.email}</>}{gift.address && <><br /><span style={{whiteSpace: "pre-line"}}>{gift.address}</span></>}</dd>
      <dt>Donation date</dt><dd>{gift.date}</dd>
      <dt>Donation amount</dt><dd>{format(gift.cents)} USD</dd>
      {gift.method && <><dt>Payment method</dt><dd>{gift.method}</dd></>}
      {gift.campaign && <><dt>Campaign</dt><dd>{gift.campaign}</dd></>}
    </dl>
    <p className="gift-letter-message">{letterText(gift)}</p>
  </article>
  );
}

function IndividualBatchLetters({gifts, initialYear, initialSelection}) {
  const [year, setYear] = useState(initialYear);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(() => new Set(initialSelection));
  const [preview, setPreview] = useState(false);
  const years = [...new Set(gifts.map(gift => gift.date.slice(0, 4)))].sort().reverse();
  const matching = gifts.filter(gift => gift.status === "Received" && (!year || gift.date.startsWith(year)));
  const ready = matching.filter(hasLetter);
  const letters = ready.filter(gift => selected.has(gift.id));
  const groups = new Map();
  for (const gift of matching) {
    const identity = gift.donorId ? "profile:" + gift.donorId : gift.email ? "email:" + gift.email.toLowerCase() : gift.id;
    if (!groups.has(identity)) groups.set(identity, []);
    groups.get(identity).push(gift);
  }
  const search = query.trim().toLowerCase();
  const changeSelection = (rows, checked) => setSelected(current => {
    const next = new Set(current);
    rows.forEach(gift => checked ? next.add(gift.id) : next.delete(gift.id));
    return next;
  });

  return <>
    <div className="gift-batch-controls">
      {preview ? <>
        <p role="status">{letters.length} {letters.length === 1 ? "letter" : "letters"} ready to export. Incomplete acknowledgments export as thank-you letters.</p>
        <div className="d-flex flex-wrap gap-2 mb-3">
          <Button variant="outline-secondary" onClick={() => setPreview(false)}>Back to selection</Button>
          <DownloadLetters letters={letters}>Download batch PDF</DownloadLetters>
        </div>
      </> : <>
        <p>Export one letter per selected gift. Gifts of $250 or more without a donor name or goods or services statement export as thank-you letters.</p>
        <div className="gift-tools mb-3">
          <Form.Select aria-label="Letter year" value={year} onChange={e => {
            setYear(e.target.value);
            setSelected(new Set());
          }}>
            <option value="">All years</option>{years.map(value => <option key={value}>{value}</option>)}
          </Form.Select>
          <Form.Control aria-label="Search donors for letters" type="search" placeholder="Search donors" value={query}
            onChange={e => setQuery(e.target.value)} />
        </div>
        <div className="d-flex flex-wrap align-items-center gap-2 mb-3">
          <Button size="sm" variant="outline-primary" disabled={!ready.length} onClick={() => setSelected(new Set(ready.map(gift => gift.id)))}>
            Select all letters in {year || "all years"}
          </Button>
          <Button size="sm" variant="outline-secondary" disabled={!letters.length} onClick={() => setSelected(new Set())}>Clear selection</Button>
          <span role="status">{letters.length} selected · {matching.filter(gift => !canPrintLetter(gift)).length} incomplete</span>
        </div>
        {!matching.length && <p>No received gifts for this period.</p>}
        {[...groups].filter(([, rows]) => rows.some(gift => [gift.name, gift.email].join(" ").toLowerCase().includes(search)))
          .map(([identity, rows]) => {
            const eligible = rows.filter(hasLetter);
            const donor = rows[0].name || rows[0].email || "Unnamed donor";
            return <fieldset key={identity} className="gift-batch-donor">
              <legend className="h6">{donor}</legend>
              {rows.length > 1 && <Form.Check label="Select this donor’s ready gifts" disabled={!eligible.length}
                checked={Boolean(eligible.length) && eligible.every(gift => selected.has(gift.id))}
                onChange={e => changeSelection(eligible, e.target.checked)} />}
              {rows.map(gift => <Form.Check key={gift.id} id={"batch-gift-" + gift.id} disabled={!hasLetter(gift)}
                checked={selected.has(gift.id)} onChange={e => changeSelection([gift], e.target.checked)}
                label={gift.date + " · " + format(gift.cents) +
                  (!canPrintLetter(gift) ? (!gift.draft?.trim() ? " · Missing letter draft" : " · Thank-you letter only") : "")} />)}
            </fieldset>;
          })}
        <Button className="mt-3" disabled={!letters.length} onClick={() => setPreview(true)}>Preview selected letters</Button>
      </>}
    </div>
    {preview && <div className="gift-letter-batch">{letters.map(gift => <DonationLetter key={gift.id} gift={gift} />)}</div>}
  </>;
}

function AnnualBatchLetters({gifts, initialYear, initialSelection}) {
  const years = [...new Set(gifts.filter(gift => gift.status === "Received").map(gift => gift.date.slice(0, 4)))].sort().reverse();
  const [year, setYear] = useState(() => years.includes(initialYear) ? initialYear : years[0] || "");
  const [selected, setSelected] = useState(() => new Set(annualDonorGroups(gifts, year)
    .filter(donor => donor.donations.some(gift => initialSelection.has(gift.id))).map(donor => donor.id)));
  const [query, setQuery] = useState("");
  const [preview, setPreview] = useState(false);
  const donors = annualDonorGroups(gifts, year);
  const letters = donors.filter(donor => selected.has(donor.id));
  const matching = donors.filter(donor => [donor.name, donor.email].join(" ").toLowerCase().includes(query.trim().toLowerCase()));

  if (preview) return <>
    <div className="gift-batch-controls d-flex flex-wrap align-items-center gap-2 mb-3">
      <Button variant="outline-secondary" onClick={() => setPreview(false)}>Back to selection</Button>
      <DownloadLetters letters={letters} annual>Download annual batch PDF</DownloadLetters>
    </div>
    <div className="gift-letter-batch">{letters.map(donor => <article className="gift-letter-page" key={donor.id}>
      <Letterhead />
      <h2>{donor.year} {donor.canAcknowledge ? "charitable contribution acknowledgment" : "annual donation summary"}</h2>
      <p style={{whiteSpace: "pre-line"}}>{[donor.name || donor.email || "Anonymous donor", donor.address, donor.name && donor.email].filter(Boolean).join("\n")}</p>
      <table className="table table-sm">
        <thead><tr><th scope="col">Donation date</th><th scope="col" className="text-end">Donation amount</th></tr></thead>
        <tbody>{donor.donations.map(gift => <tr key={gift.id}><td>{gift.date}</td><td className="text-end">{format(gift.cents)}</td></tr>)}</tbody>
        <tfoot><tr><th scope="row">Yearly total</th><td className="text-end"><strong>{format(donor.cents)} USD</strong></td></tr></tfoot>
      </table>
      <p className="gift-letter-message">{donor.body}</p>
      {letters.length > 1 && <div className="gift-batch-controls"><DownloadLetters letters={[donor]} annual>
        Download this donor’s PDF
      </DownloadLetters></div>}
    </article>)}</div>
  </>;

  return <div className="gift-batch-controls">
    <p>Each letter includes all received donations for that donor in the selected year. Review the names and totals before exporting. Unlinked gifts with the same full name and mailing address are grouped together.</p>
    <div className="gift-tools mb-3">
      <Form.Select aria-label="Annual summary year" value={year} onChange={event => {
        setYear(event.target.value);
        setSelected(new Set());
      }}>
        {!years.length && <option value="">No years available</option>}
        {years.map(value => <option key={value}>{value}</option>)}
      </Form.Select>
      <Form.Control type="search" aria-label="Search annual donors" placeholder="Search donors" value={query}
        onChange={event => setQuery(event.target.value)} />
    </div>
    <div className="d-flex flex-wrap align-items-center gap-2 mb-3">
      <Button size="sm" variant="outline-primary" disabled={!donors.length}
        onClick={() => setSelected(new Set(donors.map(donor => donor.id)))}>Select all donors in {year}</Button>
      <Button size="sm" variant="outline-secondary" disabled={!selected.size} onClick={() => setSelected(new Set())}>Clear selection</Button>
      <span role="status">{letters.length} selected</span>
    </div>
    {!matching.length && <p>No donors match this selection.</p>}
    {matching.map((donor, index) => <div key={donor.id} className="gift-batch-donor">
      <Form.Check id={"annual-donor-" + index} checked={selected.has(donor.id)} onChange={event => {
        const checked = event.target.checked;
        setSelected(current => {
          const next = new Set(current);
          if (checked) next.add(donor.id);
          else next.delete(donor.id);
          return next;
        });
      }} label={(donor.name || donor.email || "Unnamed donor") + " · " + donor.donations.length +
        (donor.donations.length === 1 ? " donation" : " donations") + " · " + format(donor.cents)} />
      {donor.donations.some(gift => gift.cents >= 25000) && !donor.canAcknowledge &&
        <small className="text-muted">Exports as a summary. A $250+ donation is missing acknowledgment details.</small>}
    </div>)}
    <Button className="mt-3" disabled={!letters.length} onClick={() => setPreview(true)}>Preview annual summaries</Button>
  </div>;
}

function BatchLetters(props) {
  const [mode, setMode] = useState("individual");
  return <>
    <Form.Group className="mb-3 gift-batch-controls" controlId="gift-letter-mode">
      <Form.Label>Letter type</Form.Label>
      <Form.Select value={mode} onChange={event => setMode(event.target.value)}>
        <option value="individual">Individual donation letters</option>
        <option value="annual">Annual donor summary</option>
      </Form.Select>
    </Form.Group>
    {mode === "annual" ? <AnnualBatchLetters {...props} /> : <IndividualBatchLetters {...props} />}
  </>;
}

export default function Donations() {
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [method, setMethod] = useState("");
  const [year, setYear] = useState("");
  const [filter, setFilter] = useState("");
  const [sort, setSort] = useState({key: "date", direction: "descending"});
  const [dialog, setDialog] = useState("");
  const [closing, setClosing] = useState(false);
  const [original, setOriginal] = useState(null);
  const [form, setForm] = useState({});
  const [batch, setBatch] = useState([]);
  const [excluded, setExcluded] = useState(0);
  const [summaryYear, setSummaryYear] = useState("");
  const [letterSelection, setLetterSelection] = useState(new Set());

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const result = await request();
        if (!active) return;
        setData(result);
        for (const [source, connected] of Object.entries(result.feeds)) {
          if (!connected || !active) continue;
          try {
            const imported = await request({action: "sync", source});
            if (active && imported.added) setData(await request());
          } catch (e) {
            if (active) setError(e.message);
          }
        }
      } catch (e) {
        if (active) setError(e.message);
      }
    }
    load();
    return () => { active = false; };
  }, []);

  const gifts = data?.gifts || [];
  const visible = gifts.filter(g =>
    (!year || g.date.startsWith(year)) && (!method || g.method === method) &&
    (!filter || (filter === "Needs acknowledgment ($250+)" ? waiting(g) && g.cents >= 25000 : filter === g.status || filter === g.mail)) &&
    [g.name, g.email, g.campaign, g.reference, g.source, g.sheet?.organization, g.sheet?.submittedBy, g.address].join(" ").toLowerCase().includes(query.trim().toLowerCase()));
  visible.sort((a, b) => {
    const value = gift => sort.key === "donor" ? (gift.name || gift.email || "Unnamed donor") : gift[sort.key];
    const difference = sort.key === "cents" ? a.cents - b.cents :
      value(a).localeCompare(value(b), undefined, {sensitivity: "base", numeric: true});
    return (sort.direction === "ascending" ? difference : -difference) || b.date.localeCompare(a.date);
  });
  const years = [...new Set(gifts.map(g => g.date.slice(0, 4)))].sort().reverse();
  const received = gifts.filter(g => g.status === "Received" && (!summaryYear || g.date.startsWith(summaryYear)));
  const total = received.reduce((sum, g) => sum + g.cents, 0);
  const anchor = original || {};
  const normalize = name => (name || "").trim().replace(/\s+/g, " ").toLowerCase();
  const emailProfiles = new Set(gifts.filter(gift => anchor.email && gift.email === anchor.email && gift.donorId).map(gift => gift.donorId));
  const profileId = anchor.donorId || (emailProfiles.size === 1 ? [...emailProfiles][0] : null);
  const donorGifts = gifts.filter(gift => {
    if (gift.id === anchor.id) return true;
    if (gift.donorId) return gift.donorId === profileId;
    if (anchor.email) return gift.email === anchor.email;
    return !anchor.donorId && !gift.email && normalize(anchor.name) && normalize(gift.name) === normalize(anchor.name);
  });
  const history = donorGifts.filter(g => g.status === "Received");

  function open(type, gift) {
    setError("");
    setNotice("");
    setBatch([]);
    setExcluded(0);
    const initial = gift ? {...gift, amount: (gift.cents / 100).toFixed(2)} :
      {date: today(), requestId: window.crypto.randomUUID(), method: "Zelle"};
    setOriginal(initial);
    setForm(initial);
    setDialog(type);
  }

  async function run(body) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      if (body) {
        const result = await request(body);
        setNotice(result.sent ? "Thank-you email accepted by Resend." :
          result.updated ? "Donor profile saved across " + result.updated + " gifts." : result.saved ? "Donation saved." : result.added + " added · " + result.skipped + " already recorded");
        if (dialog) setClosing(true);
      }
      setData(await request());
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  const official = form.cents >= 25000;
  const letterReady = canPrintLetter(form);
  const tableLetters = visible.filter(hasLetter);
  const selectedLetters = tableLetters.filter(gift => letterSelection.has(gift.id));
  function selectLetters(rows, checked) {
    setLetterSelection(previous => {
      const next = new Set(previous);
      rows.forEach(gift => checked ? next.add(gift.id) : next.delete(gift.id));
      return next;
    });
  }
  const locked = ["Sent", "Mailed", "Sending", "Unconfirmed"].includes(form.mail);
  const field = (key, title, type = "text", extra = {}) =>
    <Form.Group controlId={"gift-" + key} key={key}>
      <Form.Label>{title}</Form.Label>
      <Form.Control type={type} value={form[key] || ""} maxLength={180}
        disabled={dialog !== "Donor profile" && locked && !["notes", "campaign"].includes(key)}
        onChange={e => setForm({...form, [key]: e.target.value})} {...extra} />
    </Form.Group>;
  const warning = error && <Alert variant="danger">{error}</Alert>;
  const editing = dialog === "Donation details" || dialog === "Record donation";

  return <section className="gifts" aria-label="Donations">
    <header className="dashboard-section-head">
      <h2>Donations</h2>
      <div className="gift-tools">
        <Button variant="light" aria-label="Refresh ledger" disabled={busy} onClick={() => run()}><FaSync /></Button>
        <Button disabled={!data} variant="outline-primary" onClick={() => open("Batch export letters")}><FaDownload aria-hidden="true" /> Export letters</Button>
        <Button disabled={!data} variant="outline-primary" onClick={() => open("Imports")}>Imports</Button>
        <Button disabled={!data} onClick={() => open("Record donation")}><FaPlus /> Record donation</Button>
      </div>
    </header>
    {!dialog && warning}
    {notice && <Alert variant="success" role="status">{notice}</Alert>}
    {!data && !error && <p role="status">Loading donations…</p>}
    {data && <>
      <div className="gift-summary">
        <div className="gift-summary-total">
          <Form.Label htmlFor="gift-summary-year">Totals by year</Form.Label>
          <Form.Select id="gift-summary-year" value={summaryYear} onChange={e => setSummaryYear(e.target.value)}>
            <option value="">All years</option>{years.map(y => <option key={y}>{y}</option>)}
          </Form.Select>
          <div aria-live="polite"><strong>{format(total)}</strong><span>{received.length} received {received.length === 1 ? "gift" : "gifts"}</span></div>
        </div>
        <div className="gift-breakdown">{data.methods.map(item => {
          const amount = received.filter(g => g.method === item).reduce((sum, g) => sum + g.cents, 0);
          return amount > 0 && <div className="gift-breakdown-row" key={item}>
            <span>{item}</span><i><b style={{width: (100 * amount / total) + "%"}} /></i>{format(amount)}
          </div>;
        })}</div>
      </div>
      <div className="gift-ledger">
        <div className="gift-tools">
          <DownloadLetters letters={selectedLetters}>Export selected letters{selectedLetters.length ? " (" + selectedLetters.length + ")" : ""}</DownloadLetters>
          <Form.Control type="search" placeholder="Search donor name, email, address or reference" aria-label="Search donors and donations" value={query} onChange={e => setQuery(e.target.value)} />
          <Form.Select aria-label="Filter gifts by year" value={year} onChange={e => setYear(e.target.value)}><option value="">All years</option>
            {years.map(y => <option key={y}>{y}</option>)}</Form.Select>
          <Form.Select aria-label="Payment method" value={method} onChange={e => setMethod(e.target.value)}><option value="">All methods</option>
            {data.methods.map(m => <option key={m}>{m}</option>)}</Form.Select>
          <Form.Select aria-label="Filter status" value={filter} onChange={e => setFilter(e.target.value)}><option value="">All statuses</option>
            {[...statuses, "Needs acknowledgment ($250+)", "Sent", "Mailed", "Sending", "Unconfirmed"].map(s => <option key={s}>{s}</option>)}</Form.Select>
          <Button disabled={!visible.length} variant="light" onClick={() => download(visible.map(g => ({
            date: g.date, amount: (g.cents / 100).toFixed(2), method: g.method, reference: g.reference,
            name: g.name, email: g.email, campaign: g.campaign, status: g.status, source: g.source, letter: g.mail,
            ...Object.fromEntries(Object.entries(sheetColumns).map(([key, title]) => ["Sheet " + title, g.sheet?.[key] || ""])),
          })))}><FaDownload /> CSV</Button>
        </div>
        {!visible.length && <p className="p-4 text-center">{gifts.length ? "No matching donations." : "Record your first gift or import a CSV to begin."}</p>}
        {visible.length > 0 && <div className="table-responsive">
          <table className="table gift-table" aria-label="Donations">
            <thead><tr>
              <th scope="col" className="gift-selection"><Form.Check aria-label="Select all visible letters" disabled={!tableLetters.length}
                checked={Boolean(tableLetters.length) && selectedLetters.length === tableLetters.length}
                onChange={e => selectLetters(tableLetters, e.target.checked)} /></th>
              {Object.entries({date: "Date", donor: "Donor", cents: "Amount", method: "Payment method"}).map(([key, title]) =>
                <th key={key} scope="col" aria-sort={sort.key === key ? sort.direction : undefined}>
                  <button type="button" className="gift-sort-button" onClick={() => setSort(current => ({
                    key,
                    direction: current.key === key
                      ? (current.direction === "ascending" ? "descending" : "ascending")
                      : (key === "date" || key === "cents" ? "descending" : "ascending"),
                  }))}>
                    {title} <span aria-hidden="true">{sort.key === key ? (sort.direction === "ascending" ? "↑" : "↓") : "↕"}</span>
                  </button>
                </th>)}
              <th scope="col"><span className="visually-hidden">Details</span></th>
            </tr></thead>
            <tbody>{visible.map(g => <tr key={g.id}>
              <td className="gift-selection"><Form.Check aria-label={"Select letter for " + (g.name || g.email || "unnamed donor") + " on " + g.date} disabled={!hasLetter(g)} checked={letterSelection.has(g.id)} onChange={e => selectLetters([g], e.target.checked)} /></td>
              <td><time dateTime={g.date}>{g.date}</time></td>
              <th scope="row">{g.name || g.email || "Unnamed donor"}</th>
              <td>{format(g.cents)}</td><td>{g.method}</td>
              <td><Button size="sm" variant="outline-primary" onClick={() => open("Donation details", g)}>View</Button></td>
            </tr>)}</tbody>
          </table>
        </div>}
      </div>
    </>}
    <Modal aria-labelledby="donations-dialog-title" className={["Approve thank-you", "Batch export letters"].includes(dialog) ? "gift-letter" : ""} show={Boolean(dialog) && !closing} centered scrollable size="lg" onHide={() => {if (!busy) {setError(""); setClosing(true);}}}
      onExited={() => {setDialog(""); setClosing(false); setForm({}); setOriginal(null);}}>
      <Modal.Header closeButton={!busy}><Modal.Title id="donations-dialog-title">{dialog}</Modal.Title></Modal.Header>
      <Modal.Body>
        {warning}
        {dialog === "Batch export letters" && <BatchLetters gifts={gifts} initialYear={summaryYear} initialSelection={letterSelection} />}
        {editing && <Form id="gift-form" onSubmit={e => {e.preventDefault(); run({...form, action: form.id ? "save" : "add"});}}>
          <div className="gift-fields">
            {field("amount", "Amount (USD)", "number", {required: true, step: ".01", min: ".01"})}
            {field("date", "Donation date", "date", {required: true})}
            <Form.Group controlId="gift-method"><Form.Label>Payment method</Form.Label>
              <Form.Select disabled={["Sending", "Unconfirmed"].includes(form.mail)} value={form.method} onChange={e => setForm({...form, method: e.target.value})}>
                {data.methods.map(m => <option key={m}>{m}</option>)}</Form.Select></Form.Group>
            {field("reference", "Transaction reference", "text", {disabled: Boolean(form.id), placeholder: "No account or card numbers"})}
            {field("name", "Donor name")}
            {field("email", "Donor email", "email", {maxLength: 254, readOnly: Boolean(form.id)})}
            {form.id && <div>
              <span>{form.address || "No mailing address saved"}</span>
              <Button type="button" className="d-block px-0" variant="link" disabled={form !== original} onClick={() => {
                setForm(original);
                setDialog("Donor profile");
              }}>Edit donor profile</Button>
            </div>}
            {field("campaign", "Campaign or fund")}
            {form.id && <Form.Group controlId="gift-status"><Form.Label>Status</Form.Label>
              <Form.Select value={form.status} onChange={e => setForm({...form, status: e.target.value})}>
                {statuses.map(s => <option key={s}>{s}</option>)}</Form.Select></Form.Group>}
            {field("notes", "Private notes", "text", {maxLength: 2000})}
          </div>
          {form.sheet && <details className="mt-3" open>
            <summary>Google Sheet details</summary>
            <dl className="gift-fields mt-2">{Object.entries(sheetColumns).map(([key, title]) =>
              <div key={key}><dt>{key === "payment" ? "Original form of payment" : title}</dt><dd>{form.sheet[key] || "—"}</dd></div>)}</dl>
          </details>}
          {history.length > 0 && <p className="mt-3">Donor giving history · {history.length} gifts · {format(history.reduce((s,g) => s + g.cents, 0))}</p>}
          {form.id ? <div className="mt-3">
            <p>{form.source} · {form.mail}{form.submittedAt && " · " + new Date(form.submittedAt).toLocaleString()}</p>
            {official && <div className="mb-3">
              {field("goodsStatement", "Goods or services statement for the official acknowledgment", "text",
                {as: "textarea", rows: 2, maxLength: 1000, placeholder: "State whether goods or services were provided. If so, describe them and give a good-faith estimate of their value."})}
              {!locked && <Button className="mt-2" size="sm" variant="outline-secondary" onClick={() => setForm({
                ...form, goodsStatement: "No goods or services were provided in exchange for this contribution.",
              })}>Confirm no goods or services</Button>}
            </div>}
            {field("draft", official ? "Acknowledgment message" : "Thank-you letter", "text", {as: "textarea", rows: 8, maxLength: 6000})}
            {!data.emailReady && <p>Email setup required. Configure Resend to enable approvals.</p>}
            {!locked && <Form.Text>Save your edits before approval. Clear the draft to regenerate it from the gift details.</Form.Text>}
          </div> : <p className="mt-3">Saving creates a thank-you draft for your review.</p>}
        </Form>}
        {dialog === "Donor profile" && <Form id="donor-profile" onSubmit={e => {
          e.preventDefault();
          run({action: "saveDonor", id: anchor.id, version: anchor.version, email: form.email,
            address: form.address, ids: donorGifts.map(gift => gift.id)});
        }}>
          <h2 className="h5">{anchor.name || anchor.email || "Unnamed donor"}</h2>
          <p>Saving updates the email and mailing address on the gifts listed below. Review the matches before saving.</p>
          {field("email", "Donor email", "email", {maxLength: 254})}
          {field("address", "Mailing address", "text", {as: "textarea", rows: 3, maxLength: 500})}
          <p className="mt-3 mb-1">{donorGifts.length} matching gifts</p>
          <ul>{donorGifts.map(gift => <li key={gift.id}>{gift.date} · {format(gift.cents)} · {gift.name || gift.email || "Unnamed donor"}</li>)}</ul>
        </Form>}
        {dialog === "Approve thank-you" && <>
          <DonationLetter gift={form} />
          {official && !letterReady && <p className="mt-3">This PDF is a thank-you letter. To issue a formal acknowledgment, save the donor name and goods or services statement on a received donation.</p>}
          <Button className="d-block mt-3" variant="link" onClick={() => setDialog("Donation details")}>Back to edit</Button>
        </>}
        {dialog === "Imports" && data && <>
          <h5 className="mt-4">Automatic imports</h5>
          <p>Connected accounts check the last 30 days when you open Donations. Verify deposits before counting them as gifts.</p>
          {Object.entries(data.feeds).map(([source, ready]) => <div className="d-flex justify-content-between mb-2" key={source}>
            <strong>{source}</strong>{ready ? <Button size="sm" disabled={busy} onClick={() => run({action:"sync", source})}>Sync now</Button> : "Setup required"}
          </div>)}
          <p>External import API · {data.importReady ? "Configured" : "Setup required"}</p>
          <details className="mb-3"><summary>Connection requirements</summary>
            <p>Use server environment variables in Vercel. PayPal needs Transaction Search access with PAYPAL_CLIENT_ID and PAYPAL_CLIENT_SECRET. Wells Fargo needs a linked Plaid Transactions account with PLAID_CLIENT_ID, PLAID_SECRET, PLAID_ACCESS_TOKEN and PLAID_ACCOUNT_ID.</p>
            <p>For a trusted integration, configure DONATION_IMPORT_KEY with a random secret of at least 32 characters. POST JSON to /api/donations with the X-Donation-Key header and a rows array using the CSV fields.</p>
          </details>
          <h5>Import donations</h5>
          <p>Upload the original Donors and Grants CSV or use the donation template. Sheet imports include received gifts and grants and skip item sales.</p>
          <p>{data.methods.join(" · ")}</p>
          <Button variant="outline-primary" onClick={() => download([columns])}>Download template</Button>
          <Form.Control className="my-3" type="file" accept=".csv" aria-label="Donation CSV" onChange={async e => {
            setBatch([]); setExcluded(0); setError("");
            if (!e.target.files[0]) return;
            try {
              const result = importRows(await e.target.files[0].text());
              setBatch(result.rows);
              setExcluded(result.skipped);
            } catch (err) { setError(err.message); }
          }} />
          {batch.length > 0 && <p>{batch.length} gifts ready for review{excluded > 0 && " · " + excluded + " other rows skipped"}</p>}
        </>}
      </Modal.Body>
      {dialog !== "Batch export letters" && <Modal.Footer>
        {dialog === "Donor profile" && <Button type="submit" form="donor-profile" disabled={busy}>Save donor profile</Button>}
        {editing && <>
          {form.id && form.draft &&
            <Button variant="outline-primary" disabled={busy || form !== original}
              onClick={() => setDialog("Approve thank-you")}>Review thank-you letter</Button>}
          <Button disabled={busy || ["Sending","Unconfirmed"].includes(form.mail)} type="submit" form="gift-form">Save donation</Button>
        </>}
        {dialog === "Approve thank-you" && <>
          <DownloadLetters letters={form.draft?.trim() ? [form] : []}>Download PDF</DownloadLetters>
          <Button variant="outline-primary" disabled={busy || !letterReady || !waiting(form)} onClick={() => {
            if (window.confirm("Confirm you mailed this letter separately? This closes the draft.")) {
              run({action:"mailed", id:form.id, version:form.version, approved:true});
            }
          }}>Mark as mailed</Button>
          {letterReady && waiting(form) && form.email && data.emailReady && <Button disabled={busy} onClick={() => run({action:"approve", id:form.id, version:form.version, approved:true})}>Approve &amp; send</Button>}
        </>}
        {dialog === "Imports" && <Button disabled={busy || !batch.length} onClick={() => run({action:"import", rows:batch})}>Import for review</Button>}
      </Modal.Footer>}
    </Modal>
  </section>;
}
