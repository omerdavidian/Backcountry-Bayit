const Papa = require("papaparse");

const columns = ["date", "amount", "method", "reference", "name", "email", "campaign", "notes"];
const sheetColumns = {
  firstName: "Name", lastName: "Last Name", organization: "Description/Organization",
  type: "Type", extra: "Column 15", fees: "Fees", percent: "Percent",
  net: "Total After Fees", status: "Status", payment: "Form of Payment",
  submittedBy: "Connection/Submitted By", contact: "Contact",
  deductionNote: "Bigger donation over $250 requier proof for any deduction",
};

function sheetRows(table, headerIndex) {
  const headers = table[headerIndex].map(value => value.trim().toLowerCase());
  const gifts = [];
  let skipped = 0;
  table.slice(headerIndex + 1).forEach((row, position) => {
    const get = key => row[headers.indexOf(key.toLowerCase())]?.trim() || "";
    if (get("Status").toLowerCase() !== "received" || get("Type").toLowerCase() === "items") {
      if (get("Amount") || get("Status")) skipped++;
      return;
    }
    const sheet = Object.fromEntries(Object.entries(sheetColumns).map(([key, title]) => [key, get(title)]));
    const dateText = get("Date");
    const usDate = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(dateText);
    const date = usDate ? [usDate[3], usDate[1].padStart(2, "0"), usDate[2].padStart(2, "0")].join("-") : dateText;
    const payments = {"paypal": "PayPal", "venmo": "Venmo", "zelle": "Zelle", "check": "Check",
      "direct deposits": "ACH", "ach": "ACH", "cash": "Cash", "card": "Card", "wire": "Wire"};
    const method = payments[sheet.payment.toLowerCase()] || "Other";
    // The source sheet has one title row, which some CSV exports omit.
    const rowNumber = Math.max(1, headerIndex) + position + 2;
    const amount = get("Amount").replace(/[$,]/g, "");
    if (!/^\d{4}-\d\d-\d\d$/.test(date) || !/^\d+(\.\d{1,2})?$/.test(amount) || Number(amount) <= 0) {
      throw new Error("Check the date and amount on sheet row " + rowNumber + ".");
    }
    gifts.push({date, amount, method, reference: "BCB-Central Donors and Grants row " + rowNumber,
      name: [sheet.firstName, sheet.lastName].filter(Boolean).join(" "),
      email: /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(sheet.contact) ? sheet.contact : "",
      campaign: sheet.type, sheet});
  });
  return {rows: gifts, skipped};
}

function importRows(text) {
  const parsed = Papa.parse(text, {delimiter: ","});
  if (parsed.errors.length) throw new Error("The CSV contains invalid quoting. Export it again from Google Sheets.");
  const headerIndex = parsed.data.findIndex(row => {
    const headers = row.map(value => value.trim().toLowerCase());
    return ["date", "description/organization", "type", "amount", "status", "form of payment"].every(field => headers.includes(field));
  });
  if (headerIndex >= 0) {
    const result = sheetRows(parsed.data, headerIndex);
    if (!result.rows.length || result.rows.length > 100) throw new Error("The sheet export must contain 1–100 received gifts and grants.");
    return result;
  }

  const standard = Papa.parse(text, {header: true, delimiter: ",", skipEmptyLines: "greedy",
    transformHeader: key => key.trim().toLowerCase()});
  if (standard.errors.length || !standard.data.length || standard.data.length > 100 ||
    !columns.slice(0, 4).every(key => standard.meta.fields.includes(key))) {
    throw new Error("Choose the Donors and Grants export or use the donation template with 1–100 rows.");
  }
  return {rows: standard.data.map(row => Object.fromEntries(columns.map(key => [key, row[key]?.trim() || ""]))), skipped: 0};
}

module.exports = {columns, sheetColumns, importRows};
