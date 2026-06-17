// Static reference data used by client-side select controls.
// (VehicleSelector for dashboard/onboarding, size search forms, etc.)
// Product catalog data is NOT served from here — the TireConnect widget
// renders real inventory/fitment results inline.

export const YEARS = Array.from({ length: 26 }, (_, i) => 2025 - i);

export const MAKES = [
  "Toyota",
  "Honda",
  "Ford",
  "Chevrolet",
  "BMW",
  "Mercedes-Benz",
  "Audi",
  "Subaru",
  "Mazda",
  "Nissan",
];

export const MODELS_BY_MAKE: Record<string, string[]> = {
  Toyota: ["Camry", "Corolla", "RAV4", "Tacoma", "4Runner"],
  Honda: ["Civic", "Accord", "CR-V", "Pilot", "Odyssey"],
  Ford: ["F-150", "Mustang", "Explorer", "Escape", "Bronco"],
  Chevrolet: ["Silverado", "Equinox", "Tahoe", "Corvette", "Camaro"],
  BMW: ["3 Series", "5 Series", "X3", "X5", "M3"],
  "Mercedes-Benz": ["C-Class", "E-Class", "GLC", "GLE", "S-Class"],
  Audi: ["A4", "A6", "Q5", "Q7", "RS5"],
  Subaru: ["Outback", "Forester", "Impreza", "WRX", "Crosstrek"],
  Mazda: ["3", "6", "CX-5", "CX-30", "MX-5"],
  Nissan: ["Altima", "Sentra", "Rogue", "Pathfinder", "Frontier"],
};

export const SUBMODELS = ["Base", "LE", "SE", "XLE", "Limited", "Sport", "Premium"];

// Common metric tire size parts used by the /tires/by-size form.
export const TIRE_WIDTHS = [
  "155", "165", "175", "185", "195", "205", "215", "225", "235", "245",
  "255", "265", "275", "285", "295", "305", "315", "325",
];
export const ASPECT_RATIOS = [
  "30", "35", "40", "45", "50", "55", "60", "65", "70", "75", "80", "85",
];
export const RIM_DIAMETERS = [
  "13", "14", "15", "16", "17", "18", "19", "20", "21", "22", "24",
];
