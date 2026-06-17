import { Activity, ArrowUpRight, BarChart3, Search, Users } from "lucide-react";

export function StatCard({ label, value, delta, icon: Icon }: { label: string; value: string; delta?: string; icon: React.ElementType }) {
  return (
    <div className="rounded-lg border border-white/10 bg-white/[0.03] p-5">
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold uppercase tracking-wider text-white/50">{label}</span>
        <Icon className="h-4 w-4 text-brand" />
      </div>
      <div className="mt-3 text-2xl font-bold">{value}</div>
      {delta && <div className="mt-1 inline-flex items-center text-xs text-success"><ArrowUpRight className="h-3 w-3 mr-0.5" /> {delta}</div>}
    </div>
  );
}

export default function SuperadminOverview() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Overview</h1>
        <p className="text-sm text-white/60">Platform health and key business metrics.</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Total users" value="—" icon={Users} />
        <StatCard label="Total searches" value="—" icon={Search} />
        <StatCard label="Vehicle searches" value="—" icon={BarChart3} />
        <StatCard label="Size searches" value="—" icon={Activity} />
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="rounded-lg border border-white/10 bg-white/[0.03] p-5 lg:col-span-2">
          <h3 className="font-semibold mb-3">Recent activity</h3>
          <p className="text-sm text-white/40">No activity data — connect analytics API to populate.</p>
        </div>
        <div className="rounded-lg border border-white/10 bg-white/[0.03] p-5">
          <h3 className="font-semibold mb-3">API health</h3>
          <p className="text-sm text-white/40">Connect monitoring API to display health status.</p>
        </div>
      </div>
    </div>
  );
}
