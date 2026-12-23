import type { ReactNode } from "react";
import { StorefrontProvider } from "./StorefrontContext";
import Header from "./Header";
import Footer from "./Footer";
import Panels from "./panels/Panels";

/** Shared storefront chrome for the home page, tracking page and legal pages. */
export default function StorefrontShell({ children }: { children: ReactNode }) {
  return (
    <StorefrontProvider>
      <div id="top" className="storefront">
        <Header />
        {children}
        <Footer />
        <Panels />
      </div>
    </StorefrontProvider>
  );
}
