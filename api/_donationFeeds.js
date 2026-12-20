const {DateTime} = require("luxon");

const env = process.env;
function feeds() {
  return {
    PayPal: Boolean(env.PAYPAL_CLIENT_ID && env.PAYPAL_CLIENT_SECRET),
    "Wells Fargo": Boolean(env.PLAID_CLIENT_ID && env.PLAID_SECRET && env.PLAID_ACCESS_TOKEN && env.PLAID_ACCOUNT_ID),
  };
}

async function read(url, options) {
  const response = await fetch(url, {...options, signal: AbortSignal.timeout(12000)});
  if (!response.ok) throw new Error("Provider unavailable");
  return response.json();
}

async function paypal(start, end) {
  const base = "https://api-m.paypal.com/v1";
  const auth = Buffer.from(env.PAYPAL_CLIENT_ID + ":" + env.PAYPAL_CLIENT_SECRET).toString("base64");
  const token = await read(base + "/oauth2/token", {method: "POST", headers: {
    Authorization: "Basic " + auth, "Content-Type": "application/x-www-form-urlencoded",
  }, body: "grant_type=client_credentials"});
  const rows = [];
  for (let page = 1; page <= 20; page++) {
    const params = new URLSearchParams({start_date: start.toUTC().toISO(), end_date: end.toUTC().toISO(),
      fields: "all", page_size: "100", page: String(page)});
    const data = await read(base + "/reporting/transactions?" + params, {headers: {Authorization: "Bearer " + token.access_token}});
    for (const record of data.transaction_details || []) {
      const t = record.transaction_info;
      const amount = t.transaction_amount;
      if (t.transaction_status !== "S" || amount?.currency_code !== "USD" || !(Number(amount.value) > 0) || !t.transaction_id) continue;
      rows.push({method: "PayPal", reference: t.transaction_id, amount: amount.value,
        date: DateTime.fromISO(t.transaction_initiation_date, {zone: "America/Denver"}).toISODate(),
        name: record.payer_info?.payer_name?.alternate_full_name || "", email: record.payer_info?.email_address || "",
        notes: String(t.transaction_subject || "").slice(0, 300)});
    }
    if (page >= (data.total_pages || 1)) return rows;
  }
  throw new Error("Too many transactions");
}

async function bank(start, end) {
  const rows = [];
  for (let offset = 0; offset < 2000; offset += 500) {
    const data = await read("https://production.plaid.com/transactions/get", {
      method: "POST", headers: {"Content-Type": "application/json"},
      body: JSON.stringify({client_id: env.PLAID_CLIENT_ID, secret: env.PLAID_SECRET, access_token: env.PLAID_ACCESS_TOKEN,
        start_date: start.toISODate(), end_date: end.toISODate(), options: {account_ids: [env.PLAID_ACCOUNT_ID], count: 500, offset}}),
    });
    for (const t of data.transactions) {
      if (t.pending || t.account_id !== env.PLAID_ACCOUNT_ID || t.iso_currency_code !== "USD" || t.amount >= 0) continue;
      const description = t.name || "";
      // Processor payouts are transfers of previously recorded gifts.
      if (/paypal|venmo/i.test(description)) continue;
      const method = /zelle/i.test(description) ? "Zelle" : /ach/i.test(description) ? "ACH" : /check/i.test(description) ? "Check" : "Other";
      rows.push({method, reference: t.transaction_id, date: t.date, amount: -t.amount,
        notes: description.replace(/\d{5,}/g, "[redacted]").slice(0, 300)});
    }
    if (offset + data.transactions.length >= data.total_transactions) return rows;
  }
  throw new Error("Too many transactions");
}

async function sync(db, source, insert, uid) {
  if (!Object.hasOwn(feeds(), source) || !feeds()[source]) throw Object.assign(new Error("Connect this source first."), {status: 400});
  const end = DateTime.now().setZone("America/Denver").startOf("second");
  const start = end.minus({days: 29}).startOf("day");
  let rows;
  try {
    rows = await (source === "PayPal" ? paypal : bank)(start, end);
  } catch {
    throw Object.assign(new Error(source + " import failed. Check the connection and transaction access."), {status: 502});
  }
  let added = 0;
  for (let i = 0; i < rows.length; i += 100) {
    const result = await insert(db, rows.slice(i, i + 100), source, uid);
    added += result.added;
  }
  return {added, skipped: rows.length - added};
}

module.exports = {feeds, sync};
