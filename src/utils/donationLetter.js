const signature = "Warmly,\nRobyn Goldstein (she/her)\nBoard Chair\nBackcountry Bayit\n(303) 562-8626";
const impact = "Because of supporters like you, we are able to provide free weekly meals and programming to young adults in the Summit community. Your generosity helps us continue this work and directly strengthens our community.";
const organization = "Organization Name: Back Country Bayit\nTax Status: 501(c)(3) nonprofit\nEIN: 93-4269107";
const formatAmount = cents => (cents / 100).toLocaleString("en-US", {style: "currency", currency: "USD"});

function letter(gift) {
  return [
    gift.name ? "Dear " + gift.name + "," : "Dear friend,",
    "Thank you for your generous contribution to the Backcountry Bayit. Your donation of " + formatAmount(gift.cents) +
      " will play a meaningful role in the success of our organization, and we’re deeply grateful for your partnership.",
    impact,
    "Thank you again for supporting our mission. We truly appreciate your kindness and commitment.",
    signature,
  ].join("\n\n");
}

function letterText(gift) {
  if (gift.cents < 25000 || gift.status !== "Received" || !gift.name?.trim() || !gift.goodsStatement?.trim()) return gift.draft;
  const sections = ["Please keep this letter for your tax records. " + gift.goodsStatement.trim(), organization];
  const closing = gift.draft.indexOf("Thank you again for supporting our mission.");
  if (closing >= 0) return gift.draft.slice(0, closing) + sections.join("\n\n") + "\n\n" + gift.draft.slice(closing);
  return [gift.draft, ...sections].join("\n\n");
}

function annualDonorGroups(gifts, year, {overCents = 0} = {}) {
  if (!/^\d{4}$/.test(year)) return [];
  const received = gifts.filter(gift => gift.status === "Received" && gift.date.slice(0, 4) === year && gift.cents > overCents);
  const normalized = value => (value || "").trim().replace(/\s+/g, " ").toLowerCase();
  const profilesByEmail = new Map();
  for (const gift of received) {
    const email = normalized(gift.email);
    if (!gift.donorId || !email) continue;
    if (!profilesByEmail.has(email)) profilesByEmail.set(email, new Set());
    profilesByEmail.get(email).add(gift.donorId);
  }

  const groups = new Map();
  for (const gift of received) {
    const email = normalized(gift.email);
    const name = normalized(gift.name);
    const profiles = profilesByEmail.get(email);
    const profile = gift.donorId || (profiles?.size === 1 ? [...profiles][0] : "");
    const identity = profile ? "profile:" + profile : email && !profiles ? "email:" + email :
      !email && name.includes(" ") ? "name:" + name + "|" + normalized(gift.address) : "gift:" + gift.id;
    if (!groups.has(identity)) groups.set(identity, []);
    groups.get(identity).push(gift);
  }

  return [...groups.entries()].map(([id, rows]) => {
    const recent = [...rows].sort((a, b) => b.date.localeCompare(a.date));
    const donations = [...recent].reverse();
    const name = recent.find(gift => gift.name?.trim())?.name || "";
    const email = recent.find(gift => gift.email?.trim())?.email || "";
    const address = recent.find(gift => gift.address?.trim())?.address || "";
    const cents = rows.reduce((sum, gift) => sum + gift.cents, 0);
    const qualifying = donations.filter(gift => gift.cents >= 25000);
    const canAcknowledge = qualifying.length > 0 && Boolean(name) &&
      qualifying.every(gift => gift.goodsStatement?.trim());
    const statements = donations.filter(gift => gift.goodsStatement?.trim()).map(gift =>
      gift.date + " (" + formatAmount(gift.cents) + "): " + gift.goodsStatement.trim());
    const body = [
      name ? "Dear " + name + "," : "Dear friend,",
      "Thank you for your generous contributions to the Backcountry Bayit. We’re deeply grateful for your support throughout " + year + ".",
      impact,
      ...(canAcknowledge ? ["Please keep this letter for your tax records.", "Goods or services statements:\n" + statements.join("\n"), organization] : []),
      "Thank you again for supporting our mission. We truly appreciate your kindness and commitment.",
      signature,
    ].join("\n\n");
    return {id, year, donations, name, email, address, cents, canAcknowledge, body};
  }).sort((a, b) => (a.name || a.email).localeCompare(b.name || b.email));
}

module.exports = {letter, letterText, annualDonorGroups};
