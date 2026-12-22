import { Inter } from "next/font/google";
import LandingNav from "@/components/LandingNav";
import Footer from "@/components/Footer";
import { createAdminClient } from "@/lib/supabase/admin";
import PricingClient from "./PricingClient";
import "./pricing.css";

const inter = Inter({ subsets: ["latin"], weight: ["400", "500", "600", "700"] });

export const revalidate = 300;

export const metadata = {
  title: { absolute: "Salon and Barbershop Software Pricing in Canada | FlatPurse Flow" },
  description:
    "Flat monthly plans from C$39, or C$29 for Founders. Zero commission, Interac on your phone and a 14-day free trial of Pro+.",
  alternates: { canonical: "/pricing" },
};

export default async function PricingPage() {
  // FOUNDERS_OPEN: true while any of the 40 Founders spots are left.
  let foundersOpen = true;
  try {
    const { data } = await createAdminClient().from("founders_program").select("spots_remaining").eq("id", true).maybeSingle();
    if (data) foundersOpen = (data.spots_remaining ?? 0) > 0;
  } catch {}

  return (
    <div className={inter.className} style={{ background: "#050507" }}>
      <LandingNav active="pricing" variant="v2" />
      <PricingClient foundersOpen={foundersOpen} />
      <Footer />
    </div>
  );
}
