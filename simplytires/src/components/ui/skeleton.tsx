import { cn } from "@/lib/utils";

function Skeleton({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        "rounded-md bg-muted overflow-hidden relative",
        "before:absolute before:inset-0",
        "before:animate-shimmer",
        "before:bg-[linear-gradient(90deg,transparent_0%,hsl(var(--metal-100))_50%,transparent_100%)]",
        "before:bg-[length:200%_100%]",
        className,
      )}
      {...props}
    />
  );
}

export { Skeleton };
