import { useEffect } from "react";
import StorefrontShell from "./StorefrontShell";
import Home from "./Home";

export default function StorefrontPage() {
  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  return (
    <StorefrontShell>
      <Home />
    </StorefrontShell>
  );
}
