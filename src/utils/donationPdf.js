import {jsPDF} from "jspdf";
import {letterText} from "./donationLetter";

export async function saveDonationLetters(gifts, annual = false) {
  const response = await fetch("/logo192.png");
  if (!response.ok) throw new Error("Unable to load the letterhead logo. Please try again.");
  const logo = new Uint8Array(await response.arrayBuffer());
  const pdf = new jsPDF({unit: "pt", format: "letter"});
  pdf.setProperties({title: "Backcountry Bayit donor letters", author: "Backcountry Bayit"});
  const margin = 54;

  gifts.forEach((gift, index) => {
    if (index > 0) pdf.addPage();
    const official = gift.cents >= 25000;
    const incomplete = gift.status !== "Received" || (official && (!gift.name?.trim() || !gift.goodsStatement?.trim()));
    let y;
    const header = () => {
      pdf.addImage(logo, "PNG", margin, margin, 48, 48);
      pdf.setTextColor("#17304b");
      pdf.setFont("times", "bold").setFontSize(17);
      pdf.text("Backcountry Bayit", margin + 60, 66);
      pdf.setFont("times", "normal").setFontSize(11);
      pdf.text(["PO Box 4531, Frisco, CO 80443", "info@bcbayit.org | backcountrybayit.com", "EIN 93-4269107"], margin + 60, 83);
      pdf.setDrawColor("#a8b8c5").line(margin, 122, 558, 122);
      y = 148;
    };
    const write = (text, size = 12, style = "normal") => {
      pdf.setFont("times", style).setFontSize(size);
      for (const line of pdf.splitTextToSize(text, 504)) {
        if (y > 735) {
          pdf.addPage();
          header();
          pdf.setFont("times", style).setFontSize(size);
        }
        pdf.text(line, margin, y);
        y += size + 5;
      }
    };
    header();
    if (annual) {
      write(gift.year + (gift.canAcknowledge ? " charitable contribution acknowledgment" : " annual donation summary"), 19, "bold");
      y += 8;
      write([gift.name || gift.email || "Anonymous donor", gift.address, gift.name && gift.email].filter(Boolean).join("\n"));
      y += 10;
      write("Donation date     Amount (USD)", 12, "bold");
      for (const donation of gift.donations) {
        const amount = new Intl.NumberFormat("en-US", {style: "currency", currency: "USD"}).format(donation.cents / 100);
        write(donation.date + "     " + amount);
      }
      const total = new Intl.NumberFormat("en-US", {style: "currency", currency: "USD"}).format(gift.cents / 100);
      y += 6;
      write("Yearly total: " + total + " USD", 12, "bold");
      y += 14;
      write(gift.body);
      return;
    }
    write(official && !incomplete ? "Charitable contribution acknowledgment" : "Thank you for your donation", 19, "bold");
    y += 8;
    const amount = new Intl.NumberFormat("en-US", {style: "currency", currency: "USD"}).format(gift.cents / 100);
    write([
      "Donor: " + (gift.name || gift.email || "Anonymous donor"), gift.address,
      gift.name && gift.email, "Donation date: " + gift.date, "Donation amount: " + amount + " USD",
      gift.campaign && "Campaign: " + gift.campaign,
    ].filter(Boolean).join("\n"));
    y += 10;
    write(letterText(gift));
  });
  const filename = annual ? "Backcountry-Bayit-" + gifts[0].year + "-annual-donor-summaries.pdf" : "Backcountry-Bayit-donor-letters.pdf";
  await pdf.save(filename, {returnPromise: true});
}
