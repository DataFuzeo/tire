export type UserRole = "guest" | "customer" | "staff" | "superadmin";

export interface User {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  role: UserRole;
  onboarded: boolean;
  phone?: string;
}

export interface SavedVehicle {
  id: string;
  year: number;
  make: string;
  model: string;
  submodel: string;
  vehicleId?: string;
  baseVehicleId?: string;
  fitmentId?: string;
  primary?: boolean;
}

export interface OnboardingPrefs {
  /** What kind of tire setup the shopper is planning. */
  intent?: "daily" | "winter" | "performance";
  searchMethod?: "vehicle" | "size";
  budget?: string;
  brands?: string[];
  season?: string;
}
