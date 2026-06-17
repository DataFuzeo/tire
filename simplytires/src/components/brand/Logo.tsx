import { Link } from "react-router-dom";
import { cn } from "@/lib/utils";
import logoSvg from "@/assets/simply-tires-logo.svg";

export function Logo({ className, variant = "dark" }: { className?: string; variant?: "dark" | "light" }) {
  return (
    <Link to="/" className={cn("inline-flex items-center", className)} aria-label="Simply Tires home">
      <img
        src={logoSvg}
        alt="Simply Tires"
        className={cn("h-11 w-auto", variant === "light" && "brightness-0 invert")}
      />
    </Link>
  );
}
