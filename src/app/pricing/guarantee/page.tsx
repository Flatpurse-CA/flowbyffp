import { Inter } from "next/font/google";
import Link from "next/link";
import LandingNav from "@/components/LandingNav";
import Footer from "@/components/Footer";
import "../pricing.css";

const inter = Inter({ subsets: ["latin"], weight: ["400", "500", "600", "700"] });

export const metadata = {
  title: { absolute: "AutoPilot Guarantee Terms | FlatPurse Flow" },
  description: "The terms of the FlatPurse Flow AutoPilot guarantee: if AutoPilot doesn't earn back your Pro+ fee in your first 60 paid days, your next month is free.",
  alternates: { canonical: "/pricing/guarantee" },
};

const TERMS: [string, string][] = [
  ["Who it covers.", "New FlatPurse Flow customers on a paid Pro+ plan. It can be used once per location."],
  ["The period.", "The 60 days start on the date of your first paid Pro+ charge, after the free trial."],
  ["What you need to do.", "Stay on Pro+ for the full 60 days, with online booking live, your client list imported and all six AutoPilot flows switched on."],
  ["What counts.", "Recovered revenue is the total price, before tax and tips, of completed appointments booked through an AutoPilot message or conversation during the 60 days, as recorded in your Flow dashboard."],
  ["What you get.", "If recovered revenue is less than one month’s Pro+ fee that you paid, we credit your next month of Pro+ at that location."],
  ["How to claim.", "Email support@flatpurse.com within 14 days after the 60 days end. If you think a booking was missed, tell us and we’ll review it."],
  ["What it isn’t.", "The credit covers your Flow subscription only. It can’t be exchanged for cash and doesn’t cover Stripe’s card fees."],
  ["Changes.", "We may change or end this offer for new customers. If you already started your 60 days, these terms still apply to you."],
  ["Your legal rights.", "Nothing here limits your rights under consumer protection law."],
];

export default function GuaranteePage() {
  return (
    <div className={inter.className} style={{ background: "#050507" }}>
      <LandingNav active="pricing" variant="v2" />
      <div className="fpp">
        <section className="fpp-sec fpp-terms" style={{ paddingTop: 140 }}>
          <div className="fpp-wrap">
            <p className="fpp-small" style={{ margin: "0 0 16px" }}><Link className="fpp-link" href="/pricing">Pricing</Link></p>
            <h1 className="fpp-h1" style={{ fontSize: "clamp(34px, 5vw, 52px)" }}>AutoPilot guarantee terms</h1>
            <p className="fpp-lead">AutoPilot pays for itself, or your next month is free.</p>
            <ol>
              {TERMS.map(([h, t]) => (
                <li key={h}><strong>{h}</strong> {t.includes("support@flatpurse.com") ? <>Email <a className="fpp-link" href="mailto:support@flatpurse.com">support@flatpurse.com</a>{t.replace("Email support@flatpurse.com", "")}</> : t}</li>
              ))}
            </ol>
          </div>
        </section>
      </div>
      <Footer />
    </div>
  );
}
