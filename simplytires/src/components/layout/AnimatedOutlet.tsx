import { Outlet, useLocation } from "react-router-dom";

/**
 * Wraps <Outlet /> with a keyed div so every route transition
 * re-mounts the container and triggers the animate-fade-in animation.
 */
export function AnimatedOutlet() {
  const location = useLocation();
  return (
    <div key={location.key} className="animate-fade-in">
      <Outlet />
    </div>
  );
}
