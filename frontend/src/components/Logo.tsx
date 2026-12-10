import { Link } from 'react-router-dom';

export function LogoMark({ size = 28 }: { size?: number }) {
  return <img src="/logo.svg" width={size} height={size} alt="" className="drop-shadow-[0_0_10px_rgba(139,92,246,0.55)]" />;
}

export default function Logo({ to = '/' }: { to?: string }) {
  return (
    <Link to={to} aria-label="Sketch2Life home" className="flex items-center gap-2.5 font-semibold tracking-tight text-white">
      <LogoMark />
      <span className="text-[17px]">
        Sketch<span className="glow-text">2</span>Life
      </span>
    </Link>
  );
}
