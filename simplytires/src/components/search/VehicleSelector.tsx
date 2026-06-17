import { useState } from "react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { MAKES, MODELS_BY_MAKE, SUBMODELS, YEARS } from "@/lib/mockCatalog";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

export interface VehicleSelection {
  year?: string;
  make?: string;
  model?: string;
  submodel?: string;
}

interface Props {
  value: VehicleSelection;
  onChange: (v: VehicleSelection) => void;
  loading?: boolean;
  className?: string;
  inputClassName?: string;
}

export default function VehicleSelector({ value, onChange, loading, className, inputClassName }: Props) {
  const [, setRev] = useState(0); // force animations on dependent reset

  const setYear = (year: string) => { onChange({ year }); setRev((r) => r + 1); };
  const setMake = (make: string) => { onChange({ ...value, make, model: undefined, submodel: undefined }); };
  const setModel = (model: string) => { onChange({ ...value, model, submodel: undefined }); };
  const setSubmodel = (submodel: string) => { onChange({ ...value, submodel }); };

  if (loading) {
    return (
      <div className={cn("grid grid-cols-2 gap-3 sm:grid-cols-4", className)}>
        {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-10 w-full" />)}
      </div>
    );
  }

  return (
    <div className={cn("grid grid-cols-2 gap-3 sm:grid-cols-4", className)}>
      <Select value={value.year} onValueChange={setYear}>
        <SelectTrigger className={inputClassName}><SelectValue placeholder="Year" /></SelectTrigger>
        <SelectContent>{YEARS.map((y) => <SelectItem key={y} value={String(y)}>{y}</SelectItem>)}</SelectContent>
      </Select>
      <Select value={value.make} onValueChange={setMake} disabled={!value.year}>
        <SelectTrigger className={inputClassName}><SelectValue placeholder="Make" /></SelectTrigger>
        <SelectContent>{MAKES.map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}</SelectContent>
      </Select>
      <Select value={value.model} onValueChange={setModel} disabled={!value.make}>
        <SelectTrigger className={inputClassName}><SelectValue placeholder="Model" /></SelectTrigger>
        <SelectContent>{(value.make ? MODELS_BY_MAKE[value.make] ?? [] : []).map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}</SelectContent>
      </Select>
      <Select value={value.submodel} onValueChange={setSubmodel} disabled={!value.model}>
        <SelectTrigger className={inputClassName}><SelectValue placeholder="Submodel" /></SelectTrigger>
        <SelectContent>{SUBMODELS.map((s) => <SelectItem key={s} value={s}>{s}</SelectItem>)}</SelectContent>
      </Select>
    </div>
  );
}
