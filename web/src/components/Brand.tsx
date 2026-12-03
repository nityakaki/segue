import { Link } from '../lib/router'

export function Logo({ to = '/' }: { to?: string }) {
  return (
    <Link to={to} className="logo">
      <svg viewBox="0 0 32 32" width="26" height="26" aria-hidden>
        <rect x="2" y="12" width="4" height="8" fill="#ffb23f" />
        <rect x="8" y="7" width="4" height="18" fill="#ffb23f" />
        <rect x="14" y="3" width="4" height="26" fill="#f6e7d2" />
        <rect x="20" y="9" width="4" height="14" fill="#ff6b2c" />
        <rect x="26" y="13" width="4" height="6" fill="#ff6b2c" />
      </svg>
      <span>SEGUE</span>
    </Link>
  )
}
