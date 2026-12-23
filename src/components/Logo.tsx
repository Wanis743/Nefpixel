import { Link } from "react-router-dom";
import { safeImageUrl } from "../lib/security";

export default function Logo({
  onClick,
  name = "NEFPIXEL",
  logoUrl = null,
  to = "/",
}: {
  onClick?: () => void;
  name?: string;
  logoUrl?: string | null;
  to?: string;
}) {
  const src = safeImageUrl(logoUrl);
  return (
    <Link className="logo" to={to} dir="ltr" aria-label={`${name} home`} onClick={onClick}>
      {src ? (
        <img className="logo-img" src={src} alt="" referrerPolicy="no-referrer" />
      ) : (
        <svg viewBox="0 0 46 36" aria-hidden="true">
          <path d="M0 34 10 2h9l10 16L34 2h11L35 34h-9L16 18l-5 16Z" />
          <path fill="white" d="M12 0h3l19 36h-3z" />
        </svg>
      )}
      <span className="logo-word">{name}</span>
    </Link>
  );
}
