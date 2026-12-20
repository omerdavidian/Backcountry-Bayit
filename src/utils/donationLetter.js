function letter(gift) {
  const amount = (gift.cents / 100).toLocaleString("en-US", {style: "currency", currency: "USD"});
  return [
    gift.name ? "Dear " + gift.name + "," : "Dear friend,",
    "Thank you for your generous contribution to the Backcountry Bayit. Your donation of " + amount +
      " will play a meaningful role in the success of our organization, and we’re deeply grateful for your partnership.",
    "Because of supporters like you, we are able to provide free weekly meals and programming to young adults in the Summit community. Your generosity helps us continue this work and directly strengthens our community.",
    "Thank you again for supporting our mission. We truly appreciate your kindness and commitment.",
    "Warmly,\nRobyn Goldstein (she/her)\nBoard Chair\nBackcountry Bayit\n(303) 562-8626",
  ].join("\n\n");
}

function letterText(gift) {
  if (gift.cents < 25000 || gift.status !== "Received" || !gift.name?.trim() || !gift.goodsStatement?.trim()) return gift.draft;
  const sections = [
    "Please keep this letter for your tax records. " + gift.goodsStatement.trim(),
    "Organization Name: Back Country Bayit\nTax Status: 501(c)(3) nonprofit\nEIN: 93-4269107",
  ];
  const closing = gift.draft.indexOf("Thank you again for supporting our mission.");
  if (closing >= 0) return gift.draft.slice(0, closing) + sections.join("\n\n") + "\n\n" + gift.draft.slice(closing);
  return [gift.draft, ...sections].join("\n\n");
}

module.exports = {letter, letterText};
