import { Inter } from "next/font/google";
import LandingNav from "@/components/LandingNav";
import Footer from "@/components/Footer";
import { getFoundersSpotsLeft } from "@/lib/founders";
import PricingClient from "./PricingClient";
import "./pricing.css";

const inter = Inter({ subsets: ["latin"], weight: ["400", "500", "600", "700"] });

export const revalidate = 300;

export const metadata = {
  title: { absolute: "Salon and Barbershop Software Pricing in Canada | FlatPurse Flow" },
  description:
    "Flat monthly plans from C$39, or C$29 for Founders. Zero commission and a 14-day free trial of Pro+.",
  alternates: { canonical: "/pricing" },
};

export default async function PricingPage() {
  // FOUNDERS_OPEN: true while any of the 40 Founders spots are left and the deadline hasn't passed.
  let foundersOpen = true;
  try {
    const spots = await getFoundersSpotsLeft();
    if (spots !== null) foundersOpen = spots > 0;
  } catch {}

  return (
    <div className={inter.className} style={{ background: "#050507" }}>
      <LandingNav active="pricing" variant="v2" />
      <PricingClient foundersOpen={foundersOpen} />
      <Footer />
    </div>
  );
}
