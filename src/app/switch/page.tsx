import type { Metadata } from "next";
import { Inter } from "next/font/google";
import LandingNav from "@/components/LandingNav";
import Footer from "@/components/Footer";
import { seoMetadata } from "@/lib/seo/metadata";
import { SwitchClient } from "./SwitchClient";
import "@/app/home-4/home-4.css";
import "./switch.css";

// Variable Inter so the reference weights (550/650/670/690) render exactly.
const inter = Inter({ subsets: ["latin"] });

export const metadata: Metadata = seoMetadata({
  title: "Switch to Flow | FlatPurse Flow",
  description: "Bring your clients, services and upcoming appointments to FlatPurse Flow from Square, Fresha, Booksy, Vagaro and more. Free migration support.",
  path: "/switch",
});

export default function SwitchPage() {
  return (
    <>
      <div className="h4-page" data-audience="page">
        <div className={inter.className}><LandingNav active="" /></div>
        <main id="main" className={`sw ${inter.className}`}>
          <SwitchClient />
        </main>
      </div>
      <Footer />
    </>
  );
}
