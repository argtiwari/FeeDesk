import "@fontsource-variable/plus-jakarta-sans/index.css";
import "@fontsource-variable/caveat/index.css";
import "./site.css";
import "./interactions.css";
import Navigation from "@/components/marketing/navigation";
const title = "MyFeeDesk | Student fee management for Indian institutes";
const description =
  "Track student fees, outstanding balances and partial payments from your phone. Explore the free MyFeeDesk demo for schools, coaching centres and academies.";
export const metadata = {
  title,
  description,
  alternates: { canonical: "/" },
  openGraph: {
    title,
    description,
    url: "/",
    type: "website",
    siteName: "MyFeeDesk",
    locale: "en_IN",
    images: [
      {
        url: "/brand/social.png",
        width: 1200,
        height: 630,
        alt: "MyFeeDesk — Who paid? Who’s due?",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title,
    description,
    images: ["/brand/social.png"],
  },
};
export default function Marketing({ children }: { children: React.ReactNode }) {
  return (
    <div className="site" id="home">
      <a className="skip" href="#content">
        Skip to content
      </a>
      <Navigation />
      {children}
    </div>
  );
}
